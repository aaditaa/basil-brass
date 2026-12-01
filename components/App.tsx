"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { finalizeSeating } from "@/lib/lifecycle";
import { generateReplies, REPLY_POOL } from "@/lib/replygen";
import type { ErrorResult, Issue, OutboxEmail, RunResult } from "@/lib/types";
import LivePanel from "./LivePanel";

type Tab = "upload" | "json" | "sample";
interface SimReply {
  key: number;
  guest_id: string;
  text: string;
  at_minute: number;
}
type GuestLite = { guest_id: string; name: string; email: string; vip: boolean | string };

const card = "rounded-xl border border-stone-200 bg-white p-4 shadow-sm dark:border-stone-800 dark:bg-stone-900";
const btn =
  "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-50";
const btnPrimary = `${btn} bg-emerald-700 text-white hover:bg-emerald-800`;
const btnGhost = `${btn} border border-stone-300 hover:bg-stone-100 dark:border-stone-700 dark:hover:bg-stone-800`;
const input = "w-full rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm dark:border-stone-700 dark:bg-stone-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500";

const QUICK = ["yes, bringing my wife, she's vegetarian", "maybe", "please stop emailing me", "Sorry, can't make it", "haan aa raha hoon, 2 log", "Count me in, Jain food please", "yes +2"];

const statusColor: Record<string, string> = {
  ATTENDING: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  DECLINED: "bg-stone-200 text-stone-800 dark:bg-stone-800 dark:text-stone-200",
  WAITLISTED: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  NO_REPLY: "bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-200",
};

const typeColor: Record<string, string> = {
  INVITE: "text-sky-700 dark:text-sky-300",
  REMINDER: "text-indigo-700 dark:text-indigo-300",
  CLARIFICATION: "text-violet-700 dark:text-violet-300",
  WAITLIST: "text-amber-700 dark:text-amber-300",
  ACKNOWLEDGEMENT: "text-teal-700 dark:text-teal-300",
  CONFIRMATION: "text-emerald-700 dark:text-emerald-300",
  ESCALATION: "text-rose-700 dark:text-rose-300 font-semibold",
  HEADCOUNT: "text-emerald-700 dark:text-emerald-300 font-semibold",
  ERROR: "text-rose-700 dark:text-rose-300 font-semibold",
};

