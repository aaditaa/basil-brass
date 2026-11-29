import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { HealthBadge, ThemeToggle } from "@/components/Chrome";

export const metadata: Metadata = {
  title: "Basil & Brass · RSVP headcount",
  description: "Invite, chase, clarify, seat and report the final headcount for Basil & Brass client dinners.",
};

const themeScript = `try{var t=localStorage.getItem('theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen bg-stone-50 text-stone-900 antialiased dark:bg-stone-950 dark:text-stone-100">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:rounded focus:bg-white focus:px-3 focus:py-1 dark:focus:bg-stone-900">
          Skip to content
        </a>
        <header className="border-b border-stone-200 bg-white/80 backdrop-blur print:hidden dark:border-stone-800 dark:bg-stone-900/80">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
            <Link href="/" className="flex items-baseline gap-2">
              <span className="text-xl font-semibold tracking-tight">
                Basil <span className="text-amber-700 dark:text-amber-400">&amp;</span> Brass
              </span>
              <span className="text-sm text-stone-500">headcount</span>
            </Link>
            <nav aria-label="Main" className="flex items-center gap-4 text-sm">
              <Link href="/" className="hover:underline">App</Link>
              <Link href="/architecture" className="hover:underline">Architecture</Link>
              <Link href="/api-docs" className="hover:underline">API docs</Link>
              <ThemeToggle />
            </nav>
          </div>
        </header>
        <main id="main" className="mx-auto max-w-6xl px-4 py-6">
          {children}
        </main>
        <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 pb-8 text-xs text-stone-500 print:hidden">
          <span>Emails guests and the host only. The caterer is never contacted: the host forwards the headcount.</span>
          <HealthBadge />
        </footer>
      </body>
    </html>
  );
}
