import type { Metadata } from "next";
import { COMPONENT_MAP, FLOWS, STAGES } from "@/lib/componentMap";
import { Eyebrow } from "@/components/ui";

export const metadata: Metadata = { title: "Architecture · Basil & Brass" };

export default function Architecture() {
  return (
    <div className="space-y-8">
      <section className="grid gap-6 lg:grid-cols-[1.3fr_1fr] lg:items-end">
        <div>
          <Eyebrow>Component map · generated from lib/componentMap.ts</Eyebrow>
          <h1 className="h-display mt-4">
            Trigger to <span className="grad">output</span>
          </h1>
        </div>
        <p className="max-w-md text-sm leading-relaxed text-muted lg:justify-self-end">
          Six stages, one row per actor, drawn from the same object the code is organised by. Processing is deterministic code. AI is Gemini, which classifies replies and writes guest
          copy, and never decides seating, status, timing or the headcount.
        </p>
      </section>

      <div className="flex flex-wrap gap-2">
        <span className="chip-info">◆ context source</span>
        <span className="chip-violet">AI stage</span>
        <span className="chip-err">human review gate</span>
        <span className="chip-muted">→ flow, trigger to output</span>
      </div>

      <div className="overflow-x-auto print:overflow-visible">
        <div className="min-w-[1040px]">
          <div className="tiles grid-cols-[11rem_repeat(6,minmax(0,1fr))]">
            <div className="tile py-3">
              <span className="eyebrow">Actor</span>
            </div>
            {STAGES.map((s, i) => (
              <div key={s} className={`tile flex items-center justify-between py-3 ${s === "AI" ? "bg-violet/[0.07]" : ""}`}>
                <span className="eyebrow">
                  <span className="text-accent">{String(i + 1).padStart(2, "0")}</span> {s}
                </span>
                {i < STAGES.length - 1 && <span className="text-subtle">→</span>}
              </div>
            ))}
            {COMPONENT_MAP.map((a) => (
              <Row key={a.actor} a={a} />
            ))}
          </div>
        </div>
      </div>

      <section className="panel panel-pad">
        <Eyebrow>Flows</Eyebrow>
        <ol className="mt-4 flex flex-wrap gap-2 text-sm">
          {FLOWS.map(([from, to, label], i) => (
            <li key={i} className="flex items-center gap-2 rounded-md border border-line px-3 py-1.5">
              <span>{from}</span>
              <span aria-hidden className="text-accent">
                →
              </span>
              <span className={to === "Reviewer" ? "text-err" : to === "Gemini" ? "text-violet" : ""}>{to}</span>
              <span className="font-mono text-[10.5px] text-subtle">{label}</span>
            </li>
          ))}
        </ol>
      </section>
      <p className="text-xs text-subtle">The caterer is deliberately absent: the system emails guests and the host only. The host forwards the final headcount.</p>
    </div>
  );
}

function Row({ a }: { a: (typeof COMPONENT_MAP)[number] }) {
  return (
    <>
      <div className={`tile ${a.reviewGate ? "bg-err/[0.07]" : ""}`}>
        <div className="text-sm font-medium">{a.actor}</div>
        <div className="mt-1 font-mono text-[10px] leading-snug text-subtle">{a.module}</div>
        {a.reviewGate && <span className="chip-err mt-2">review gate</span>}
      </div>
      {STAGES.map((s) => {
        const v = a.cells[s];
        const tone = s === "AI" && v ? "bg-violet/[0.08] text-fg" : s === "Context" && v ? "bg-info/[0.06]" : "";
        return (
          <div key={s} className={`tile text-xs leading-relaxed ${tone} ${v ? "text-fg/90" : "text-subtle"}`}>
            {v ? (
              <>
                {s === "Context" && <span className="mr-1 text-info">◆</span>}
                {v}
                {s === "Context" && a.context && <div className="mt-1.5 font-mono text-[10px] text-info">source: {a.context.join(", ")}</div>}
              </>
            ) : (
              "·"
            )}
          </div>
        );
      })}
    </>
  );
}
