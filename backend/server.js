require('dotenv').config();
const express = require('express'), cors = require('cors'), http = require('http'), crypto = require('crypto');
const mongoose = require('mongoose');
const { Server } = require('socket.io');

const { MONGO_URI, PORT = 5000, WEBHOOK_SECRET, TEST_ADMIN_KEY, CORS_ORIGIN = 'http://localhost:3000' } = process.env;
if (!MONGO_URI || !WEBHOOK_SECRET || !TEST_ADMIN_KEY) throw new Error('MONGO_URI, WEBHOOK_SECRET and TEST_ADMIN_KEY are required');

const QUOTA = 10;
const SERVICES = ['Service 1', 'Service 2', 'Service 3'];
const RULES = {
  'Service 1': { must: [1], pool: [2, 3, 4] },
  'Service 2': { must: [5], pool: [6, 7, 8] },
  'Service 3': { must: [1, 4], pool: [2, 3, 5, 6, 7, 8] },
};

/* ---------- Schemas ---------- */
const { Schema, model } = mongoose;
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name, required: true });
const opts = { timestamps: true };
const req = { type: String, required: true, trim: true };

const Service = model('Service', new Schema({ name: { ...req, unique: true } }, opts));
const Provider = model('Provider', new Schema({
  pid: { type: Number, unique: true }, name: String, services: [String],
  monthlyQuota: { type: Number, default: QUOTA }, quotaUsed: { type: Number, default: 0, min: 0 },
  quotaMonth: String, isActive: { type: Boolean, default: true }, subscriptionActive: { type: Boolean, default: false },
}, opts));
const leadSchema = new Schema({
  customerName: { ...req, maxlength: 100 }, mobileNumber: req, city: { ...req, maxlength: 100 },
  serviceType: { ...req, enum: SERVICES }, description: { ...req, maxlength: 2000 },
  status: { type: String, enum: ['pending_allocation', 'allocated'], default: 'pending_allocation' },
  pendingReason: String,
}, opts);
leadSchema.index({ mobileNumber: 1, serviceType: 1 }, { unique: true });
const Lead = model('Lead', leadSchema);
const asgSchema = new Schema({
  leadId: ref('Lead'), providerId: ref('Provider'),
  notification: { status: { type: String, default: 'pending' }, error: String, attempts: { type: Number, default: 0 } },
}, opts);
asgSchema.index({ leadId: 1, providerId: 1 }, { unique: true });
const Assignment = model('Assignment', asgSchema);
const Rotation = model('Rotation', new Schema({ _id: String, pointer: { type: Number, default: 0 } }));
const Payment = model('Payment', new Schema({ providerId: ref('Provider'), status: { type: String, default: 'pending' } }, opts));
const PaymentEvent = model('PaymentEvent', new Schema({
  eventId: { ...req, unique: true }, paymentId: ref('Payment'), type: String, outcome: String,
}, opts));

/* ---------- Seed ---------- */
async function seed() {
  await Promise.all([Service, Provider, Lead, Assignment, Rotation, Payment, PaymentEvent].map((m) => m.init()));
  for (const name of SERVICES) await Service.updateOne({ name }, { name }, { upsert: true });
  if (!(await Provider.countDocuments())) {
    await Provider.bulkWrite(Array.from({ length: 8 }, (_, i) => ({ updateOne: {
      filter: { pid: i + 1 }, upsert: true,
      update: { $setOnInsert: { name: `Provider ${i + 1}`, services: [i < 4 ? 'Service 1' : 'Service 2', 'Service 3'], quotaMonth: month() } },
    } })));
  }
  for (const s of SERVICES) await Rotation.updateOne({ _id: s }, { $setOnInsert: { pointer: 0 } }, { upsert: true });
}
const month = () => new Date().toISOString().slice(0, 7);
const rollMonth = () => Provider.updateMany({ quotaMonth: { $ne: month() } }, { quotaUsed: 0, quotaMonth: month() });

/* ---------- Transactions ---------- */
async function transaction(work) {
  for (let attempt = 1; ; attempt++) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => { result = await work(session); },
        { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      return result;
    } catch (e) {
      const transient = e.code === 112 || e.hasErrorLabel?.('TransientTransactionError');
      if (!transient || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, attempt * 100 + Math.random() * 100));
    } finally { await session.endSession(); }
  }
}
// Serialises allocations in this process to avoid write-conflict storms; transactions still protect multiple instances.
let chain = Promise.resolve();
const queued = (fn) => { const run = chain.then(fn); chain = run.catch(() => {}); return run; };

