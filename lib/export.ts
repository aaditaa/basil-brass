import ExcelJS from "exceljs";
import { toEml } from "./templates";

type AnyRun = Record<string, unknown> & {
  event?: { event_id?: string; event_name?: string };
  guests?: Record<string, unknown>[];
  outbox?: Record<string, unknown>[];
  timeline?: Record<string, unknown>[];
  dietary?: { code: string; count: number; raw?: string[] }[];
  headcount?: Record<string, unknown>;
  host_email?: { to?: string; subject?: string; body?: string };
};

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function exportFile(run: AnyRun, format: "xlsx" | "csv" | "json" | "eml"): Promise<{ body: Uint8Array | string; type: string; filename: string }> | { body: Uint8Array | string; type: string; filename: string } {
  const id = String(run.event?.event_id ?? "run").replace(/[^A-Za-z0-9_-]/g, "_");
  if (format === "json") return { body: JSON.stringify(run, null, 2), type: "application/json", filename: `${id}-run.json` };
  if (format === "eml") {
    const h = run.host_email ?? {};
    return { body: toEml(h.to ?? "host@example.com", h.subject ?? `[${id}] Final headcount`, h.body ?? ""), type: "message/rfc822", filename: `${id}-final-headcount.eml` };
  }
  const cols = ["guest_id", "name", "email", "vip", "status", "party_size", "plus_ones", "counted", "dietary", "replied_at_minute", "reminders_sent", "clarification_sent", "opted_out", "classified_by", "confidence", "waitlist_position", "last_reply", "note"];
  const guests = Array.isArray(run.guests) ? run.guests : [];
  if (format === "csv") {
    const lines = [cols.join(","), ...guests.map((g) => cols.map((c) => csvCell(g[c])).join(","))];
    return { body: "﻿" + lines.join("\r\n"), type: "text/csv; charset=utf-8", filename: `${id}-guests.csv` };
  }
  return (async () => {
    const wb = new ExcelJS.Workbook();
    const hs = wb.addWorksheet("Headcount");
    hs.addRow(["Subject", run.host_email?.subject ?? ""]);
    hs.addRow([]);
    for (const line of String(run.host_email?.body ?? "").split("\n")) hs.addRow([line]);
    hs.getColumn(1).width = 60;
    const gs = wb.addWorksheet("Guests");
    gs.addRow(cols);
    gs.getRow(1).font = { bold: true };
    for (const g of guests) gs.addRow(cols.map((c) => (Array.isArray(g[c]) ? (g[c] as unknown[]).join("; ") : (g[c] as ExcelJS.CellValue) ?? null)));
    const ds = wb.addWorksheet("Dietary");
    ds.addRow(["code", "count", "raw"]);
    for (const d of run.dietary ?? []) ds.addRow([d.code, d.count, (d.raw ?? []).join("; ")]);
    const os = wb.addWorksheet("Outbox");
    os.addRow(["at_minute", "type", "to", "subject", "body"]);
    for (const o of run.outbox ?? []) os.addRow([o.at_minute, o.type, o.to, o.subject, o.body] as ExcelJS.CellValue[]);
    const ts = wb.addWorksheet("Timeline");
    ts.addRow(["at_minute", "event", "count", "guest_id", "detail"]);
    for (const t of run.timeline ?? []) ts.addRow([t.at_minute, t.event, t.count, t.guest_id, t.detail] as ExcelJS.CellValue[]);
    const buf = await wb.xlsx.writeBuffer();
    return { body: new Uint8Array(buf as ArrayBuffer), type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", filename: `${id}-run.xlsx` };
  })();
}
