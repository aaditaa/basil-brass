import type { Metadata } from "next";
import { COMPONENT_MAP, FLOWS, STAGES } from "@/lib/componentMap";

export const metadata: Metadata = { title: "Architecture · Basil & Brass" };

const stageTone: Record<string, string> = {
  Trigger: "bg-sky-50 dark:bg-sky-950/30",
  Input: "bg-stone-50 dark:bg-stone-900",
  Context: "bg-teal-50 dark:bg-teal-950/30",
  Processing: "bg-emerald-50 dark:bg-emerald-950/30",
  AI: "bg-violet-50 dark:bg-violet-950/30",
  Output: "bg-amber-50 dark:bg-amber-950/30",
};

export default function Architecture() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Component Map</h1>
        <p className="mt-1 max-w-3xl text-sm text-stone-600 dark:text-stone-400">
          Six stages from trigger to output, one row per actor. Generated from <code className="font-mono">lib/componentMap.ts</code>, the same object the code is organised by.
          Processing (deterministic code) is kept separate from AI (Gemini): the model classifies replies and writes guest copy, and never decides seating, status, timing or the
          headcount.
        </p>
        <div className="mt-3 flex flex-wrap gap-3 text-xs">
          <span className="rounded border border-teal-400 px-2 py-0.5">◆ context source</span>
          <span className="rounded border-2 border-dashed border-violet-500 px-2 py-0.5">AI stage</span>
          <span className="rounded bg-rose-600 px-2 py-0.5 font-semibold text-white">HUMAN REVIEW GATE</span>
          <span className="rounded border px-2 py-0.5">→ flow from trigger to output</span>
        </div>
      </div>

      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[960px] border-separate border-spacing-1 text-left text-xs">
          <thead>
            <tr>
              <th className="w-36 p-2 text-sm">Actor</th>
              {STAGES.map((s, i) => (
                <th key={s} className={`p-2 text-sm ${stageTone[s]} ${s === "AI" ? "border-2 border-dashed border-violet-500" : ""} rounded`}>
                  {i + 1}. {s} {i < STAGES.length - 1 && <span className="float-right text-stone-400">→</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COMPONENT_MAP.map((a) => (
              <tr key={a.actor}>
                <th scope="row" className={`rounded p-2 align-top ${a.reviewGate ? "border-2 border-rose-600" : "border border-stone-200 dark:border-stone-800"}`}>
                  <div className="text-sm font-semibold">{a.actor}</div>
                  <div className="font-mono text-[10px] font-normal text-stone-500">{a.module}</div>
                  {a.reviewGate && <div className="mt-1 inline-block rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">HUMAN REVIEW GATE</div>}
                </th>
                {STAGES.map((s) => {
                  const v = a.cells[s];
                  return (
                    <td
                      key={s}
                      className={`rounded p-2 align-top ${stageTone[s]} ${s === "AI" && v ? "border-2 border-dashed border-violet-500" : ""} ${s === "Context" && v ? "border border-teal-400" : ""} ${!v ? "opacity-40" : ""}`}
                    >
                      {v ? (
                        <>
                          {s === "Context" && <span className="mr-1 text-teal-600">◆</span>}
                          {v}
                          {s === "Context" && a.context && <div className="mt-1 text-[10px] text-teal-700 dark:text-teal-300">source: {a.context.join(", ")}</div>}
                        </>
                      ) : (
                        "·"
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section>
        <h2 className="text-lg font-semibold">Flows</h2>
        <ol className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          {FLOWS.map(([from, to, label], i) => (
            <li key={i} className="flex items-center gap-2 rounded-full border border-stone-300 px-3 py-1 dark:border-stone-700">
              <strong>{from}</strong>
              <span aria-hidden>→</span>
              <strong className={to === "Reviewer" ? "text-rose-700 dark:text-rose-300" : to === "Gemini" ? "text-violet-700 dark:text-violet-300" : ""}>{to}</strong>
              <span className="text-xs text-stone-500">{label}</span>
            </li>
          ))}
        </ol>
      </section>
      <p className="text-xs text-stone-500 print:block">The caterer is deliberately absent: the system emails guests and the host only. The host forwards the final headcount.</p>
    </div>
  );
}
