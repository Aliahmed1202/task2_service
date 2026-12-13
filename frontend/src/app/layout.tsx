import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'CS425 Live Chat System',
  description:
    'Multi-room Socket.IO live chat & SSE real-time statistics dashboard powered by NestJS, Next.js, and MongoDB',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col bg-[#090d16] text-slate-100 antialiased">
        <header className="border-b border-slate-800/80 bg-slate-950/80 backdrop-blur sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-8 w-8 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-sm shadow-lg shadow-indigo-600/30">
                LC
              </div>
              <div>
                <h1 className="text-sm font-semibold tracking-tight text-white">
                  CS425 Live Chat System
                </h1>
                <p className="text-[11px] text-slate-400">
                  NestJS (Socket.IO + SSE) · Next.js · MongoDB
                </p>
              </div>
            </div>

            <nav className="flex items-center gap-2">
              <Link
                href="/"
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 border border-slate-800 transition-colors"
              >
                Chat Client (WebSocket)
              </Link>
              <Link
                href="/admin"
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-indigo-300 bg-indigo-950/60 hover:bg-indigo-900/60 border border-indigo-800/60 transition-colors"
              >
                Admin Stats Dashboard (SSE)
              </Link>
            </nav>
          </div>
        </header>

        <main className="flex-1 flex flex-col">{children}</main>
      </body>
    </html>
  );
}