export default function App() {
  const [tab, setTab] = useState<Tab>("sample");
  const [loading, setLoading] = useState(false);
  const [netError, setNetError] = useState<string | null>(null);
  const [run, setRun] = useState<RunResult | null>(null);
  const [failure, setFailure] = useState<ErrorResult | null>(null);
  const [jsonText, setJsonText] = useState("");
  const [deterministic, setDeterministic] = useState(false);
  const [policy, setPolicy] = useState<"strict" | "fill">("strict");
  const [replies, setReplies] = useState<SimReply[]>([]);
  const [seed, setSeed] = useState(42);
  const [capacity, setCapacity] = useState<number | null>(null);
  const [outbox, setOutbox] = useState<OutboxEmail[]>([]);
  const [approved, setApproved] = useState(false);
  const [openMail, setOpenMail] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef(1);

  const base = useMemo(() => (run ? { event: run.event, guests: run.guests.map((g) => ({ guest_id: g.guest_id, name: g.name, email: g.email, vip: g.vip })) } : null), [run]);

  const accept = useCallback((body: RunResult | ErrorResult) => {
    if (body.ok) {
      setRun(body);
      setFailure(null);
      setCapacity(body.event.venue_capacity);
      setOutbox(body.outbox);
      setApproved(false);
    } else {
      setFailure(body);
      setRun(null);
      setOutbox(body.outbox ?? []);
    }
  }, []);

  const post = useCallback(
    async (init: RequestInit) => {
      setLoading(true);
      setNetError(null);
      try {
        const res = await fetch("/api/process", { method: "POST", ...init });
        const text = await res.text();
        let body: RunResult | ErrorResult;
        try {
          body = JSON.parse(text);
        } catch {
          throw new Error(`Server returned non-JSON (${res.status})`);
        }
        if (res.status === 429) throw new Error((body as ErrorResult).message);
        accept(body);
        return body;
      } catch (e) {
        setNetError((e as Error).message);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [accept],
  );

  const toSim = (list: { guest_id: string; text: string; at_minute: number }[]) => list.map((r) => ({ ...r, key: keyRef.current++ }));

  const runSample = async () => {
    setLoading(true);
    try {
      const ex = await (await fetch("/api/example")).json();
      setReplies(toSim(ex.replies));
      setJsonText(JSON.stringify(ex, null, 2));
      await post({ headers: { "content-type": "application/json" }, body: JSON.stringify({ ...ex, deterministic, seating_policy: policy }) });
    } catch (e) {
      setNetError((e as Error).message);
      setLoading(false);
    }
  };

  const uploadFile = async (f: File) => {
    const fd = new FormData();
    fd.append("file", f);
    fd.append("deterministic", String(deterministic));
    fd.append("seating_policy", policy);
    if (replies.length) fd.append("replies", JSON.stringify(replies.map(({ key: _k, ...r }) => r)));
    await post({ body: fd });
  };

  const runJson = async () => {
    let obj: unknown;
    try {
      obj = JSON.parse(jsonText);
    } catch (e) {
      setNetError(`JSON parse error: ${(e as Error).message}`);
      return;
    }
    const b = await post({ headers: { "content-type": "application/json" }, body: JSON.stringify(obj) });
    if (b && b.ok && obj && typeof obj === "object" && Array.isArray((obj as { replies?: unknown }).replies)) setReplies(toSim((obj as { replies: SimReply[] }).replies));
  };

  const replay = async () => {
    if (!base) return;
    await post({
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...base, replies: replies.map(({ key: _k, ...r }) => r), deterministic, seating_policy: policy }),
    });
  };

  const generate = () => {
    if (!run) return;
    setReplies(toSim(generateReplies(run.guests.map((g) => g.guest_id), run.event.rsvp_window_minutes, seed)));
  };

  // capacity slider: re-seat instantly in the browser, no model call
  const view = useMemo(() => {
    if (!run) return null;
    if (capacity === null || capacity === run.event.venue_capacity) return { guests: run.guests, headcount: run.headcount, dietary: run.dietary, host_email: run.host_email, escalations: run.escalations, preview: false };
    const ev = { ...run.event, venue_capacity: capacity };
    const f = finalizeSeating({ event: ev, rows: run.guests, policy: run.meta.seating_policy });
    return { ...f, preview: true };
  }, [run, capacity]);

  const issues: Issue[] = [...(failure?.errors ?? []), ...(failure?.warnings ?? []), ...(run?.warnings ?? [])];

  const exportRun = async (format: "xlsx" | "csv" | "json" | "eml") => {
    if (!run) return;
    const payload = view?.preview ? { ...run, guests: view.guests, headcount: view.headcount, dietary: view.dietary, host_email: view.host_email, outbox } : { ...run, outbox };
    const res = await fetch("/api/export", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run: payload, format }) });
    if (!res.ok) {
      setNetError("Export failed");
      return;
    }
    const blob = await res.blob();
    const name = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? `run.${format}`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const approve = () => {
    setOutbox((o) => o.map((m) => ({ ...m, status: "SIMULATED_SENT" })));
    setApproved(true);
  };

  return (
    <div className="space-y-6">
      <section className={card} aria-labelledby="in-h">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="in-h" className="text-lg font-semibold">
            1. Event workbook
          </h2>
          <div role="tablist" aria-label="Input method" className="flex gap-1 rounded-lg bg-stone-100 p-1 dark:bg-stone-800">
            {(
              [
                ["sample", "Sample event"],
                ["upload", "Upload file"],
                ["json", "Paste JSON"],
              ] as [Tab, string][]
            ).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`${btn} ${tab === k ? "bg-white shadow dark:bg-stone-950" : ""}`}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          {tab === "sample" && (
            <div className="flex flex-wrap items-center gap-3">
              <button className={btnPrimary} onClick={runSample} disabled={loading}>
                {loading ? "Running…" : "Load sample event"}
              </button>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- file download from an API route */}
              <a className={btnGhost} href="/api/sample">
                Download sample .xlsx
              </a>
              <span className="text-sm text-stone-600 dark:text-stone-400">12 guests, 3 VIPs, 12 replies: plus-ones, a clarification, an opt-out, Hinglish, a silent VIP and a late reply. Runs the full 45-minute window in one request.</span>
            </div>
          )}
          {tab === "upload" && (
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
                if (f) uploadFile(f);
              }}
              className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-8 text-center ${drag ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30" : "border-stone-300 dark:border-stone-700"}`}
            >
              <p className="font-medium">Drop an .xlsx or .csv here</p>
              <p className="text-sm text-stone-600 dark:text-stone-400">Sheets: Guests (guest_id, name, email, vip) and Event (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes)</p>
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,text/csv" className="sr-only" id="file" onChange={(e) => e.target.files?.[0] && uploadFile(e.target.files[0])} />
              <label htmlFor="file" className={btnPrimary} tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileRef.current?.click()}>
                {loading ? "Processing…" : "Choose file"}
              </label>
              {replies.length > 0 && <p className="text-xs text-stone-500">The {replies.length} simulated replies below will be sent with the file.</p>}
            </div>
          )}
          {tab === "json" && (
            <div className="space-y-2">
              <label htmlFor="json" className="text-sm font-medium">
                POST body ({"{ event, guests, replies }"} or {"{ file_base64 }"})
              </label>
              <textarea id="json" value={jsonText} onChange={(e) => setJsonText(e.target.value)} rows={10} className={`${input} font-mono text-xs`} placeholder='{"event": {...}, "guests": [...], "replies": [...]}' />
              <div className="flex gap-2">
                <button className={btnPrimary} onClick={runJson} disabled={loading || !jsonText.trim()}>
                  Run
                </button>
                <button
                  className={btnGhost}
                  onClick={async () => setJsonText(JSON.stringify(await (await fetch("/api/example")).json(), null, 2))}
                >
                  Insert example
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-stone-200 pt-3 text-sm dark:border-stone-800">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={deterministic} onChange={(e) => setDeterministic(e.target.checked)} /> Deterministic (rules only, skip Gemini)
          </label>
          <label className="flex items-center gap-2">
            Seating
            <select value={policy} onChange={(e) => setPolicy(e.target.value as "strict" | "fill")} className={`${input} w-auto`}>
              <option value="strict">strict priority</option>
              <option value="fill">fill gaps</option>
            </select>
          </label>
        </div>
        {loading && (
          <p role="status" className="mt-3 animate-pulse text-sm text-emerald-700 dark:text-emerald-300">
            Simulating the RSVP window…
          </p>
        )}
        {netError && (
          <p role="alert" className="mt-3 rounded-md bg-rose-50 p-2 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
            {netError}
          </p>
        )}
      </section>

      {issues.length > 0 && (
        <section className={`${card} ${failure ? "border-rose-300 dark:border-rose-800" : ""}`} aria-labelledby="val-h">
          <h2 id="val-h" className="text-lg font-semibold">
            Validation {failure ? <span className="ml-2 rounded bg-rose-600 px-2 py-0.5 text-xs text-white">{failure.error_code}</span> : null}
          </h2>
          {failure && <p className="mt-1 text-sm">{failure.message} No guest was emailed; the host gets the error email below.</p>}
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-stone-500">
                <tr>
                  <th className="py-1 pr-3">Code</th>
                  <th className="pr-3">Sheet</th>
                  <th className="pr-3">Row</th>
                  <th className="pr-3">Column</th>
                  <th>Problem</th>
                </tr>
              </thead>
              <tbody>
                {issues.map((i, n) => (
                  <tr key={n} className="border-t border-stone-100 dark:border-stone-800">
                    <td className={`py-1 pr-3 font-mono text-xs ${i.code.startsWith("E_") ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300"}`}>{i.code}</td>
                    <td className="pr-3">{i.sheet ?? "–"}</td>
                    <td className="pr-3">{i.row ?? "–"}</td>
                    <td className="pr-3 font-mono text-xs">{i.column ?? "–"}</td>
                    <td>{i.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {failure?.host_email && (
            <pre className="mt-3 overflow-x-auto rounded-lg bg-stone-950 p-3 font-mono text-xs text-stone-100">
              {`To: ${failure.host_email.to ?? "(host email unknown)"}\nSubject: ${failure.host_email.subject}\n\n${failure.host_email.body}`}
            </pre>
          )}
        </section>
      )}

      {run && (
        <section className={card} aria-labelledby="sim-h">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="sim-h" className="text-lg font-semibold">
              2. Reply simulator
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-1">
                Seed
                <input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 0)} className={`${input} w-20`} />
              </label>
              <button className={btnGhost} onClick={generate}>
                Generate replies
              </button>
              <button className={btnGhost} onClick={() => setReplies((r) => [...r, { key: keyRef.current++, guest_id: run.guests[0]?.guest_id ?? "", text: "", at_minute: 5 }])}>
                Add reply
              </button>
              <button className={btnGhost} onClick={() => setReplies([])}>
                Clear
              </button>
              <button className={btnPrimary} onClick={replay} disabled={loading}>
                {loading ? "Replaying…" : "Replay window"}
              </button>
            </div>
          </div>
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
            Type what guests wrote back and the minute it arrived (window: {run.event.rsvp_window_minutes} min, reminders at {run.event.reminder_gap_minutes} and {run.event.reminder_gap_minutes * 2}). Leave a guest out to keep them silent.
          </p>
          <div className="mt-2 flex flex-wrap gap-1" aria-label="Quick reply phrases">
            {QUICK.concat(REPLY_POOL.unclear.slice(1, 2)).map((q) => (
              <span key={q} className="rounded-full bg-stone-100 px-2 py-0.5 text-xs dark:bg-stone-800">
                {q}
              </span>
            ))}
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-stone-500">
                <tr>
                  <th className="py-1 pr-2">Guest</th>
                  <th className="pr-2">Reply</th>
                  <th className="w-24 pr-2">Minute</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {replies.map((r) => (
                  <tr key={r.key} className="border-t border-stone-100 dark:border-stone-800">
                    <td className="py-1 pr-2">
                      <select aria-label="Guest" value={r.guest_id} onChange={(e) => setReplies((l) => l.map((x) => (x.key === r.key ? { ...x, guest_id: e.target.value } : x)))} className={input}>
                        {run.guests.map((g) => (
                          <option key={g.guest_id} value={g.guest_id}>
                            {g.guest_id} {g.name}
                            {g.vip ? " ★" : ""}
                          </option>
                        ))}
                        {!run.guests.some((g) => g.guest_id === r.guest_id) && <option value={r.guest_id}>{r.guest_id} (unknown)</option>}
                      </select>
                    </td>
                    <td className="pr-2">
                      <input aria-label="Reply text" list="quick" value={r.text} onChange={(e) => setReplies((l) => l.map((x) => (x.key === r.key ? { ...x, text: e.target.value } : x)))} className={input} />
                    </td>
                    <td className="pr-2">
                      <input aria-label="Minute" type="number" min={0} value={r.at_minute} onChange={(e) => setReplies((l) => l.map((x) => (x.key === r.key ? { ...x, at_minute: Number(e.target.value) } : x)))} className={input} />
                    </td>
                    <td>
                      <button aria-label="Remove reply" className={`${btn} text-rose-700`} onClick={() => setReplies((l) => l.filter((x) => x.key !== r.key))}>
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <datalist id="quick">
              {QUICK.map((q) => (
                <option key={q} value={q} />
              ))}
            </datalist>
          </div>
        </section>
      )}

      {run && view && (
        <>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Headcount summary">
            {(
              [
                ["Headcount", view.headcount.total, "text-emerald-700 dark:text-emerald-300"],
                ["Attending", view.headcount.attending, ""],
                ["Declined", view.headcount.declined, ""],
                ["Waitlisted", view.headcount.waitlisted, "text-amber-700 dark:text-amber-300"],
                ["No reply", view.headcount.no_reply, "text-rose-700 dark:text-rose-300"],
                ["Seats free", view.headcount.seats_free, ""],
              ] as [string, number, string][]
            ).map(([l, n, c]) => (
              <div key={l} className={card}>
                <div className="text-xs uppercase tracking-wide text-stone-500">{l}</div>
                <div className={`text-3xl font-semibold tabular-nums ${c}`}>{n}</div>
              </div>
            ))}
          </section>

          <section className={card} aria-labelledby="cap-h">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="cap-h" className="text-lg font-semibold">
                Venue capacity: <span className="tabular-nums">{capacity}</span>
                {view.preview && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">preview: re-seated in your browser</span>}
              </h2>
              <span className="text-sm text-stone-500">
                AI: {run.meta.ai_used ? `${run.meta.provider} · ${run.meta.model}` : `rules only${run.meta.fallback_reason ? ` (${run.meta.fallback_reason})` : ""}`} · rules {run.meta.rules_hits} / model {run.meta.model_hits} · {run.meta.duration_ms} ms · ~${run.meta.cost_usd_estimate.toFixed(5)}
              </span>
            </div>
            <input
              aria-label="Venue capacity"
              type="range"
              min={1}
              max={Math.max(run.event.venue_capacity, view.guests.reduce((s, g) => s + (g.requested_attendance ? g.party_size : 0), 0) + 5, 20)}
              value={capacity ?? run.event.venue_capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
              className="mt-3 w-full accent-emerald-700"
            />
          </section>

          {view.escalations.length > 0 && (
            <section className="rounded-xl border-2 border-rose-400 bg-rose-50 p-4 dark:border-rose-700 dark:bg-rose-950/40" aria-labelledby="esc-h">
              <h2 id="esc-h" className="text-lg font-semibold text-rose-800 dark:text-rose-200">
                Escalations ({view.escalations.length})
              </h2>
              <ul className="mt-2 space-y-2">
                {view.escalations.map((e) => (
                  <li key={e.guest_id}>
                    <div className="font-mono text-sm font-semibold text-rose-800 dark:text-rose-200">{e.subject}</div>
                    <pre className="whitespace-pre-wrap font-sans text-sm text-rose-900 dark:text-rose-100">{e.body}</pre>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <section className={card} aria-labelledby="host-h">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="host-h" className="text-lg font-semibold">
                  3. Host headcount email
                </h2>
                <div className="flex gap-2">
                  <button
                    className={btnGhost}
                    onClick={async () => {
                      await navigator.clipboard.writeText(view.host_email.body);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? "Copied" : "Copy"}
                  </button>
                  <button className={btnPrimary} onClick={approve} disabled={approved}>
                    {approved ? "Approved · sent (simulated)" : "Approve & send"}
                  </button>
                </div>
              </div>
              <p className="mt-1 text-xs text-stone-500">
                Review gate: nothing in the outbox is marked sent until you approve. The system never emails the caterer: forward this to them yourself.
              </p>
              <pre className="mt-3 overflow-x-auto rounded-lg bg-stone-950 p-3 font-mono text-sm leading-relaxed text-stone-100">
                {`To: ${view.host_email.to}\nSubject: ${view.host_email.subject}\n\n${view.host_email.body}`}
              </pre>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className={btnGhost} onClick={() => exportRun("eml")}>
                  .eml
                </button>
                <button className={btnGhost} onClick={() => exportRun("xlsx")}>
                  .xlsx
                </button>
                <button className={btnGhost} onClick={() => exportRun("csv")}>
                  .csv
                </button>
                <button className={btnGhost} onClick={() => exportRun("json")}>
                  .json
                </button>
                <button className={btnGhost} onClick={() => window.print()}>
                  Print run sheet
                </button>
              </div>
            </section>

            <section className={card} aria-labelledby="tl-h">
              <h2 id="tl-h" className="text-lg font-semibold">
                Timeline
              </h2>
              <ol className="mt-3 max-h-[28rem] space-y-1 overflow-y-auto border-l-2 border-stone-200 pl-4 text-sm dark:border-stone-700">
                {run.timeline.map((t, i) => (
                  <li key={i} className="relative">
                    <span className={`absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full ${t.event.startsWith("REMINDER") ? "bg-indigo-500" : t.event.startsWith("CLARIF") ? "bg-violet-500" : t.event.startsWith("ESCAL") ? "bg-rose-600" : t.event.includes("CLOSED") || t.event.includes("HOST") ? "bg-emerald-600" : "bg-stone-400"}`} />
                    <span className="font-mono text-xs tabular-nums text-stone-500">m{String(t.at_minute).padStart(2, "0")}</span> <span className="font-medium">{t.event}</span>
                    {t.count !== undefined && <span className="text-stone-500"> · {t.count}</span>}
                    {t.guest_id && <span className="text-stone-500"> · {t.guest_id}</span>}
                    {t.detail && <span className="text-stone-500"> · {t.detail}</span>}
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <section className={card} aria-labelledby="ob-h">
            <h2 id="ob-h" className="text-lg font-semibold">
              Outbox ({outbox.length}) <span className="text-sm font-normal text-stone-500">· {approved ? "sent (simulated)" : "drafts pending approval; click to edit"}</span>
            </h2>
            <ul className="mt-3 divide-y divide-stone-100 dark:divide-stone-800">
              {outbox.map((m) => (
                <li key={m.id} className="py-1.5">
                  <button className="flex w-full flex-wrap items-baseline gap-2 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500" onClick={() => setOpenMail(openMail === m.id ? null : m.id)} aria-expanded={openMail === m.id}>
                    <span className="w-10 font-mono text-xs tabular-nums text-stone-500">m{m.at_minute}</span>
                    <span className={`w-28 text-xs ${typeColor[m.type]}`}>
                      {m.type}
                      {m.reminder_number ? ` ${m.reminder_number}` : ""}
                    </span>
                    <span className="font-mono text-xs">{m.subject}</span>
                    <span className="text-xs text-stone-500">→ {m.to}</span>
                    <span className={`ml-auto rounded px-1.5 text-[10px] ${m.status === "SIMULATED_SENT" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200" : "bg-stone-100 dark:bg-stone-800"}`}>{m.status === "SIMULATED_SENT" ? "sent" : "draft"}</span>
                  </button>
                  {openMail === m.id && (
                    <textarea
                      aria-label={`Body of ${m.subject}`}
                      value={m.body}
                      readOnly={approved || m.type === "HEADCOUNT" || m.type === "ESCALATION"}
                      onChange={(e) => setOutbox((o) => o.map((x) => (x.id === m.id ? { ...x, body: e.target.value } : x)))}
                      rows={8}
                      className={`${input} mt-2 font-mono text-xs`}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className={`${card} print:border-0 print:shadow-none`} aria-labelledby="rs-h" id="run-sheet">
            <h2 id="rs-h" className="text-lg font-semibold">
              Run sheet · {run.event.event_name} ({run.event.event_id})
            </h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-stone-500">
                  <tr>
                    <th className="py-1 pr-3">Guest</th>
                    <th className="pr-3">Status</th>
                    <th className="pr-3">Seats</th>
                    <th className="pr-3">Dietary</th>
                    <th className="pr-3">Reminders</th>
                    <th className="pr-3">By</th>
                    <th>Last reply</th>
                  </tr>
                </thead>
                <tbody>
                  {view.guests.map((g) => (
                    <tr key={g.guest_id} className="border-t border-stone-100 align-top dark:border-stone-800">
                      <td className="py-1 pr-3">
                        <span className="font-mono text-xs">{g.guest_id}</span> {g.name} {g.vip && <span title="VIP" className="text-amber-600">★</span>}
                        {g.opted_out && <span className="ml-1 text-xs text-stone-500">(opted out)</span>}
                      </td>
                      <td className="pr-3">
                        <span className={`rounded px-1.5 py-0.5 text-xs ${statusColor[g.status]}`}>
                          {g.status}
                          {g.waitlist_position ? ` #${g.waitlist_position}` : ""}
                        </span>
                      </td>
                      <td className="pr-3 tabular-nums">{g.counted}</td>
                      <td className="pr-3 text-xs">{g.dietary.join(", ") || "–"}</td>
                      <td className="pr-3 tabular-nums">
                        {g.reminders_sent}
                        {g.clarification_sent ? " +clarify" : ""}
                      </td>
                      <td className="pr-3 text-xs">{g.classified_by ?? "–"}</td>
                      <td className="max-w-xs truncate text-xs text-stone-600 dark:text-stone-400" title={g.last_reply ?? ""}>
                        {g.last_reply ?? "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 text-sm">
              <strong>Dietary:</strong> {view.dietary.length ? view.dietary.map((d) => `${d.code} ${d.count}`).join(" · ") : "none recorded"}
            </div>
          </section>
        </>
      )}

      <LivePanel base={base} deterministic={deterministic} policy={policy} />

      {!run && !failure && !loading && (
        <p className="text-center text-sm text-stone-500">
          Start with <strong>Load sample event</strong> to see the whole loop in one click, or upload your own workbook.
        </p>
      )}
    </div>
  );
}

export type { GuestLite };