// Must run inside a transaction. All checks happen before any quota write, so allocation is all-or-nothing.
async function allocate(lead, session) {
  const { must, pool } = RULES[lead.serviceType];
  const list = await Provider.find({ pid: { $in: [...must, ...pool] } }).session(session);
  const byPid = new Map(list.map((p) => [p.pid, p]));
  const why = (p) => !p.isActive ? 'inactive' : p.quotaUsed >= Math.min(p.monthlyQuota, QUOTA) ? 'quota exhausted' : null;
  const pend = async (reason) => { lead.pendingReason = reason; await lead.save({ session }); return []; };

  const blocked = must.filter((n) => why(byPid.get(n))).map((n) => `Provider ${n}: ${why(byPid.get(n))}`);
  if (blocked.length) return pend(`Mandatory provider unavailable (${blocked.join(', ')})`);

  const rotation = await Rotation.findById(lead.serviceType).session(session);
  const need = 3 - must.length, picked = [];
  let next = rotation.pointer;
  for (let i = 0; i < pool.length && picked.length < need; i++) {
    const idx = (rotation.pointer + i) % pool.length;
    if (!why(byPid.get(pool[idx]))) { picked.push(pool[idx]); next = (idx + 1) % pool.length; }
  }
  if (picked.length < need) return pend(`Need ${need} pool provider(s), only ${picked.length} eligible`);

  const docs = [];
  for (const pid of [...must, ...picked]) {
    const p = await Provider.findOneAndUpdate(
      { pid, isActive: true, quotaUsed: { $lt: QUOTA } }, { $inc: { quotaUsed: 1 } }, { session, new: true });
    if (!p) throw new Error(`Provider ${pid} became unavailable`);
    docs.push({ leadId: lead._id, providerId: p._id });
  }
  const created = await Assignment.insertMany(docs, { session });
  rotation.pointer = next; await rotation.save({ session });
  lead.status = 'allocated'; lead.pendingReason = undefined; await lead.save({ session });
  return created.map((a) => a._id);
}

/* ---------- Notifications (simulated email) ---------- */
async function notify(ids, fail) {
  for (const id of ids) {
    let status = 'sent', error = '';
    try { if (fail) throw new Error('Simulated email gateway failure'); console.log('Email sent for assignment', String(id)); }
    catch (e) { status = 'failed'; error = e.message; }
    await Assignment.updateOne({ _id: id }, { $set: { 'notification.status': status, 'notification.error': error }, $inc: { 'notification.attempts': 1 } })
      .catch((e) => console.error('Notification status not saved', e.message));
  }
}

/* ---------- App ---------- */
const origin = CORS_ORIGIN.split(',').map((s) => s.trim());
const app = express(), server = http.createServer(app), io = new Server(server, { cors: { origin } });
const changed = () => io.emit('data:changed');
app.use(cors({ origin }));
app.use(express.json({ limit: '20kb', verify: (r, _, buf) => { r.rawBody = buf; } }));
const wrap = (fn) => (q, s, next) => fn(q, s).catch(next);
const safeEqual = (a = '', b = '') => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const isAdmin = (q) => safeEqual(q.get('x-test-admin-key'), TEST_ADMIN_KEY);
const admin = (q, s, next) => isAdmin(q) ? next() : s.status(401).json({ error: 'Invalid test admin key' });
const fail = (status, message) => Object.assign(new Error(message), { status });
const sign = (raw) => crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');

app.get('/health', (_, s) => s.json({ ok: true }));

app.post('/api/leads', wrap(async (q, s) => {
  const data = {};
  for (const k of ['customerName', 'mobileNumber', 'city', 'serviceType', 'description']) {
    if (typeof q.body[k] !== 'string' || !q.body[k].trim()) throw fail(400, `${k} is required`);
    data[k] = q.body[k].trim();
  }
  if (!/^\d{10}$/.test(data.mobileNumber)) throw fail(400, 'Mobile number must be 10 digits');
  if (!SERVICES.includes(data.serviceType)) throw fail(400, 'Invalid service type');
  await rollMonth();
  const { lead, ids } = await queued(() => transaction(async (session) => {
    const [lead] = await Lead.create([data], { session });
    return { lead, ids: await allocate(lead, session) };
  }));
  changed();
  await notify(ids, q.body.simulateNotificationFailure === true && isAdmin(q));
  s.status(201).json({ leadId: lead._id, status: lead.status, pendingReason: lead.pendingReason, assigned: ids.length });
}));

app.get('/api/dashboard', wrap(async (_, s) => {
  await rollMonth();
  const [providers, assignments] = await Promise.all([
    Provider.find().sort('pid').lean(),
    Assignment.find().sort('-createdAt').populate('leadId').lean(),
  ]);
  s.json(providers.map((p) => {
    const leads = assignments.filter((a) => String(a.providerId) === String(p._id) && a.leadId)
      .map((a) => ({ ...a.leadId, assignedAt: a.createdAt }));
    return { ...p, remaining: Math.max(0, p.monthlyQuota - p.quotaUsed), totalLeads: leads.length, leads };
  }));
}));

