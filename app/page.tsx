import App from "@/components/App";
import { Eyebrow } from "@/components/ui";

const STEPS: [string, string, string, string][] = [
  ["m0", "Invite", "Every guest, from the sheet", "M3 7l9 6 9-6M3 7v10h18V7"],
  ["m15", "Remind ×2", "Only the silent ones", "M12 6v6l4 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18"],
  ["any", "Read & revert", "Every reply answered in-thread", "M4 5h16v10H8l-4 4z"],
  ["once", "Clarify", "One question for a vague reply", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9.5 9.5a2.5 2.5 0 1 1 3.3 2.4c-.5.2-.8.6-.8 1.1v.5M12 16.5v.5"],
  ["m45", "Seat", "VIPs first, parties never split", "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3 20v-1a5 5 0 0 1 10 0v1M16 11a3 3 0 1 0 0-6M18 20v-1a5 5 0 0 0-3-4.6"],
  ["close", "Report", "One email with the final number", "M5 13l4 4L19 7"],
];

export default function Page() {
  return (
    <>
      <section className="mb-10 grid gap-8 lg:grid-cols-[1.4fr_1fr] lg:items-end print:hidden">
        <div>
          <Eyebrow>RSVP agent · Basil &amp; Brass, Pune</Eyebrow>
          <h1 className="h-display mt-4">
            Get the headcount right,
            <br />
            <span className="grad">every dinner.</span>
          </h1>
        </div>
        <p className="max-w-md text-[15px] leading-relaxed text-muted lg:justify-self-end">
          Upload the event workbook. The agent emails every guest, reads their plain-English replies, chases the silent ones, clarifies the vague ones, seats VIPs first against
          capacity, and sends the host one final headcount with dietary counts.
        </p>
      </section>

      <ol className="tiles mb-10 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 print:hidden" aria-label="How a run works">
        {STEPS.map(([t, title, sub, d]) => (
          <li key={title} className="tile group transition-colors hover:bg-elev2">
            <div className="flex items-center justify-between">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.4" className="text-accent" aria-hidden="true">
                <path d={d} />
              </svg>
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-subtle">{t}</span>
            </div>
            <div className="mt-6 text-sm font-medium">{title}</div>
            <div className="mt-0.5 text-xs text-muted">{sub}</div>
          </li>
        ))}
      </ol>

      <App />
    </>
  );
}
