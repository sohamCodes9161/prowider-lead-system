import './globals.css';
import { Manrope } from 'next/font/google';
import { Nav } from '@/components/ProwiderApp';

const font = Manrope({ subsets: ['latin'] });
export const metadata = { title: 'Prowider' };

export default function Layout({ children }) {
  return (<html lang="en"><body className={font.className}>
    <Nav />
    <main className="mx-auto max-w-6xl px-4 py-6 sm:py-10">{children}</main>
  </body></html>);
}
