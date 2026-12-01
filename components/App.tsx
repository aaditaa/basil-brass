"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { finalizeSeating } from "@/lib/lifecycle";
import { generateReplies } from "@/lib/replygen";
import type { ErrorResult, Issue, OutboxEmail, RunResult } from "@/lib/types";
import LivePanel from "./LivePanel";
import { Eyebrow, SectionHead, StatusChip, TypeChip } from "./ui";

type Tab = "upload" | "json" | "sample";
interface SimReply {
  key: number;
  guest_id: string;
  text: string;
  at_minute: number;
}

const QUICK = ["yes, bringing my wife, she's vegetarian", "maybe", "please stop emailing me", "Sorry, can't make it", "haan aa raha hoon, 2 log", "Count me in, Jain food please", "yes +2"];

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

  const maxCap = run ? Math.max(run.event.venue_capacity, (view?.guests ?? []).reduce((s, g) => s + (g.requested_attendance ? g.party_size : 0), 0) + 5, 20) : 20;

  return (
    <div className="space-y-6">
      {/* ---------------- 01 workbook ---------------- */}
      <section id="workbook" className="panel panel-pad scroll-mt-24" aria-labelledby="in-h">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <SectionHead step="01" label="Event workbook" id="in-h" title="Load the guest list" />
          <div role="tablist" aria-label="Input method" className="seg">
            {(
              [
                ["sample", "Sample event"],
                ["upload", "Upload file"],
                ["json", "Paste JSON"],
              ] as [Tab, string][]
            ).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="seg-item">
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6">
          {tab === "sample" && (
            <div className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-center">
              <p className="max-w-2xl text-sm leading-relaxed text-muted">
                12 guests, 3 VIPs and 12 replies: plus-ones, a clarification, an opt-out, Hinglish, a silent VIP and a late reply. The full 45-minute window runs in one request, in about two seconds.
              </p>
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" onClick={runSample} disabled={loading}>
                  {loading ? "Running…" : "Load sample event"}
                  <Arrow />
                </button>
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- file download from an API route */}
                <a className="btn-ghost" href="/api/sample">
                  Download sample .xlsx
                </a>
              </div>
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
              className={`flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-6 py-10 text-center transition-colors ${drag ? "border-accent bg-accent-soft" : "border-line-strong"}`}
            >
              <Eyebrow>.xlsx · .csv · up to 5 MB</Eyebrow>
              <p className="text-lg font-light">Drop the event workbook here</p>
              <p className="max-w-xl text-xs text-muted">
                Sheets: <span className="font-mono">Guests</span> (guest_id, name, email, vip) and <span className="font-mono">Event</span> (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes)
              </p>
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,text/csv" className="sr-only" id="file" onChange={(e) => e.target.files?.[0] && uploadFile(e.target.files[0])} />
              <label htmlFor="file" className="btn-primary cursor-pointer" tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileRef.current?.click()}>
                {loading ? "Processing…" : "Choose file"}
              </label>
              {replies.length > 0 && <p className="text-xs text-subtle">The {replies.length} simulated replies below will be sent with the file.</p>}
            </div>
          )}
          {tab === "json" && (
            <div className="space-y-3">
              <label htmlFor="json" className="eyebrow">
                POST body · {"{ event, guests, replies }"} or {"{ file_base64 }"}
              </label>
              <textarea id="json" value={jsonText} onChange={(e) => setJsonText(e.target.value)} rows={10} className="input font-mono text-xs" placeholder='{"event": {...}, "guests": [...], "replies": [...]}' />
              <div className="flex gap-2">
                <button className="btn-primary" onClick={runJson} disabled={loading || !jsonText.trim()}>
                  Run
                </button>
                <button className="btn-ghost" onClick={async () => setJsonText(JSON.stringify(await (await fetch("/api/example")).json(), null, 2))}>
                  Insert example
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line pt-4 text-sm">
          <label className="flex cursor-pointer items-center gap-2 text-muted">
            <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--accent)]" checked={deterministic} onChange={(e) => setDeterministic(e.target.checked)} /> Deterministic: rules only, skip Gemini
          </label>
          <label className="flex items-center gap-2 text-muted">
            Seating
            <select value={policy} onChange={(e) => setPolicy(e.target.value as "strict" | "fill")} className="input w-auto py-1">
              <option value="strict">strict priority</option>
              <option value="fill">fill gaps</option>
            </select>
          </label>
          {loading && (
            <span role="status" className="ml-auto inline-flex items-center gap-2 font-mono text-xs text-accent">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" /> simulating the RSVP window…
            </span>
          )}
        </div>
        <p className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-info/25 bg-info/[0.07] px-3 py-2 text-xs text-muted">
          <span className="chip-info">preview</span>
          This section is a demo: loading or uploading here only simulates the run, so nothing is emailed. To email the real addresses in your sheet, upload it in
          <a href="#live" className="link">
            Live run ↓
          </a>
        </p>
        {netError && (
          <p role="alert" className="mt-4 rounded-md border border-err/30 bg-err/10 px-3 py-2 text-sm text-err">
            {netError}
          </p>
        )}
      </section>

      {/* ---------------- validation ---------------- */}
      {issues.length > 0 && (
        <section className={`panel panel-pad ${failure ? "border-err/40" : ""}`} aria-labelledby="val-h">
          <div className="flex flex-wrap items-center gap-3">
            <SectionHead step={failure ? "!!" : "··"} label={failure ? "Workbook rejected" : "Validation notes"} id="val-h" title={failure ? failure.message : `${issues.length} note${issues.length > 1 ? "s" : ""} on this run`} />
            {failure && <span className="chip-err">{failure.error_code}</span>}
          </div>
          {failure && <p className="mt-2 text-sm text-muted">No guest was emailed. The host gets the error email below.</p>}
          <div className="mt-4 overflow-x-auto">
            <table className="table-x">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Sheet</th>
                  <th>Row</th>
                  <th>Column</th>
                  <th>Problem</th>
                </tr>
              </thead>
              <tbody>
                {issues.map((i, n) => (
                  <tr key={n}>
                    <td>
                      <span className={i.code.startsWith("E_") ? "chip-err" : "chip-warn"}>{i.code}</span>
                    </td>
                    <td className="text-muted">{i.sheet ?? "–"}</td>
                    <td className="font-mono text-xs text-muted">{i.row ?? "–"}</td>
                    <td className="font-mono text-xs text-muted">{i.column ?? "–"}</td>
                    <td>{i.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {failure?.host_email && <pre className="code mt-4">{`To: ${failure.host_email.to ?? "(host email unknown)"}\nSubject: ${failure.host_email.subject}\n\n${failure.host_email.body}`}</pre>}
        </section>
      )}

      {/* ---------------- 02 reply simulator ---------------- */}
      {run && (
        <section className="panel panel-pad" aria-labelledby="sim-h">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <SectionHead step="02" label="Reply simulator" id="sim-h" title="What guests wrote back" />
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-2 text-muted">
                <span className="eyebrow">Seed</span>
                <input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 0)} className="input w-20 py-1" />
              </label>
              <button className="btn-ghost py-1.5" onClick={generate}>
                Generate
              </button>
              <button className="btn-ghost py-1.5" onClick={() => setReplies((r) => [...r, { key: keyRef.current++, guest_id: run.guests[0]?.guest_id ?? "", text: "", at_minute: 5 }])}>
                + Reply
              </button>
              <button className="btn-quiet py-1.5" onClick={() => setReplies([])}>
                Clear
              </button>
              <button className="btn-primary py-1.5" onClick={replay} disabled={loading}>
                {loading ? "Replaying…" : "Replay window"}
              </button>
            </div>
          </div>
          <p className="mt-3 text-sm text-muted">
            Window {run.event.rsvp_window_minutes} min · reminders at m{run.event.reminder_gap_minutes} and m{run.event.reminder_gap_minutes * 2}. Leave a guest out to keep them silent.
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Example phrases">
            {QUICK.map((q) => (
              <span key={q} className="chip-muted normal-case tracking-normal">
                {q}
              </span>
            ))}
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="table-x">
              <thead>
                <tr>
                  <th className="w-64">Guest</th>
                  <th>Reply</th>
                  <th className="w-24">Minute</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {replies.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <select aria-label="Guest" value={r.guest_id} onChange={(e) => setReplies((l) => l.map((x) => (x.key === r.key ? { ...x, guest_id: e.target.value } : x)))} className="input py-1">
                        {run.guests.map((g) => (
                          <option key={g.guest_id} value={g.guest_id}>
                            {g.guest_id} {g.name}
                            {g.vip ? " ★" : ""}
                          </option>
                        ))}
                        {!run.guests.some((g) => g.guest_id === r.guest_id) && <option value={r.guest_id}>{r.guest_id} (unknown)</option>}
                      </select>
                    </td>
                    <td>
                      <input aria-label="Reply text" list="quick" value={r.text} onChange={(e) => setReplies((l) => l.map((x) => (x.key === r.key ? { ...x, text: e.target.value } : x)))} className="input py-1" />
                    </td>
                    <td>
                      <input aria-label="Minute" type="number" min={0} value={r.at_minute} onChange={(e) => setReplies((l) => l.map((x) => (x.key === r.key ? { ...x, at_minute: Number(e.target.value) } : x)))} className="input py-1 font-mono" />
                    </td>
                    <td>
                      <button aria-label="Remove reply" className="btn-quiet h-8 w-8 p-0 hover:text-err" onClick={() => setReplies((l) => l.filter((x) => x.key !== r.key))}>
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
          {/* ---------------- 03 headcount ---------------- */}
          <section aria-label="Headcount summary" className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <SectionHead step="03" label="Result" title={<>Final headcount <span className="grad">{view.headcount.total}</span></>} />
              <span className="font-mono text-[11px] text-subtle">
                {run.meta.ai_used ? `${run.meta.provider} · ${run.meta.model}` : `rules only${run.meta.fallback_reason ? ` · ${run.meta.fallback_reason}` : ""}`} · rules {run.meta.rules_hits} / model {run.meta.model_hits} · {run.meta.duration_ms} ms
              </span>
            </div>
            <div className="tiles grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
              {(
                [
                  ["Seats used", view.headcount.total, "text-accent"],
                  ["Attending", view.headcount.attending, ""],
                  ["Declined", view.headcount.declined, ""],
                  ["Waitlisted", view.headcount.waitlisted, "text-warn"],
                  ["No reply", view.headcount.no_reply, "text-err"],
                  ["Seats free", view.headcount.seats_free, ""],
                ] as [string, number, string][]
              ).map(([l, n, c]) => (
                <div key={l} className="tile">
                  <div className="eyebrow">{l}</div>
                  <div className={`mt-2 text-4xl font-light tabular-nums tracking-tight ${c}`}>{n}</div>
                </div>
              ))}
            </div>
            <div className="panel flex flex-wrap items-center gap-4 px-5 py-4">
              <label htmlFor="cap" className="eyebrow shrink-0">
                Venue capacity
              </label>
              <input id="cap" type="range" min={1} max={maxCap} value={capacity ?? run.event.venue_capacity} onChange={(e) => setCapacity(Number(e.target.value))} className="min-w-40 flex-1 accent-[var(--accent)]" />
              <span className="font-mono text-sm tabular-nums">{capacity}</span>
              {view.preview && <span className="chip-warn">preview · re-seated in browser</span>}
            </div>
          </section>

          {view.escalations.length > 0 && (
            <section className="panel panel-pad border-err/40 bg-err/[0.06]" aria-labelledby="esc-h">
              <SectionHead step="!!" label={`Escalations · ${view.escalations.length}`} id="esc-h" title="VIPs who never replied" />
              <ul className="mt-4 grid gap-3 md:grid-cols-2">
                {view.escalations.map((e) => (
                  <li key={e.guest_id} className="rounded-md border border-err/25 bg-bg/60 p-4">
                    <div className="font-mono text-xs font-medium text-err">{e.subject}</div>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-muted">{e.body}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
            {/* ---------------- 04 host email ---------------- */}
            <section className="panel panel-pad" aria-labelledby="host-h">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <SectionHead step="04" label="Host email · review gate" id="host-h" title="Headcount to the host" />
                <div className="flex gap-2">
                  <button
                    className="btn-ghost py-1.5"
                    onClick={async () => {
                      await navigator.clipboard.writeText(view.host_email.body);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? "Copied" : "Copy"}
                  </button>
                  <button className="btn-primary py-1.5" onClick={approve} disabled={approved}>
                    {approved ? "Approved · sent" : "Approve & send"}
                  </button>
                </div>
              </div>
              <p className="mt-3 text-xs text-subtle">Nothing in the outbox is marked sent until you approve. The caterer is never emailed: forward this to them yourself.</p>
              <pre className="code mt-4">{`To: ${view.host_email.to}\nSubject: ${view.host_email.subject}\n\n${view.host_email.body}`}</pre>
              <div className="mt-4 flex flex-wrap gap-2">
                {(["eml", "xlsx", "csv", "json"] as const).map((f) => (
                  <button key={f} className="btn-ghost py-1.5 font-mono text-xs" onClick={() => exportRun(f)}>
                    .{f}
                  </button>
                ))}
                <button className="btn-quiet py-1.5 text-xs" onClick={() => window.print()}>
                  Print run sheet
                </button>
              </div>
            </section>

            {/* ---------------- timeline ---------------- */}
            <section className="panel panel-pad" aria-labelledby="tl-h">
              <SectionHead step="05" label="Timeline" id="tl-h" title="Minute by minute" />
              <ol className="relative mt-5 max-h-[30rem] space-y-2.5 overflow-y-auto border-l border-line pl-5 text-sm">
                {run.timeline.map((t, i) => (
                  <li key={i} className="relative">
                    <span
                      className={`absolute -left-[1.6rem] top-1.5 h-2 w-2 rotate-45 border ${t.event.startsWith("REMINDER") ? "border-info bg-info/30" : t.event.startsWith("CLARIF") ? "border-violet bg-violet/30" : t.event.startsWith("ESCAL") ? "border-err bg-err/40" : t.event.includes("CLOSED") || t.event.includes("HOST") ? "border-accent bg-accent" : "border-line-strong bg-elev"}`}
                    />
                    <span className="font-mono text-[11px] tabular-nums text-subtle">m{String(t.at_minute).padStart(2, "0")}</span> <span className="font-medium">{t.event.replace(/_/g, " ").toLowerCase()}</span>
                    {t.count !== undefined && <span className="text-muted"> · {t.count}</span>}
                    {t.guest_id && <span className="font-mono text-xs text-muted"> · {t.guest_id}</span>}
                    {t.detail && <span className="text-subtle"> · {t.detail}</span>}
                  </li>
                ))}
              </ol>
            </section>
          </div>

          {/* ---------------- outbox ---------------- */}
          <section className="panel panel-pad" aria-labelledby="ob-h">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <SectionHead step="06" label={`Outbox · ${outbox.length}`} id="ob-h" title="Every email the agent drafted" />
              <span className={approved ? "chip-ok" : "chip-muted"}>{approved ? "sent (simulated)" : "drafts · click to edit"}</span>
            </div>
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {outbox.map((m) => (
                <li key={m.id}>
                  <button className="flex w-full flex-wrap items-center gap-3 py-2.5 text-left text-sm hover:bg-elev2/60 focus:outline-none focus-visible:bg-elev2" onClick={() => setOpenMail(openMail === m.id ? null : m.id)} aria-expanded={openMail === m.id}>
                    <span className="w-10 font-mono text-[11px] tabular-nums text-subtle">m{m.at_minute}</span>
                    <TypeChip type={m.type} n={m.reminder_number} />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{m.subject}</span>
                    <span className="hidden text-xs text-subtle md:inline">→ {m.to}</span>
                    <span className={m.status === "SIMULATED_SENT" ? "chip-ok" : "chip-muted"}>{m.status === "SIMULATED_SENT" ? "sent" : "draft"}</span>
                  </button>
                  {openMail === m.id && (
                    <textarea
                      aria-label={`Body of ${m.subject}`}
                      value={m.body}
                      readOnly={approved || m.type === "HEADCOUNT" || m.type === "ESCALATION"}
                      onChange={(e) => setOutbox((o) => o.map((x) => (x.id === m.id ? { ...x, body: e.target.value } : x)))}
                      rows={8}
                      className="input mb-3 font-mono text-xs"
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>

          {/* ---------------- run sheet ---------------- */}
          <section className="panel panel-pad" aria-labelledby="rs-h" id="run-sheet">
            <SectionHead step="07" label="Run sheet" id="rs-h" title={`${run.event.event_name} · ${run.event.event_id}`} />
            <div className="mt-4 overflow-x-auto">
              <table className="table-x">
                <thead>
                  <tr>
                    <th>Guest</th>
                    <th>Status</th>
                    <th>Seats</th>
                    <th>Dietary</th>
                    <th>Reminders</th>
                    <th>By</th>
                    <th>Last reply</th>
                  </tr>
                </thead>
                <tbody>
                  {view.guests.map((g) => (
                    <tr key={g.guest_id}>
                      <td>
                        <span className="font-mono text-xs text-subtle">{g.guest_id}</span> {g.name} {g.vip && <span title="VIP" className="text-warn">★</span>}
                        {g.opted_out && <span className="ml-1 text-xs text-subtle">(opted out)</span>}
                      </td>
                      <td>
                        <StatusChip status={g.status} suffix={g.waitlist_position ? ` #${g.waitlist_position}` : ""} />
                      </td>
                      <td className="font-mono tabular-nums">{g.counted}</td>
                      <td>
                        <div className="flex flex-wrap gap-1">{g.dietary.length ? g.dietary.map((d) => <span key={d} className="chip-info">{d.replace(/_/g, " ")}</span>) : <span className="text-subtle">–</span>}</div>
                      </td>
                      <td className="font-mono text-xs tabular-nums text-muted">
                        {g.reminders_sent}
                        {g.clarification_sent ? " +clarify" : ""}
                      </td>
                      <td>{g.classified_by ? <span className={g.classified_by === "model" ? "chip-violet" : "chip-muted"}>{g.classified_by}</span> : <span className="text-subtle">–</span>}</td>
                      <td className="max-w-xs truncate text-xs text-muted" title={g.last_reply ?? ""}>
                        {g.last_reply ?? "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
              <span className="eyebrow">Dietary</span>
              {view.dietary.length ? (
                view.dietary.map((d) => (
                  <span key={d.code} className="chip-info">
                    {d.code.replace(/_/g, " ")} · {d.count}
                  </span>
                ))
              ) : (
                <span className="text-subtle">none recorded</span>
              )}
            </div>
          </section>
        </>
      )}

      <LivePanel base={base} deterministic={deterministic} policy={policy} />

      {!run && !failure && !loading && (
        <p className="text-center text-sm text-subtle">
          Start with <span className="text-fg">Load sample event</span> to see the whole loop in one click, or upload your own workbook.
        </p>
      )}
    </div>
  );
}

function Arrow() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}
