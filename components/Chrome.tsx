"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const NAV = [
  ["/", "App"],
  ["/architecture", "Architecture"],
  ["/api-docs", "API docs"],
] as const;

export function NavLinks({ mobile = false }: { mobile?: boolean }) {
  const path = usePathname();
  return (
    <nav aria-label={mobile ? "Main (mobile)" : "Main"} className={mobile ? "seg flex w-full md:hidden" : "seg hidden md:inline-flex"}>
      {NAV.map(([href, label]) => (
        <Link key={href} href={href} className={`seg-item ${mobile ? "flex-1 text-center" : ""}`} aria-current={path === href ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function ThemeToggle() {
  const [dark, setDark] = useState(true);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  return (
    <button
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      title={dark ? "Light mode" : "Dark mode"}
      className="btn-icon"
      onClick={() => {
        const next = !dark;
        setDark(next);
        document.documentElement.classList.toggle("dark", next);
        try {
          localStorage.setItem("theme", next ? "dark" : "light");
        } catch {}
      }}
    >
      {dark ? (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
        </svg>
      )}
    </button>
  );
}

export function HealthBadge() {
  const [h, setH] = useState<{ ok: boolean; version: string; ai_configured: boolean; model: string; live?: { enabled?: boolean } } | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setH)
      .catch(() => setErr(true));
  }, []);
  return (
    // eslint-disable-next-line @next/next/no-html-link-for-pages -- links to raw JSON
    <a href="/api/health" className="inline-flex items-center gap-2 rounded-md border border-line px-2.5 py-1 font-mono text-[11px] text-muted hover:border-line-strong">
      <span className={`h-1.5 w-1.5 rounded-full ${err ? "bg-err" : h?.ok ? "bg-accent shadow-[0_0_8px_var(--accent)]" : "animate-pulse bg-subtle"}`} />
      {err ? "API unreachable" : h ? `API ok · v${h.version} · AI ${h.ai_configured ? h.model : "rules only"} · live ${h.live?.enabled ? "on" : "off"}` : "checking API…"}
    </a>
  );
}
