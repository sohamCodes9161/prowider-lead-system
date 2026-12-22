import './globals.css';
import { Manrope } from 'next/font/google';
import { Nav } from '@/components/ProwiderApp';

const font = Manrope({ subsets: ['latin'] });
export const metadata = { title: 'Prowider' };

export default function Layout({ children }) {
  return (<html lang="en" suppressHydrationWarning><body className={font.className}>
    <Nav />
    <main>{children}</main>
  </body></html>);
}
