"use client";

import { useEffect, useState } from "react";

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  return (
    <button
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      className="rounded-lg border border-stone-300 px-2 py-1 text-sm hover:bg-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:border-stone-700 dark:hover:bg-stone-800"
      onClick={() => {
        const next = !dark;
        setDark(next);
        document.documentElement.classList.toggle("dark", next);
        try {
          localStorage.setItem("theme", next ? "dark" : "light");
        } catch {}
      }}
    >
      {dark ? "☀ Light" : "☾ Dark"}
    </button>
  );
}

export function HealthBadge() {
  const [h, setH] = useState<{ ok: boolean; version: string; ai_configured: boolean; model: string } | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setH)
      .catch(() => setErr(true));
  }, []);
  return (
    // eslint-disable-next-line @next/next/no-html-link-for-pages -- links to raw JSON
    <a href="/api/health" className="inline-flex items-center gap-2 rounded-full border border-stone-300 px-3 py-1 text-xs dark:border-stone-700">
      <span className={`h-2 w-2 rounded-full ${err ? "bg-rose-500" : h?.ok ? "bg-emerald-500" : "bg-stone-400 animate-pulse"}`} />
      {err ? "API unreachable" : h ? `API ok · v${h.version} · AI ${h.ai_configured ? h.model : "off (rules fallback)"}` : "checking API…"}
    </a>
  );
}