app.post('/api/subscribe', admin, wrap(async (q, s) => {
  const p = await Provider.findOne({ pid: Number(q.body.providerNumber) });
  if (!p) throw fail(404, 'Provider not found');
  const payment = await Payment.create({ providerId: p._id });
  s.status(201).json({ paymentId: payment._id, status: payment.status, provider: p.name });
}));

// Handles success and failure events; the path name follows the assignment spec.
app.post('/api/webhook/payment-success', wrap(async (q, s) => {
  if (!q.rawBody || !safeEqual(q.get('x-webhook-signature'), sign(q.rawBody))) throw fail(401, 'Invalid webhook signature');
  const { eventId, paymentId, type } = q.body;
  if (typeof eventId !== 'string' || !mongoose.isValidObjectId(paymentId) || !['payment.success', 'payment.failed'].includes(type))
    throw fail(400, 'Invalid payload');
  try {
    const outcome = await transaction(async (session) => {
      if (!(await Payment.exists({ _id: paymentId }).session(session))) throw fail(404, 'Payment not found');
      const ok = type === 'payment.success';
      const payment = await Payment.findOneAndUpdate({ _id: paymentId, status: 'pending' },
        { status: ok ? 'success' : 'failed' }, { session, new: true });
      const outcome = !payment ? 'ignored_already_processed' : ok ? 'activated_quota_reset' : 'payment_failed';
      await PaymentEvent.create([{ eventId, paymentId, type, outcome }], { session });
      if (payment && ok) await Provider.updateOne({ _id: payment.providerId },
        { quotaUsed: 0, quotaMonth: month(), subscriptionActive: true }, { session });
      return outcome;
    });
    changed();
    s.json({ outcome, eventId });
  } catch (e) {
    if (e.code === 11000) return s.json({ outcome: 'duplicate_ignored', eventId });
    throw e;
  }
}));

/* ---------- Admin / test routes ---------- */
// Signs on the server so WEBHOOK_SECRET never reaches the browser, then calls the real webhook.
app.post('/api/test/webhook', admin, wrap(async (q, s) => {
  let { paymentId, type = 'payment.success', eventId, invalidSignature } = q.body;
  if (eventId) {
    const old = await PaymentEvent.findOne({ eventId: String(eventId) });
    if (!old) throw fail(404, 'Event not found');
    ({ paymentId, type } = old);
  }
  const body = JSON.stringify({ eventId: eventId || `evt_${crypto.randomUUID()}`, paymentId: paymentId || new mongoose.Types.ObjectId(), type });
  const r = await fetch(`http://127.0.0.1:${PORT}/api/webhook/payment-success`, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'x-webhook-signature': invalidSignature ? '0'.repeat(64) : sign(body) },
  });
  s.status(r.status).json(await r.json());
}));
app.get('/api/payments/events', admin, wrap(async (_, s) => s.json(await PaymentEvent.find().sort('-createdAt').limit(100))));
app.get('/api/leads/pending', admin, wrap(async (_, s) => s.json(await Lead.find({ status: 'pending_allocation' }).sort('createdAt'))));

app.post('/api/leads/retry-pending', admin, wrap(async (_, s) => {
  await rollMonth();
  const results = [];
  for (const { _id } of await Lead.find({ status: 'pending_allocation' }).sort('createdAt')) {
    const r = await queued(() => transaction(async (session) => {
      const lead = await Lead.findOne({ _id, status: 'pending_allocation' }).session(session);
      if (!lead) return null;
      const ids = await allocate(lead, session);
      return { ids, info: { leadId: _id, status: lead.status, reason: lead.pendingReason } };
    }));
    if (r) { await notify(r.ids); results.push(r.info); }
  }
  changed();
  s.json({ processed: results.length, results });
}));

app.post('/api/notifications/retry', admin, wrap(async (_, s) => {
  const list = await Assignment.find({ 'notification.status': { $in: ['failed', 'pending'] } }, '_id');
  await notify(list.map((a) => a._id));
  s.json({ retried: list.length });
}));

app.use((e, q, s, _next) => {
  if (e.code === 11000) return s.status(409).json({ error: 'You have already submitted an enquiry for this service' });
  const status = e.status || (e.name === 'ValidationError' ? 400 : 500);
  if (status === 500) console.error(e);
  s.status(status).json({ error: status === 500 ? 'Server error, please retry' : e.message });
});

mongoose.connect(MONGO_URI).then(seed)
  .then(() => server.listen(PORT, () => console.log('API on port', PORT)))
  .catch((e) => { console.error(e); process.exit(1); });
