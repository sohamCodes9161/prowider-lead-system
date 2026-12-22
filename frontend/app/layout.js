import './globals.css';
export const metadata = { title: 'Prowider' };
export default function Layout({ children }) {
  return (<html lang="en"><body className="bg-slate-50 text-slate-900">
    <nav className="flex gap-5 bg-teal-900 px-4 py-3 text-white"><b>Prowider</b>
      <a href="/request-service">Request service</a><a href="/dashboard">Dashboard</a><a href="/test-tools">Test tools</a></nav>
    <main className="mx-auto max-w-6xl p-4">{children}</main></body></html>);
}
