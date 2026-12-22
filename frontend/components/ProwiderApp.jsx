'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { io } from 'socket.io-client';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
const SERVICES = ['Service 1', 'Service 2', 'Service 3'];

export function Nav() {
  const path = usePathname();
  const links = [['/request-service', 'Request'], ['/dashboard', 'Dashboard'], ['/test-tools', 'Test tools']];
  const active = links.findIndex(([h]) => h === path);
  const [dark, setDark] = useState(false);
  const apply = (d) => { setDark(d); document.documentElement.dataset.theme = d ? 'dark' : 'light'; };
  useEffect(() => {
    let saved; try { saved = localStorage.getItem('theme'); } catch {}
    apply(saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  }, []);
  const toggle = () => { apply(!dark); try { localStorage.setItem('theme', dark ? 'light' : 'dark'); } catch {} };
  return (<header className="top"><div className="bar">
    <Link href="/request-service" className="brand"><i />Prowider</Link>
    <button className="theme" onClick={toggle} aria-label="Switch colour theme">{dark ? '☀️' : '🌙'}</button>
    <nav className="tabs">
      {active >= 0 && <span className="pill" style={{ transform: `translateX(${active * 100}%)` }} />}
      {links.map(([href, name]) => <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>{name}</Link>)}
    </nav>
  </div></header>);
}

function useCount(value) {
  const [shown, set] = useState(0), from = useRef(0);
  useEffect(() => {
    const start = from.current, t0 = performance.now(); let frame;
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / 700), v = Math.round(start + (value - start) * (1 - (1 - k) ** 3));
      from.current = v; set(v); if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

const glow = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--x', `${e.clientX - r.left}px`);
  e.currentTarget.style.setProperty('--y', `${e.clientY - r.top}px`);
};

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
  return (<div className="page hero">
    <div className="intro">
      <h1>One request.<br />Three providers.</h1>
      <p>Tell us what you need and we send it straight to the right people.</p>
      <svg className="route" viewBox="0 0 320 180" aria-hidden="true">
        {[30, 90, 150].map((y, i) => (<g key={y}>
          <path id={`r${i}`} d={`M50 90 C150 90 150 ${y} 270 ${y}`} />
          <circle r="5" className="dot"><animateMotion dur="2.4s" begin={`${i * 0.4}s`} repeatCount="indefinite"><mpath href={`#r${i}`} /></animateMotion></circle>
          <circle cx="282" cy={y} r="16" className="node" /></g>))}
        <circle cx="42" cy="90" r="24" className="source" />
      </svg>
    </div>
    <form onSubmit={submit} className="card form" onMouseMove={glow}>
      <label>Name<input {...bind('customerName')} maxLength={100} autoComplete="name" /></label>
      <label>Mobile number<input {...bind('mobileNumber')} inputMode="numeric" pattern="\d{10}" title="10 digits" maxLength={10} placeholder="10 digits" /></label>
      <label className="wide">City<input {...bind('city')} maxLength={100} /></label>
      <fieldset className="wide"><legend>Service type</legend><div className="choices">{SERVICES.map((v) => (
        <label key={v}><input type="radio" name="serviceType" value={v} required checked={form.serviceType === v} onChange={(e) => setForm({ ...form, serviceType: e.target.value })} /><span>{v}</span></label>))}</div></fieldset>
      <label className="wide">What do you need?<textarea {...bind('description')} rows={4} maxLength={2000} /></label>
      <button className="btn wide" disabled={busy}>{busy ? 'Sending…' : 'Send enquiry'}</button>
      {msg && <p role="status" className="toast">{msg}</p>}
    </form>
  </div>);
}

function ProviderCard({ p, search, service, i }) {
  const [page, setPage] = useState(1), [flash, setFlash] = useState(false), seen = useRef(p.totalLeads);
  useEffect(() => setPage(1), [search, service]);
  useEffect(() => {
    if (p.totalLeads <= seen.current) return;
    seen.current = p.totalLeads; setFlash(true);
    const t = setTimeout(() => setFlash(false), 1600);
    return () => clearTimeout(t);
  }, [p.totalLeads]);
  const left = useCount(p.remaining);
  const q = search.toLowerCase();
  const leads = p.leads.filter((l) => (!service || l.serviceType === service) &&
    [l.customerName, l.mobileNumber, l.city, l.description].join(' ').toLowerCase().includes(q));
  const pages = Math.max(1, Math.ceil(leads.length / 3)), current = Math.min(page, pages);
  const tone = p.remaining === 0 ? '#f43f5e' : p.remaining <= 3 ? '#f59e0b' : 'var(--accent)';
  return (<section className={`card lift ${flash ? 'flash' : ''}`} style={{ '--i': i }} onMouseMove={glow}>
    <div className="head">
      <svg className="gauge" viewBox="0 0 64 64" role="img" aria-label={`${p.remaining} of ${p.monthlyQuota} leads left`}>
        <circle cx="32" cy="32" r="26" />
        <circle cx="32" cy="32" r="26" style={{ stroke: tone, strokeDasharray: 163.4, strokeDashoffset: 163.4 * (1 - p.remaining / p.monthlyQuota) }} />
        <text x="32" y="38">{left}</text>
      </svg>
      <div><h2>{p.name}</h2><small>{p.services.join(', ')}</small></div>
    </div>
    <p className="meta"><span className={`tag ${p.subscriptionActive ? 'ok' : ''}`}>{!p.isActive ? 'Inactive' : p.subscriptionActive ? 'Subscribed' : 'Not subscribed'}</span>
      <small>{p.remaining} of {p.monthlyQuota} left, {p.totalLeads} received</small></p>
    <div className="slide" key={current}>{leads.slice((current - 1) * 3, current * 3).map((l) => (
      <article key={l._id}>
        <div className="row"><b>{l.customerName}</b><span className="tag">{l.serviceType}</span></div>
        <small>{l.mobileNumber}, {l.city}</small><p>{l.description}</p>
        <small>{new Date(l.assignedAt).toLocaleString()}</small>
      </article>))}
    </div>
    {!leads.length && <p className="empty">No matching leads yet.</p>}
    {pages > 1 && <div className="row pager">
      <button className="soft" disabled={current === 1} onClick={() => setPage(current - 1)}>Previous</button>
      <small>{current} of {pages}</small>
      <button className="soft" disabled={current === pages} onClick={() => setPage(current + 1)}>Next</button></div>}
  </section>);
}

function Stat({ name, value }) {
  return <div className="card lift stat" onMouseMove={glow}><b>{useCount(value)}</b><small>{name}</small></div>;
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
  const sum = (k) => (data || []).reduce((n, p) => n + p[k], 0);
  return (<div className="page stack">
    <div className="row"><h1>Provider dashboard</h1><span className="live">Live updates</span></div>
    <div className="stats"><Stat name="Providers" value={data?.length || 0} /><Stat name="Assignments" value={sum('totalLeads')} /><Stat name="Slots left" value={sum('remaining')} /></div>
    <div className="filters">
      <input aria-label="Search leads" placeholder="Search name, mobile, city or description" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="chips">{['', ...SERVICES].map((v) => <button key={v} aria-pressed={service === v} onClick={() => setService(v)}>{v || 'All'}</button>)}</div>
    </div>
    {error && <p role="alert" className="card">{error}</p>}
    <div className="grid3">{data ? data.map((p, i) => <ProviderCard key={p._id} i={i} p={p} search={search} service={service} />)
      : !error && [0, 1, 2].map((n) => <div key={n} className="card skeleton" />)}</div>
  </div>);
}

export function TestTools() {
  const [key, setKey] = useState(''), [provider, setProvider] = useState(1), [simFail, setSimFail] = useState(false);
  const [logs, setLogs] = useState([]), [busy, setBusy] = useState(false), [lastEvent, setLastEvent] = useState('');
  const log = (title, data, ok = true) => setLogs((l) => [{ id: Math.random(), title, ok, time: new Date().toLocaleTimeString(), body: JSON.stringify(data, null, 2) }, ...l]);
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
    try { log(name, await fn()); } catch (e) { log(name, e.message, false); }
    setBusy(false);
  }
  const groups = [['Create leads', 0, 3], ['Payments and webhooks', 3, 7], ['Checks and recovery', 7, 12]];
  return (<div className="page stack">
    <h1>Test tools</h1>
    <div className="card form">
      <label>Test admin key<input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Required to enable the buttons" /></label>
      <label>Provider for payment<select value={provider} onChange={(e) => setProvider(Number(e.target.value))}>
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>Provider {n}</option>)}</select></label>
      <label className="check"><input type="checkbox" checked={simFail} onChange={(e) => setSimFail(e.target.checked)} />Make notifications fail</label>
    </div>
    <div className="split">
      <div className="stack">{groups.map(([name, a, b], i) => (
        <section key={name} className="card lift" style={{ '--i': i }} onMouseMove={glow}><h2>{name}</h2>
          <div className="buttons">{actions.slice(a, b).map(([label, fn]) => <button key={label} className="soft" disabled={busy || !key} onClick={() => run(label, fn)}>{label}</button>)}</div>
        </section>))}</div>
      <section className="card console">
        <div className="row"><h2>{busy ? 'Running…' : 'Results'}</h2><button className="soft" onClick={() => setLogs([])}>Clear</button></div>
        {busy && <div className="loader" />}
        <div className="logs">{logs.map((l) => (
          <details key={l.id} open className={l.ok ? 'ok' : 'bad'}><summary>{l.ok ? 'Done' : 'Failed'}: {l.title} <small>{l.time}</small></summary><pre>{l.body}</pre></details>))}
          {!logs.length && <p className="empty">Run a test to see its result here.</p>}</div>
      </section>
    </div>
  </div>);
}
