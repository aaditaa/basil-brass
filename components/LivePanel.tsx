"use client";

import { useCallback, useEffect, useState } from "react";
import type { EventInfo, OutboxEmail, RunResult } from "@/lib/types";

interface LiveStatus {
  enabled: boolean;
  key_configured: boolean;
  store: string;
  store_reason: string | null;
  mail_connected: boolean;
  sender: string | null;
  mail_reason: string | null;
  limits: { maxGuests: number; maxRunsPerDay: number };
  recent_runs: { run_id: string; event_id: string; event_name: string; status: string; started_at: string; guests: number }[];
}
type LiveRun = RunResult & { live: { status: string; window_open: boolean; started_at: string; closes_at: string; now_minute: number; sender: string | null; replies_received: number; emails_sent: number; emails_failed: number; note: string } };

const card = "rounded-xl border border-stone-200 bg-white p-4 shadow-sm dark:border-stone-800 dark:bg-stone-900";
const btn = "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-50";
const input = "rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm dark:border-stone-700 dark:bg-stone-950";
const pill: Record<string, string> = {
  SENT: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  QUEUED: "bg-stone-100 dark:bg-stone-800",
  FAILED: "bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-200",
  SKIPPED: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
};

export default function LivePanel({ base, deterministic, policy }: { base: { event: EventInfo; guests: { guest_id: string; name: string; email: string; vip: boolean }[] } | null; deterministic: boolean; policy: "strict" | "fill" }) {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [key, setKey] = useState("");
  const [adminKey, setAdminKey] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const [live, setLive] = useState<LiveRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await (await fetch("/api/live/status")).json());
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    loadStatus();
    try {
      setKey(sessionStorage.getItem("bb_live_key") ?? "");
      const last = sessionStorage.getItem("bb_live_run");
      if (last) setRunId(last);
    } catch {}
  }, [loadStatus]);

  // the open dashboard drives the clock: every poll also ticks the run
  useEffect(() => {
    if (!runId) return;
    let stop = false;
    const poll = async () => {
      try {
        const r = await fetch(`/api/runs/${runId}`);
        const j = await r.json();
        if (!stop) {
          if (j.ok) setLive(j);
          else setErr(j.message);
        }
      } catch (e) {
        if (!stop) setErr((e as Error).message);
      }
    };
    poll();
    const t = setInterval(poll, 15_000);
    const c = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stop = true;
      clearInterval(t);
      clearInterval(c);
    };
  }, [runId]);

  const start = async () => {
    if (!base) return;
    const real = base.guests.filter((g) => /@/.test(g.email)).length;
    if (!window.confirm(`Send REAL emails from ${status?.sender ?? "the connected Gmail"} to ${real} guest address(es) in this sheet, and the final headcount to ${base.event.host_email}?`)) return;
    setBusy(true);
    setErr(null);
    try {
      sessionStorage.setItem("bb_live_key", key);
      const res = await fetch("/api/process", {
        method: "POST",
        headers: { "content-type": "application/json", "x-live-key": key },
        body: JSON.stringify({ ...base, mode: "live", deterministic, seating_policy: policy }),
      });
      const j = await res.json();
      if (!j.ok) throw new Error(`${j.error_code}: ${j.message}`);
      setLive(j);
      setRunId(j.run_id);
      sessionStorage.setItem("bb_live_run", j.run_id);
      loadStatus();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remaining = live ? Math.max(0, Date.parse(live.live.closes_at) - now) : 0;
  const mmss = `${Math.floor(remaining / 60000)}:${String(Math.floor((remaining % 60000) / 1000)).padStart(2, "0")}`;

  return (
    <section className={`${card} border-emerald-300 dark:border-emerald-800`} aria-labelledby="live-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="live-h" className="text-lg font-semibold">
          Live run <span className="ml-1 rounded bg-emerald-700 px-2 py-0.5 text-xs text-white">real email</span>
        </h2>
        <span className="text-xs text-stone-500">
          {status ? (
            <>
              Gmail: {status.mail_connected ? <strong className="text-emerald-700 dark:text-emerald-300">{status.sender}</strong> : <span className="text-rose-700 dark:text-rose-300">not connected</span>} · store: {status.store} · key {status.key_configured ? "set" : "missing"} · max {status.limits.maxGuests} guests, {status.limits.maxRunsPerDay} runs/day
            </>
          ) : (
            "checking…"
          )}
        </span>
      </div>
      <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
        Sends invites from your Gmail to the actual addresses in the sheet, reads replies from your inbox, answers every reply in its thread, reminds on the real clock, and emails the
        final headcount to the host when the window closes. The caterer is never contacted.
      </p>

      {status && !status.mail_connected && (
        <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
          <p>{status.mail_reason ?? status.store_reason}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              Admin key <input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} className={input} autoComplete="off" />
            </label>
            <a className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`} href={`/api/auth/google/start?key=${encodeURIComponent(adminKey)}`} aria-disabled={!adminKey}>
              Connect Gmail
            </a>
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2">
          Run key <input type="password" value={key} onChange={(e) => setKey(e.target.value)} className={input} autoComplete="off" />
        </label>
        <button className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`} onClick={start} disabled={busy || !base || !key || !status?.enabled}>
          {busy ? "Sending invites…" : "Approve & start live run"}
        </button>
        {!base && <span className="text-xs text-stone-500">Load or upload a workbook first: its preview above is what you approve.</span>}
        {status?.recent_runs?.length ? (
          <label className="ml-auto flex items-center gap-2 text-xs">
            Watch
            <select className={input} value={runId ?? ""} onChange={(e) => (setRunId(e.target.value || null), sessionStorage.setItem("bb_live_run", e.target.value))}>
              <option value="">—</option>
              {status.recent_runs.map((r) => (
                <option key={r.run_id} value={r.run_id}>
                  {r.event_id} · {r.status} · {new Date(r.started_at).toLocaleTimeString()}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {err && (
        <p role="alert" className="mt-2 rounded-md bg-rose-50 p-2 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {err}
        </p>
      )}

      {live && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <span className={`rounded px-2 py-0.5 text-xs font-semibold ${live.live.window_open ? "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200" : "bg-emerald-700 text-white"}`}>{live.live.window_open ? `OPEN · closes in ${mmss}` : "CLOSED"}</span>
            <span>minute {live.live.now_minute.toFixed(1)} of {live.event.rsvp_window_minutes}</span>
            <span>{live.live.emails_sent} sent</span>
            <span>{live.live.replies_received} replies</span>
            {live.live.emails_failed > 0 && <span className="text-rose-700">{live.live.emails_failed} failed (retrying)</span>}
            <span>headcount {live.headcount.total}{live.live.window_open ? " (provisional)" : ""}</span>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold">Emails</h3>
              <ul className="mt-1 max-h-80 divide-y divide-stone-100 overflow-y-auto text-xs dark:divide-stone-800">
                {live.outbox.map((o: OutboxEmail) => (
                  <li key={o.key ?? o.id} className="flex flex-wrap items-baseline gap-2 py-1" title={o.error ?? o.body}>
                    <span className="w-10 font-mono tabular-nums text-stone-500">m{o.at_minute}</span>
                    <span className="w-28">{o.type}</span>
                    <span className="font-mono">{o.subject}</span>
                    <span className="text-stone-500">→ {o.to}</span>
                    <span className={`ml-auto rounded px-1.5 ${pill[o.status] ?? ""}`}>{o.status}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-sm font-semibold">Guests</h3>
              <ul className="mt-1 max-h-80 overflow-y-auto text-xs">
                {live.guests.map((g) => (
                  <li key={g.guest_id} className="border-t border-stone-100 py-1 dark:border-stone-800">
                    <span className="font-mono">{g.guest_id}</span> {g.name} {g.vip ? "★" : ""} · <strong>{g.status}</strong> {g.counted ? `(${g.counted})` : ""}
                    {g.last_reply && <div className="truncate text-stone-500">“{g.last_reply}”</div>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <pre className="overflow-x-auto rounded-lg bg-stone-950 p-3 font-mono text-xs text-stone-100">{`${live.live.window_open ? "PROVISIONAL - sent when the window closes\n" : ""}To: ${live.host_email.to}\nSubject: ${live.host_email.subject}\n\n${live.host_email.body}`}</pre>
          <p className="text-xs text-stone-500">{live.live.note} This page polls every 15 s and each poll also advances the run; a scheduled pinger on /api/tick keeps it moving when no one is watching.</p>
        </div>
      )}
    </section>
  );
}
