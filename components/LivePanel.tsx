"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EventInfo, Issue, OutboxEmail, RunResult } from "@/lib/types";
import { SectionHead, StatusChip, TypeChip } from "./ui";
import { isDummyAddress } from "@/lib/addresses";

interface LiveStatus {
  enabled: boolean;
  key_required: boolean;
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

const pill: Record<string, string> = {
  SENT: "chip-ok",
  QUEUED: "chip-muted",
  FAILED: "chip-err",
  SKIPPED: "chip-warn",
};

type Sheet = { event: EventInfo; guests: { guest_id: string; name: string; email: string; vip: boolean }[] };

export default function LivePanel({ base: demoBase, deterministic, policy }: { base: Sheet | null; deterministic: boolean; policy: "strict" | "fill" }) {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  // the live run's own workbook, separate from the demo above
  const [sheet, setSheet] = useState<(Sheet & { source: string; warnings: Issue[] }) | null>(null);
  const [sheetErrors, setSheetErrors] = useState<{ message: string; issues: Issue[] } | null>(null);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const base: Sheet | null = sheet;

  // validate only: a deterministic preview parses and checks the file; nothing is emailed
  const loadLiveFile = async (f: File) => {
    setLoadingSheet(true);
    setSheetErrors(null);
    try {
      const fd = new FormData();
      fd.append("file", f);
      fd.append("deterministic", "true");
      const res = await fetch("/api/process", { method: "POST", body: fd });
      const j = await res.json();
      if (!j.ok) {
        setSheet(null);
        setSheetErrors({ message: `${j.error_code}: ${j.message}`, issues: j.errors ?? [] });
        return;
      }
      setSheet({
        source: f.name,
        event: j.event,
        guests: j.guests.map((g: Sheet["guests"][number]) => ({ guest_id: g.guest_id, name: g.name, email: g.email, vip: g.vip })),
        warnings: j.warnings ?? [],
      });
      setLive(null);
      setRunId(null);
    } catch (e) {
      setSheetErrors({ message: (e as Error).message, issues: [] });
    } finally {
      setLoadingSheet(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  const [key, setKey] = useState("");
  // host email for the live run; starts as the sheet's value, editable here
  const [host, setHost] = useState("");
  const sheetHost = base?.event.host_email ?? "";
  useEffect(() => setHost(sheetHost), [sheetHost]);
  const hostValid = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(host.trim());
  const liveBase = base ? { ...base, event: { ...base.event, host_email: host.trim() } } : null;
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

  // two-step inline confirmation: browsers can silently suppress window.confirm()
  const [confirming, setConfirming] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  const start = async () => {
    if (!liveBase) return;
    setBusy(true);
    setErr(null);
    setInfo("Starting the live run and sending invites…");
    try {
      sessionStorage.setItem("bb_live_key", key);
      const res = await fetch("/api/process", {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { "x-live-key": key } : {}) },
        body: JSON.stringify({ ...liveBase, mode: "live", deterministic, seating_policy: policy }),
      });
      const text = await res.text();
      let j: { ok?: boolean; error_code?: string; message?: string; run_id?: string } & Record<string, unknown>;
      try {
        j = JSON.parse(text);
      } catch {
        throw new Error(`Server returned ${res.status} without JSON`);
      }
      if (!j.ok) throw new Error(`${j.error_code}: ${j.message}`);
      if (!("live" in j)) throw new Error("The server ran a preview instead of a live run. Refresh the page and try again.");
      setInfo(null);
      setLive(j as unknown as LiveRun);
      setRunId(j.run_id ?? null);
      sessionStorage.setItem("bb_live_run", j.run_id ?? "");
      loadStatus();
    } catch (e) {
      setInfo(null);
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const dummies = liveBase ? [liveBase.event.host_email, ...liveBase.guests.map((g) => g.email)].filter((e) => /@/.test(e) && isDummyAddress(e)) : [];
  const realGuests = base ? base.guests.filter((g) => /@.+\./.test(g.email) && !isDummyAddress(g.email)).length : 0;
  const checks: [boolean, string, string][] = [
    [Boolean(status?.mail_connected && status?.store !== "unavailable"), "Gmail connected", status?.mail_connected ? `Sends as ${status.sender}` : status?.mail_reason ?? "checking…"],
    [Boolean(base), "Workbook loaded", base ? `${base.event.event_id} · ${realGuests} guest${realGuests === 1 ? "" : "s"} to email · window ${base.event.rsvp_window_minutes} min` : "Upload it in step 01 above"],
    [Boolean(base) && hostValid && dummies.length === 0, "Real addresses only", !base ? "Checked after upload" : !hostValid ? "Enter a valid host email below" : dummies.length ? `Replace placeholder: ${dummies.slice(0, 3).join(", ")}${dummies.length > 3 ? "…" : ""}` : `Host report goes to ${host.trim()}`],
    ...(status?.key_required ? ([[Boolean(key), "Run key entered", key ? "Will be checked by the server" : "The LIVE_RUN_KEY you set in Vercel"]] as [boolean, string, string][]) : []),
  ];
  const ready = Boolean(status?.enabled) && checks.every(([ok]) => ok);

  const remaining = live ? Math.max(0, Date.parse(live.live.closes_at) - now) : 0;
  const mmss = `${Math.floor(remaining / 60000)}:${String(Math.floor((remaining % 60000) / 1000)).padStart(2, "0")}`;

  return (
    <section id="live" className="panel panel-pad relative scroll-mt-24 overflow-hidden" aria-labelledby="live-h">
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHead step="LIVE" label="Real email · your Gmail" id="live-h" title="Run it for real" />
        <div className="flex flex-wrap items-center gap-1.5">
          {status ? (
            <>
              <span className={status.mail_connected ? "chip-ok" : "chip-err"}>{status.mail_connected ? `gmail · ${status.sender}` : "gmail not connected"}</span>
              <span className={status.store === "postgres" ? "chip-ok" : "chip-warn"}>store · {status.store}</span>
              {status.key_required && <span className={status.key_configured ? "chip-ok" : "chip-err"}>run key required</span>}
              <span className="chip-muted">
                ≤{status.limits.maxGuests} guests · {status.limits.maxRunsPerDay}/day
              </span>
            </>
          ) : (
            <span className="chip-muted">checking…</span>
          )}
        </div>
      </div>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
        Invites go from your Gmail to the actual addresses in the sheet. Replies are read from your inbox and every one is answered in its thread. Reminders follow the real clock, and the
        host gets the final headcount when the window closes. The caterer is never contacted.
      </p>

      {/* ---------- the live run's own workbook ---------- */}
      <div className="mt-5">
        <div className="eyebrow mb-2">
          <span className="text-accent">01</span> Upload the workbook for this live run
        </div>
        {!sheet ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files?.[0];
              if (f) loadLiveFile(f);
            }}
            className={`flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center transition-colors ${drag ? "border-accent bg-accent-soft" : "border-line-strong"}`}
          >
            <p className="font-light">Drop the real guest list here (.xlsx or .csv)</p>
            <p className="text-xs text-muted">It is only checked at this step. Nothing is emailed until you approve below.</p>
            <input ref={fileRef} id="live-file" type="file" accept=".xlsx,.xls,.csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && loadLiveFile(e.target.files[0])} />
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              <label htmlFor="live-file" className="btn-primary cursor-pointer py-1.5" tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileRef.current?.click()}>
                {loadingSheet ? "Checking…" : "Choose workbook"}
              </label>
              {demoBase && (
                <button className="btn-ghost py-1.5" onClick={() => setSheet({ ...demoBase, source: "workbook from the preview above", warnings: [] })}>
                  Use the workbook from the preview above
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-line">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-3 text-sm">
              <span className="font-medium">{sheet.event.event_name}</span>
              <span className="chip-muted">{sheet.event.event_id}</span>
              <span className="text-xs text-muted">
                capacity {sheet.event.venue_capacity} · reminders every {sheet.event.reminder_gap_minutes} min · window {sheet.event.rsvp_window_minutes} min
              </span>
              <span className="ml-auto text-xs text-subtle">{sheet.source}</span>
              <button className="btn-quiet py-1 text-xs" onClick={() => setSheet(null)}>
                Replace
              </button>
            </div>
            <ul className="max-h-56 divide-y divide-line overflow-y-auto text-xs">
              {sheet.guests.map((g) => {
                const bad = !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(g.email);
                const dummy = !bad && isDummyAddress(g.email);
                return (
                  <li key={g.guest_id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                    <span className="w-14 font-mono text-subtle">{g.guest_id}</span>
                    <span className="min-w-32">{g.name}</span>
                    {g.vip && <span className="chip-warn">VIP</span>}
                    <span className={`ml-auto font-mono ${bad || dummy ? "text-err" : "text-muted"}`}>{g.email || "(no email)"}</span>
                    {bad ? <span className="chip-err">not emailed</span> : dummy ? <span className="chip-err">placeholder</span> : <span className="chip-ok">will be invited</span>}
                  </li>
                );
              })}
            </ul>
            {sheet.warnings.length > 0 && (
              <div className="border-t border-line px-4 py-2 text-xs text-warn">
                {sheet.warnings.length} note{sheet.warnings.length > 1 ? "s" : ""}: {sheet.warnings.slice(0, 3).map((w) => w.message).join(" · ")}
                {sheet.warnings.length > 3 ? " …" : ""}
              </div>
            )}
          </div>
        )}
        {sheetErrors && (
          <div role="alert" className="mt-3 rounded-md border border-err/30 bg-err/10 px-3 py-2 text-sm text-err">
            <p>{sheetErrors.message}</p>
            {sheetErrors.issues.length > 1 && (
              <ul className="mt-1 list-inside list-disc text-xs">
                {sheetErrors.issues.map((i, n) => (
                  <li key={n}>
                    {i.sheet ? `${i.sheet} ` : ""}
                    {i.row ? `row ${i.row} ` : ""}
                    {i.column ? `· ${i.column} ` : ""}— {i.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {status && !status.mail_connected && (
        <div className="mt-4 rounded-md border border-warn/30 bg-warn/10 p-4 text-sm">
          <p className="text-warn">{status.mail_reason ?? status.store_reason}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <span className="eyebrow">Admin key</span>
              <input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} className="input w-56 py-1" autoComplete="off" />
            </label>
            <a className="btn-primary py-1.5" href={`/api/auth/google/start?key=${encodeURIComponent(adminKey)}`} aria-disabled={!adminKey}>
              Connect Gmail
            </a>
          </div>
        </div>
      )}

      <div className="eyebrow mb-2 mt-6">
        <span className="text-accent">02</span> Check and approve
      </div>
      <div className={`tiles grid-cols-1 sm:grid-cols-2 ${checks.length > 3 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {checks.map(([ok, title, detail]) => (
          <div key={title} className="tile py-3">
            <div className="flex items-center gap-2 text-sm">
              <span className={ok ? "text-accent" : "text-err"}>{ok ? "✓" : "✕"}</span>
              <span>{title}</span>
            </div>
            <div className="mt-1 text-xs leading-snug text-muted">{detail}</div>
          </div>
        ))}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4 text-sm">
        {base && (
          <label className="flex items-center gap-2">
            <span className="eyebrow">Host email</span>
            <input
              type="email"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              className={`input w-72 py-1 ${hostValid && !isDummyAddress(host.trim()) ? "" : "border-err/60"}`}
              aria-describedby="host-help"
              autoComplete="email"
            />
          </label>
        )}
        {status?.key_required && (
          <label className="flex items-center gap-2">
            <span className="eyebrow">Run key</span>
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} className="input w-56 py-1" autoComplete="off" />
          </label>
        )}
        {!confirming ? (
          <button className="btn-primary py-1.5" onClick={() => setConfirming(true)} disabled={busy || !ready}>
            Approve & start live run
          </button>
        ) : (
          <span className="flex flex-wrap items-center gap-2 rounded-md border border-accent/40 bg-accent-soft px-3 py-1.5">
            <span className="text-xs">
              Send <strong>real</strong> email from {status?.sender} to {realGuests} guest{realGuests === 1 ? "" : "s"}; headcount to {host.trim()}?
            </span>
            <button className="btn-primary py-1" onClick={start} disabled={busy}>
              {busy ? "Sending…" : "Yes, send"}
            </button>
            <button className="btn-quiet py-1" onClick={() => setConfirming(false)} disabled={busy}>
              Cancel
            </button>
          </span>
        )}
        {!ready && !busy && <span className="text-xs text-subtle">Fix the ✕ items above to enable sending.</span>}
        {base && host.trim() !== sheetHost && (
          <span id="host-help" className="w-full text-xs text-subtle">
            Overrides the sheet&apos;s host_email ({sheetHost}) for this live run only.
          </span>
        )}
        {status?.recent_runs?.length ? (
          <label className="ml-auto flex items-center gap-2 text-xs">
            <span className="eyebrow">Watch</span>
            <select className="input w-auto py-1 text-xs" value={runId ?? ""} onChange={(e) => (setRunId(e.target.value || null), sessionStorage.setItem("bb_live_run", e.target.value))}>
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
      {info && (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-accent">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" /> {info}
        </p>
      )}
      {err && (
        <p role="alert" className="mt-3 rounded-md border border-err/30 bg-err/10 px-3 py-2 text-sm text-err">
          {err}
        </p>
      )}

      {live && (
        <div className="mt-6 space-y-4">
          <div className="tiles grid-cols-2 md:grid-cols-5">
            <div className="tile">
              <div className="eyebrow">Window</div>
              <div className={`mt-2 text-2xl font-light tabular-nums ${live.live.window_open ? "text-info" : "text-accent"}`}>{live.live.window_open ? mmss : "closed"}</div>
            </div>
            <div className="tile">
              <div className="eyebrow">Minute</div>
              <div className="mt-2 text-2xl font-light tabular-nums">
                {live.live.now_minute.toFixed(1)}
                <span className="text-sm text-subtle"> / {live.event.rsvp_window_minutes}</span>
              </div>
            </div>
            <div className="tile">
              <div className="eyebrow">Emails sent</div>
              <div className="mt-2 text-2xl font-light tabular-nums">
                {live.live.emails_sent}
                {live.live.emails_failed > 0 && <span className="text-sm text-err"> · {live.live.emails_failed} retrying</span>}
              </div>
            </div>
            <div className="tile">
              <div className="eyebrow">Replies</div>
              <div className="mt-2 text-2xl font-light tabular-nums">{live.live.replies_received}</div>
            </div>
            <div className="tile">
              <div className="eyebrow">Headcount{live.live.window_open ? " · provisional" : ""}</div>
              <div className="mt-2 text-2xl font-light tabular-nums text-accent">{live.headcount.total}</div>
            </div>
          </div>
          <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <div className="rounded-md border border-line">
              <div className="eyebrow border-b border-line px-3 py-2">Emails</div>
              <ul className="max-h-80 divide-y divide-line overflow-y-auto text-xs">
                {live.outbox.map((o: OutboxEmail) => (
                  <li key={o.key ?? o.id} className="flex flex-wrap items-center gap-2 px-3 py-2" title={o.error ?? o.body}>
                    <span className="w-10 font-mono tabular-nums text-subtle">m{o.at_minute}</span>
                    <TypeChip type={o.type} n={o.reminder_number} />
                    <span className="min-w-0 flex-1 truncate font-mono">{o.subject}</span>
                    <span className="hidden text-subtle xl:inline">→ {o.to}</span>
                    <span className={pill[o.status] ?? "chip-muted"}>{o.status}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-md border border-line">
              <div className="eyebrow border-b border-line px-3 py-2">Guests</div>
              <ul className="max-h-80 divide-y divide-line overflow-y-auto text-xs">
                {live.guests.map((g) => (
                  <li key={g.guest_id} className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-subtle">{g.guest_id}</span>
                      <span className="truncate">{g.name}</span>
                      {g.vip ? <span className="text-warn">★</span> : null}
                      <span className="ml-auto">
                        <StatusChip status={g.status} suffix={g.counted ? ` · ${g.counted}` : ""} />
                      </span>
                    </div>
                    {g.last_reply && <div className="mt-1 truncate text-subtle">“{g.last_reply}”</div>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <pre className="code">{`${live.live.window_open ? "PROVISIONAL · sent when the window closes\n" : ""}To: ${live.host_email.to}\nSubject: ${live.host_email.subject}\n\n${live.host_email.body}`}</pre>
          <p className="text-xs text-subtle">{live.live.note} This page polls every 15 s and each poll also advances the run; a scheduled pinger on /api/tick keeps it moving when no one is watching.</p>
        </div>
      )}
    </section>
  );
}
