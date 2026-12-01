import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";
import { HealthBadge, NavLinks, ThemeToggle } from "@/components/Chrome";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono-face", display: "swap" });

export const metadata: Metadata = {
  title: "Basil & Brass · RSVP headcount",
  description: "Invite, chase, clarify, seat and report the final headcount for Basil & Brass client dinners.",
};

// dark is the default look; a saved "light" choice wins
const themeScript = `try{var t=localStorage.getItem('theme');if(t!=='light')document.documentElement.classList.add('dark')}catch(e){document.documentElement.classList.add('dark')}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen font-sans antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-elev focus:px-3 focus:py-1.5">
          Skip to content
        </a>
        <header className="sticky top-0 z-40 border-b border-line bg-bg/70 backdrop-blur-md print:hidden">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <Link href="/" className="flex items-baseline gap-2 text-[17px] font-semibold tracking-tight">
              <span>
                Basil <span className="text-accent">&amp;</span> Brass
              </span>
              <span className="hidden font-mono text-[10.5px] font-normal uppercase tracking-[0.14em] text-subtle sm:inline">headcount</span>
            </Link>
            <NavLinks />
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <a href="https://github.com/aaditaa/basil-brass" className="btn-icon hidden sm:inline-flex" aria-label="Source on GitHub" title="Source on GitHub">
                <svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true">
                  <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.88.87 2.34.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
                </svg>
              </a>
              <Link href="/#workbook" className="btn-primary hidden py-1.5 sm:inline-flex">
                Start a run
              </Link>
            </div>
          </div>
          <div className="px-4 pb-3 md:hidden">
            <NavLinks mobile />
          </div>
        </header>
        <main id="main" className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12">
          {children}
        </main>
        <footer className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-6 text-xs text-subtle sm:px-6 print:hidden">
          <span>Emails guests and the host only. The caterer is never contacted: the host forwards the headcount.</span>
          <HealthBadge />
        </footer>
      </body>
    </html>
  );
}
