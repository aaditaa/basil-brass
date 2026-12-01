import type { ReactNode } from "react";

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <span className="eyebrow">
      <span className="eyebrow-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function SectionHead({ step, label, title, id }: { step: string; label: string; title: ReactNode; id?: string }) {
  return (
    <div className="min-w-0">
      <Eyebrow>
        <span className="text-accent">{step}</span>
        <span className="text-subtle">/</span>
        {label}
      </Eyebrow>
      <h2 id={id} className="h-section mt-1.5">
        {title}
      </h2>
    </div>
  );
}

const STATUS: Record<string, string> = {
  ATTENDING: "chip-ok",
  DECLINED: "chip-muted",
  WAITLISTED: "chip-warn",
  NO_REPLY: "chip-err",
};

export function StatusChip({ status, suffix = "" }: { status: string; suffix?: string }) {
  return (
    <span className={STATUS[status] ?? "chip-muted"}>
      {status.replace("_", " ")}
      {suffix}
    </span>
  );
}

const TYPE: Record<string, string> = {
  INVITE: "chip-info",
  REMINDER: "chip-violet",
  CLARIFICATION: "chip-warn",
  ACKNOWLEDGEMENT: "chip-ok",
  CONFIRMATION: "chip-ok",
  WAITLIST: "chip-warn",
  ESCALATION: "chip-err",
  HEADCOUNT: "chip-ok",
  ERROR: "chip-err",
};

export function TypeChip({ type, n }: { type: string; n?: number }) {
  const label = type === "ACKNOWLEDGEMENT" ? "REVERT" : type;
  return (
    <span className={`${TYPE[type] ?? "chip-muted"} w-28 justify-center`}>
      {label}
      {n ? ` ${n}` : ""}
    </span>
  );
}
