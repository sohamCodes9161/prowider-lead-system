'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { io } from 'socket.io-client';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
const SERVICES = ['Service 1', 'Service 2', 'Service 3'];

export function Nav() {
  const path = usePathname();
  const links = [['/request-service', 'Request'], ['/dashboard', 'Dashboard'], ['/test-tools', 'Test tools']];
  return (<header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
    <div className="mx-auto flex max-w-6xl flex-col items-center gap-2 px-4 py-3 sm:flex-row sm:justify-between">
      <Link href="/request-service" className="text-xl font-extrabold tracking-tight text-blue-700">Prowider</Link>
      <nav className="flex w-full gap-1 rounded-xl bg-slate-100 p-1 sm:w-auto">{links.map(([href, name]) => (
        <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}
          className={`flex-1 whitespace-nowrap rounded-lg px-4 py-2 text-center text-sm font-semibold ${path === href ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}>{name}</Link>))}
      </nav>
    </div>
  </header>);
}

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
  const bind = (name) => ({ name, value: form[name], required: true, className: 'field', onChange: (e) => setForm({ ...form, [name]: e.target.value }) });
  async function submit(e) {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      const r = await api('/api/leads', form);
      setForm(empty);
      setMsg(r.status === 'allocated' ? 'Enquiry sent to 3 providers.' : 'Enquiry saved. We will assign providers as soon as they are available.');
    } catch (err) { setMsg(err.message); }
    setBusy(false);
  }
  return (<div className="grid items-start gap-8 lg:grid-cols-[2fr_3fr]">
    <div className="rounded-2xl bg-[#1b1f3b] p-6 text-white sm:p-8">
      <h1 className="text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">Tell us what you need</h1>
      <p className="mt-3 text-slate-300">One enquiry reaches three providers for your service.</p>
      <ol className="mt-8 hidden space-y-4 lg:block">{['Send your enquiry', 'We match you with three providers', 'They receive your details'].map((t, i) => (
        <li key={t} className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center rounded-full bg-blue-600 text-sm font-bold">{i + 1}</span>{t}</li>))}
      </ol>
    </div>
    <form onSubmit={submit} className="panel grid gap-4 sm:grid-cols-2">
      <label className="label">Name<input {...bind('customerName')} maxLength={100} autoComplete="name" /></label>
      <label className="label">Mobile number<input {...bind('mobileNumber')} inputMode="numeric" pattern="\d{10}" title="10 digits" maxLength={10} placeholder="10 digits" /></label>
      <label className="label">City<input {...bind('city')} maxLength={100} /></label>
      <label className="label">Service type<select {...bind('serviceType')}>
        <option value="" disabled>Select a service</option>{SERVICES.map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="label sm:col-span-2">What do you need?<textarea {...bind('description')} rows={4} maxLength={2000} /></label>
      <button className="btn py-3 sm:col-span-2" disabled={busy}>{busy ? 'Sending…' : 'Send enquiry'}</button>
      {msg && <p role="status" className="rounded-xl bg-blue-50 p-3 text-sm font-semibold text-blue-900 sm:col-span-2">{msg}</p>}
    </form>
  </div>);
}

function ProviderCard({ p, search, service }) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [search, service]);
  const q = search.toLowerCase();
  const leads = p.leads.filter((l) => (!service || l.serviceType === service) &&
    [l.customerName, l.mobileNumber, l.city, l.description].join(' ').toLowerCase().includes(q));
  const pages = Math.max(1, Math.ceil(leads.length / 3)), current = Math.min(page, pages);
  return (<section className="panel min-w-0">
    <div className="flex items-start justify-between gap-2">
      <div><h2 className="text-lg font-extrabold">{p.name}</h2>
        <p className="text-sm text-slate-500">{p.services.join(', ')}</p></div>
      <span className={`tag ${p.subscriptionActive ? '!bg-emerald-100 !text-emerald-800' : ''}`}>{!p.isActive ? 'Inactive' : p.subscriptionActive ? 'Subscribed' : 'Not subscribed'}</span>
    </div>
    <p className="mt-4 flex items-baseline gap-2"><b className="text-4xl font-extrabold">{p.remaining}</b><span className="text-sm text-slate-500">of {p.monthlyQuota} leads left</span></p>
    <div className="mt-2 flex gap-1" aria-hidden="true">{Array.from({ length: p.monthlyQuota }, (_, i) => (
      <span key={i} className={`h-2.5 flex-1 rounded-full ${i < p.monthlyQuota - p.remaining ? (p.remaining === 0 ? 'bg-rose-500' : p.remaining <= 3 ? 'bg-amber-500' : 'bg-blue-600') : 'bg-slate-200'}`} />))}
    </div>
    <p className="mb-3 mt-2 text-xs text-slate-500">{p.totalLeads} leads received in total</p>
    <div className="space-y-2">{leads.slice((current - 1) * 3, current * 3).map((l) => (
      <article key={l._id} className="rounded-xl bg-slate-50 p-3 text-sm">
        <div className="flex justify-between gap-2"><b className="min-w-0 break-words">{l.customerName}</b><span className="tag shrink-0 bg-white">{l.serviceType}</span></div>
        <p className="text-slate-600">{l.mobileNumber}, {l.city}</p>
        <p className="mt-1 break-words">{l.description}</p>
        <time className="mt-1 block text-xs text-slate-400">{new Date(l.assignedAt).toLocaleString()}</time>
      </article>))}
    </div>
    {!leads.length && <p className="rounded-xl border border-dashed p-4 text-center text-sm text-slate-500">No matching leads.</p>}
    {pages > 1 && <div className="mt-3 flex items-center justify-between text-sm">
      <button className="btn-soft" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button>
      {current} of {pages}
      <button className="btn-soft" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button>
    </div>}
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
  const sum = (k) => data ? data.reduce((n, p) => n + p[k], 0) : '–';
  return (<div className="space-y-5">
    <h1 className="title">Provider dashboard</h1>
    <div className="grid grid-cols-3 gap-2 sm:gap-4">{[['Providers', data?.length ?? '–'], ['Total assignments', sum('totalLeads')], ['Slots left', sum('remaining')]].map(([name, v]) => (
      <div key={name} className="panel !p-3 sm:!p-5"><p className="text-2xl font-extrabold sm:text-3xl">{v}</p><p className="text-xs text-slate-500 sm:text-sm">{name}</p></div>))}
    </div>
    <div className="flex flex-col gap-2 sm:flex-row">
      <input className="field !mt-0 flex-1" aria-label="Search leads" placeholder="Search name, mobile, city or description" value={search} onChange={(e) => setSearch(e.target.value)} />
      <select className="field !mt-0 sm:!w-48" aria-label="Filter by service" value={service} onChange={(e) => setService(e.target.value)}>
        <option value="">All services</option>{SERVICES.map((s) => <option key={s}>{s}</option>)}</select>
    </div>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-800">{error}</p>}
    {!data && !error && <p className="text-slate-500">Loading…</p>}
    <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">{data?.map((p) => <ProviderCard key={p._id} p={p} search={search} service={service} />)}</div>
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
  const groups = [['Create leads', 0, 3], ['Payments and webhooks', 3, 7], ['Checks and recovery', 7, 12]];
  return (<div className="space-y-5">
    <h1 className="title">Test tools</h1>
    <div className="panel grid gap-4 sm:grid-cols-2">
      <label className="label">Test admin key<input type="password" className="field" value={key} onChange={(e) => setKey(e.target.value)} /></label>
      <label className="label">Provider for payment<select className="field" value={provider} onChange={(e) => setProvider(Number(e.target.value))}>
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>Provider {n}</option>)}</select></label>
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-blue-700" checked={simFail} onChange={(e) => setSimFail(e.target.checked)} /> Make notifications fail</label>
      {!key && <p className="text-sm text-amber-700">Enter the key to enable the buttons.</p>}
    </div>
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <div className="space-y-4">{groups.map(([name, a, b]) => (
        <section key={name} className="panel"><h2 className="mb-3 font-extrabold">{name}</h2>
          <div className="grid gap-2 sm:grid-cols-2">{actions.slice(a, b).map(([label, fn]) => <button key={label} className="btn-soft" disabled={busy || !key} onClick={() => run(label, fn)}>{label}</button>)}</div>
        </section>))}
      </div>
      <section className="min-w-0 rounded-2xl bg-[#1b1f3b] p-4 text-slate-100 lg:sticky lg:top-24">
        <div className="mb-3 flex items-center justify-between"><h2 className="font-extrabold">{busy ? 'Running…' : 'Results'}</h2>
          <button className="text-sm text-slate-300 underline" onClick={() => setLogs([])}>Clear</button></div>
        <pre className="max-h-[60vh] min-h-[12rem] overflow-auto whitespace-pre-wrap break-words text-xs">{logs.join('\n\n') || 'Run a test to see its result here.'}</pre>
      </section>
    </div>
  </div>);
}
