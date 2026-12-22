'use client';
import { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
const SERVICES = ['Service 1', 'Service 2', 'Service 3'];
const input = 'w-full rounded border border-slate-300 bg-white p-2';
const button = 'rounded bg-teal-800 px-3 py-2 text-white disabled:opacity-50';

async function api(path, body, key, method) {
  const r = await fetch(API + path, {
    method: method || (body ? 'POST' : 'GET'), cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...(key && { 'x-test-admin-key': key }) },
    body: body && JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status}: ${data.error || 'Request failed'}`);
  return data;
}

export function RequestForm() {
  const empty = { customerName: '', mobileNumber: '', city: '', serviceType: '', description: '' };
  const [form, setForm] = useState(empty), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const bind = (name) => ({ name, value: form[name], required: true, className: input, onChange: (e) => setForm({ ...form, [name]: e.target.value }) });
  async function submit(e) {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      const r = await api('/api/leads', form);
      setForm(empty);
      setMsg(r.status === 'allocated' ? 'Enquiry sent to 3 providers.' : 'Enquiry saved. We will assign providers as soon as they are available.');
    } catch (err) { setMsg(err.message); }
    setBusy(false);
  }
  return (<form onSubmit={submit} className="mx-auto max-w-md space-y-3">
    <h1 className="text-2xl font-bold">Request a service</h1>
    <label className="block">Name<input {...bind('customerName')} maxLength={100} /></label>
    <label className="block">Mobile number<input {...bind('mobileNumber')} inputMode="numeric" pattern="\d{10}" title="10 digits" maxLength={10} /></label>
    <label className="block">City<input {...bind('city')} maxLength={100} /></label>
    <label className="block">Service type<select {...bind('serviceType')}>
      <option value="" disabled>Select a service</option>{SERVICES.map((s) => <option key={s}>{s}</option>)}</select></label>
    <label className="block">What do you need?<textarea {...bind('description')} rows={4} maxLength={2000} /></label>
    <button className={button} disabled={busy}>{busy ? 'Sending…' : 'Send enquiry'}</button>
    <p role="status">{msg}</p>
  </form>);
}

function ProviderCard({ p, search, service }) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [search, service]);
  const q = search.toLowerCase();
  const leads = p.leads.filter((l) => (!service || l.serviceType === service) &&
    [l.customerName, l.mobileNumber, l.city, l.description].join(' ').toLowerCase().includes(q));
  const pages = Math.max(1, Math.ceil(leads.length / 3)), current = Math.min(page, pages);
  return (<section className="rounded-lg border bg-white p-4">
    <h2 className="text-lg font-bold">{p.name}{!p.isActive && ' (inactive)'}</h2>
    <p className="text-sm text-slate-600">{p.services.join(', ')}. Subscription {p.subscriptionActive ? 'active' : 'not activated'}.</p>
    <p className="my-2 text-sm">Quota {p.monthlyQuota}, received {p.totalLeads}, <b>remaining {p.remaining}</b></p>
    <progress className="w-full accent-teal-700" value={p.monthlyQuota - p.remaining} max={p.monthlyQuota} />
    {leads.slice((current - 1) * 3, current * 3).map((l) => (
      <article key={l._id} className="border-t py-2 text-sm">
        <b>{l.customerName}</b>, {l.mobileNumber}, {l.city}
        <p className="break-words">{l.serviceType}: {l.description}</p>
        <time className="text-slate-500">{new Date(l.assignedAt).toLocaleString()}</time>
      </article>))}
    {!leads.length && <p className="text-sm text-slate-500">No matching leads.</p>}
    <div className="mt-2 flex items-center gap-3 text-sm">
      <button className={button} disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button>
      {current} of {pages}
      <button className={button} disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button>
    </div>
  </section>);
}

export function Dashboard() {
  const [data, setData] = useState(null), [error, setError] = useState('');
  const [search, setSearch] = useState(''), [service, setService] = useState('');
  const load = useCallback(() => api('/api/dashboard').then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message)), []);
  useEffect(() => {
    const socket = io(API);
    let timer;
    socket.on('connect', load); // also refetches after a reconnect
    socket.on('data:changed', () => { clearTimeout(timer); timer = setTimeout(load, 200); });
    load();
    return () => { clearTimeout(timer); socket.disconnect(); };
  }, [load]);
  return (<div className="space-y-4">
    <h1 className="text-2xl font-bold">Provider dashboard</h1>
    <div className="flex gap-2">
      <input className={input} placeholder="Search name, mobile, city or description" value={search} onChange={(e) => setSearch(e.target.value)} />
      <select className="rounded border p-2" value={service} onChange={(e) => setService(e.target.value)}>
        <option value="">All services</option>{SERVICES.map((s) => <option key={s}>{s}</option>)}</select>
    </div>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p>Loading…</p>}
    <div className="grid items-start gap-4 md:grid-cols-2">{data?.map((p) => <ProviderCard key={p._id} p={p} search={search} service={service} />)}</div>
  </div>);
}

export function TestTools() {
  const [key, setKey] = useState(''), [provider, setProvider] = useState(1), [simFail, setSimFail] = useState(false);
  const [logs, setLogs] = useState([]), [busy, setBusy] = useState(false), [lastEvent, setLastEvent] = useState('');
  const log = (title, data) => setLogs((l) => [`${new Date().toLocaleTimeString()} ${title}\n${JSON.stringify(data, null, 2)}`, ...l]);
  const lead = () => ({
    customerName: 'Test Customer', city: 'Pune', description: 'Generated test lead',
    mobileNumber: '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0'),
    serviceType: SERVICES[Math.floor(Math.random() * 3)], simulateNotificationFailure: simFail,
  });
  async function generate(n) {
    await api('/api/leads/pending', null, key); // rejects a wrong key before creating anything
    const results = await Promise.all(Array.from({ length: n }, () => {
      const body = lead();
      return api('/api/leads', body, key).then((r) => ({ service: body.serviceType, ...r })).catch((e) => ({ service: body.serviceType, error: e.message }));
    }));
    return results;
  }
  async function pay(type) {
    const sub = await api('/api/subscribe', { providerNumber: provider }, key);
    const hook = await api('/api/test/webhook', { paymentId: sub.paymentId, type }, key);
    setLastEvent(hook.eventId);
    return { sub, hook };
  }
  const actions = [
    ['Generate 1 lead', () => generate(1)],
    ['Generate 10 at once', () => generate(10)],
    ['Generate 20 at once', () => generate(20)],
    ['Successful payment', () => pay('payment.success')],
    ['Failed payment', () => pay('payment.failed')],
    ['Replay last webhook', () => { if (!lastEvent) throw new Error('Run a payment first'); return api('/api/test/webhook', { eventId: lastEvent }, key); }],
    ['Invalid signature (expect 401)', () => api('/api/test/webhook', { invalidSignature: true }, key)],
    ['View quotas', async () => (await api('/api/dashboard')).map((p) => ({ name: p.name, used: p.quotaUsed, remaining: p.remaining, total: p.totalLeads }))],
    ['View pending leads', () => api('/api/leads/pending', null, key)],
    ['Retry pending leads', () => api('/api/leads/retry-pending', null, key, 'POST')],
    ['Retry failed notifications', () => api('/api/notifications/retry', null, key, 'POST')],
    ['Payment event history', () => api('/api/payments/events', null, key)],
  ];
  async function run(name, fn) {
    setBusy(true);
    try { log(name, await fn()); } catch (e) { log(`${name} failed`, e.message); }
    setBusy(false);
  }
  return (<div className="space-y-4">
    <h1 className="text-2xl font-bold">Test tools</h1>
    <input type="password" className={input} placeholder="Test admin key" value={key} onChange={(e) => setKey(e.target.value)} />
    <div className="flex flex-wrap gap-4">
      <label>Payment for <select value={provider} onChange={(e) => setProvider(Number(e.target.value))}>
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>Provider {n}</option>)}</select></label>
      <label><input type="checkbox" checked={simFail} onChange={(e) => setSimFail(e.target.checked)} /> Make notifications fail</label>
    </div>
    <div className="flex flex-wrap gap-2">{actions.map(([name, fn]) => <button key={name} className={button} disabled={busy || !key} onClick={() => run(name, fn)}>{name}</button>)}</div>
    <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded bg-slate-900 p-3 text-xs text-slate-100">{logs.join('\n\n') || 'Results appear here.'}</pre>
  </div>);
}
