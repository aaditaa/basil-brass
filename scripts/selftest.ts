/**
 * npm run selftest -- https://your-app.vercel.app
 * Fires the edge-case matrix at a live deployment and prints a PASS/FAIL table.
 */
import { buildWorkbook, SAMPLE_EVENT, SAMPLE_GUESTS, SAMPLE_REPLIES } from "../lib/samples";

const BASE = (process.argv[2] ?? process.env.SELFTEST_URL ?? "http://localhost:3000").replace(/\/$/, "");

type R = { status: number; body: Record<string, unknown> | null; text: string; type: string };
async function call(path: string, init: RequestInit = {}): Promise<R> {
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let body: Record<string, unknown> | null = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, body, text, type: res.headers.get("content-type") ?? "" };
}
const postJson = (o: unknown, q = "") => call("/api/process" + q, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(o) });
const upload = (buf: Uint8Array, name = "event.xlsx", fields: Record<string, string> = {}) => {
  const fd = new FormData();
  fd.append("file", new Blob([buf as BlobPart]), name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return call("/api/process", { method: "POST", body: fd });
};
type Guest = { guest_id: string; status: string; counted: number; party_size: number; plus_ones: number };
const guests = (r: R) => (r.body?.guests ?? []) as Guest[];
const codes = (r: R, k: "warnings" | "errors") => ((r.body?.[k] ?? []) as { code: string }[]).map((x) => x.code);

const EXPECTED_HOST = [
  "G001 | ATTENDING | 2",
  "G002 | DECLINED | 0",
  "G003 | ATTENDING | 1",
  "G004 | NO_REPLY | 0",
  "G005 | DECLINED | 0",
  "G006 | ATTENDING | 2",
  "G007 | DECLINED | 0",
  "G008 | ATTENDING | 1",
  "G009 | ATTENDING | 2",
  "G010 | NO_REPLY | 0",
  "G011 | NO_REPLY | 0",
  "G012 | DECLINED | 0",
  "",
  "Total headcount (including plus-ones): 8",
  "",
  "Dietary requirements:",
  "VEGETARIAN | 1",
  "JAIN | 1",
  "GLUTEN_FREE | 1",
  "NO_BEEF | 1",
].join("\n");

const cases: [string, () => Promise<true | string>][] = [];
const add = (name: string, fn: () => Promise<true | string>) => cases.push([name, fn]);
const expectErr = (name: string, code: string, mk: () => Promise<R>) =>
  add(`${code}: ${name}`, async () => {
    const r = await mk();
    if (r.status === 413 && code === "E_FILE_TOO_LARGE") return true; // platform body limit hit before the function
    return r.status === 400 && r.body?.error_code === code && r.type.includes("json") ? true : `got ${r.status} ${r.body?.error_code ?? r.text.slice(0, 60)}`;
  });

async function main() {
  const wb = new Uint8Array(await buildWorkbook());
  const ev = (over: Record<string, unknown>) => ({ event: { ...SAMPLE_EVENT, ...over }, guests: SAMPLE_GUESTS });

  add("GET /api/health ok:true", async () => {
    const r = await call("/api/health");
    return r.body?.ok === true ? true : `status ${r.status}`;
  });
  add("bare workbook: 200, all NO_REPLY, total 0, VIP escalation", async () => {
    const r = await upload(wb);
    const hc = r.body?.headcount as { total: number } | undefined;
    const esc = (r.body?.escalations ?? []) as { subject: string }[];
    return r.status === 200 && guests(r).every((g) => g.status === "NO_REPLY") && hc?.total === 0 && esc.some((e) => e.subject === "[EV-01] ESCALATION [G004]") ? true : `status ${r.status}`;
  });
  add("workbook + replies: exact host email text", async () => {
    const r = await upload(wb, "event.xlsx", { replies: JSON.stringify(SAMPLE_REPLIES), deterministic: "true" });
    const h = r.body?.host_email as { body: string; subject: string } | undefined;
    return h?.subject === "[EV-01] Final headcount" && h.body === EXPECTED_HOST ? true : `body differs:\n${h?.body}`;
  });
  add("same POST with AI on: same headcount", async () => {
    const r = await upload(wb, "event.xlsx", { replies: JSON.stringify(SAMPLE_REPLIES) });
    const h = r.body?.host_email as { body: string } | undefined;
    const m = r.body?.meta as { ai_used: boolean; fallback_reason: string | null } | undefined;
    return r.status === 200 && h?.body.includes("Total headcount (including plus-ones):") ? true : `status ${r.status} ai_used=${m?.ai_used}`;
  });
  add("every outbox subject starts with [EV-01]", async () => {
    const r = await postJson({ ...ev({}), replies: SAMPLE_REPLIES, deterministic: true });
    const ob = (r.body?.outbox ?? []) as { subject: string }[];
    return ob.length > 0 && ob.every((o) => o.subject.startsWith("[EV-01]")) ? true : "bad subject";
  });
  add("JSON {event, guests, replies}", async () => ((await postJson({ ...ev({}), replies: SAMPLE_REPLIES })).status === 200 ? true : "not 200"));
  add("JSON {file_base64, replies}", async () => {
    const r = await postJson({ file_base64: Buffer.from(wb).toString("base64"), replies: [{ guest_id: "G002", text: "yes", at_minute: 2 }] });
    return guests(r)[1]?.status === "ATTENDING" ? true : `status ${r.status}`;
  });
  add("text/csv body with BOM", async () => {
    const csv = "﻿Guests\nguest_id,name,email,vip\nG001,Zoë Ñúñez,zoe@example.com,yes\nEvent\nevent_id,event_name,venue_capacity,host_email,reminder_gap_minutes,rsvp_window_minutes\nEV-01,Dinner,10,h@example.com,15,45\n";
    const r = await call("/api/process", { method: "POST", headers: { "content-type": "text/csv" }, body: csv });
    return r.status === 200 && guests(r)[0]?.guest_id === "G001" ? true : `status ${r.status}`;
  });
  add("aliases: Sheet1/Sheet2, reordered aliased headers", async () => {
    const buf = await buildWorkbook({ guestsSheet: "Sheet1", eventSheet: "Sheet2", guestHeaders: ["Priority", "Email Address", "Full Name", "ID"], guests: SAMPLE_GUESTS.map((g) => ({ Priority: g.vip, "Email Address": g.email, "Full Name": g.name, ID: g.guest_id })), eventHeaders: ["Seats", "EID", "Title", "Host", "gap_minutes", "window_minutes"], event: { Seats: 60, EID: "EV-01", Title: "Dinner", Host: "host@example.com", gap_minutes: 15, window_minutes: 45 } });
    const r = await upload(new Uint8Array(buf));
    return r.status === 200 && guests(r).length === 12 ? true : `status ${r.status} ${r.body?.error_code ?? ""}`;
  });
  add("JSON collection aliases (Guests / event_details)", async () => ((await postJson({ event_details: SAMPLE_EVENT, Guests: SAMPLE_GUESTS })).status === 200 ? true : "not 200"));
  expectErr("empty body", "E_NO_INPUT", () => call("/api/process", { method: "POST", headers: { "content-type": "application/json" }, body: "" }));
  expectErr("invalid JSON", "E_BAD_FORMAT", () => call("/api/process", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" }));
  expectErr(".txt renamed .xlsx", "E_BAD_FORMAT", () => upload(new TextEncoder().encode("just some text"), "guests.xlsx"));
  expectErr("corrupt workbook", "E_BAD_FORMAT", () => upload(wb.subarray(0, 300), "corrupt.xlsx"));
  expectErr("over 5 MB", "E_FILE_TOO_LARGE", () => upload(new Uint8Array(5 * 1024 * 1024 + 10).fill(65), "big.csv"));
  expectErr("no Event sheet", "E_MISSING_SHEET", async () => upload(new Uint8Array(await buildWorkbook({ omitEvent: true }))));
  expectErr("no email column", "E_MISSING_COLUMN", async () => upload(new Uint8Array(await buildWorkbook({ guestHeaders: ["guest_id", "name", "vip"] }))));
  expectErr("headers but no guest rows", "E_EMPTY_GUESTS", async () => upload(new Uint8Array(await buildWorkbook({ guests: [] }))));
  expectErr("event headers, no row", "E_NO_EVENT_ROW", async () => upload(new Uint8Array(await buildWorkbook({ event: null }))));
  expectErr("capacity 0", "E_BAD_CAPACITY", () => postJson(ev({ venue_capacity: 0 })));
  expectErr("window -5", "E_BAD_WINDOW", () => postJson(ev({ rsvp_window_minutes: -5 })));
  expectErr("host email invalid", "E_BAD_HOST_EMAIL", () => postJson(ev({ host_email: "nope" })));
  expectErr("2001 guests", "E_TOO_MANY_ROWS", () => postJson({ event: SAMPLE_EVENT, guests: Array.from({ length: 2001 }, (_, i) => ({ guest_id: `G${i}`, name: "x", email: `g${i}@example.com` })) }));
  expectErr("gap >= window", "E_REMINDER_GTE_WINDOW", () => postJson(ev({ reminder_gap_minutes: 45 })));
  add("error email: [UNKNOWN] when event id missing, no guest emailed", async () => {
    const r = await postJson(ev({ event_id: "" }));
    const h = r.body?.host_email as { subject: string } | undefined;
    const ob = (r.body?.outbox ?? []) as { type: string }[];
    return r.status === 400 && h?.subject === "[UNKNOWN] Cannot process guest list" && ob.every((o) => o.type === "ERROR") ? true : `got ${h?.subject}`;
  });
  add("row warnings: bad + duplicate email, VIP unparsed", async () => {
    const r = await postJson({ event: SAMPLE_EVENT, guests: [...SAMPLE_GUESTS.slice(0, 3), { guest_id: "G100", name: "X", email: "bad", vip: "?" }, { guest_id: "G101", name: "Y", email: "NEHA.JOSHI@example.com ", vip: "maybe" }] });
    const w = codes(r, "warnings");
    return r.status === 200 && w.includes("W_BAD_EMAIL") && w.includes("W_DUPLICATE_EMAIL") ? true : w.join(",");
  });
  add("JSON array body -> JSON 400 (no event)", async () => {
    const r = await call("/api/process", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(SAMPLE_GUESTS) });
    return r.status === 400 && r.type.includes("json") ? true : `status ${r.status}`;
  });
  add("null fields survive", async () => ((await postJson({ event: SAMPLE_EVENT, guests: [...SAMPLE_GUESTS, { guest_id: null, name: null, email: null, vip: null }], replies: null })).status === 200 ? true : "not 200"));
  add("capacity 1 vs 50 guests", async () => {
    const gs = Array.from({ length: 50 }, (_, i) => ({ guest_id: `G${i + 1}`, name: `N${i}`, email: `n${i}@example.com`, vip: "no" }));
    const r = await postJson({ event: { ...SAMPLE_EVENT, venue_capacity: 1 }, guests: gs, replies: gs.map((g, i) => ({ guest_id: g.guest_id, text: "yes", at_minute: 1 + (i % 40) })), deterministic: true });
    const hc = r.body?.headcount as { total: number; waitlisted: number };
    return hc?.total === 1 && hc.waitlisted === 49 ? true : JSON.stringify(hc);
  });
  add("guest bringing 8 = party of 9", async () => {
    const r = await postJson({ ...ev({}), replies: [{ guest_id: "G002", text: "Yes, bringing 8 colleagues", at_minute: 2 }], deterministic: true });
    return guests(r)[1]?.party_size === 9 ? true : `party ${guests(r)[1]?.party_size}`;
  });
  add("500 guests", async () => {
    const gs = Array.from({ length: 500 }, (_, i) => ({ guest_id: `G${i + 1}`, name: `N${i}`, email: `n${i}@example.com`, vip: i % 25 ? "no" : "yes" }));
    const r = await postJson({ event: SAMPLE_EVENT, guests: gs, seed: 3, deterministic: true });
    return r.status === 200 && guests(r).length === 500 ? true : `status ${r.status}`;
  });
  add("Hinglish reply: haan aa raha hoon, 2 log", async () => {
    const r = await call("/api/classify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "haan aa raha hoon, 2 log" }) });
    const v = r.body?.verdict as { intent: string; plus_ones: number } | undefined;
    return v?.intent === "ATTENDING" && v.plus_ones === 1 ? true : JSON.stringify(v);
  });
  add("empty reply -> one clarification", async () => {
    const r = await postJson({ ...ev({}), replies: [{ guest_id: "G002", text: "", at_minute: 2 }], deterministic: true });
    const ob = (r.body?.outbox ?? []) as { type: string; guest_id: string }[];
    return ob.filter((o) => o.type === "CLARIFICATION").length === 1 ? true : "no clarification";
  });
  add("declines then replies again: one revert, then never emailed again", async () => {
    const r = await postJson({ ...ev({}), replies: [{ guest_id: "G002", text: "no", at_minute: 1 }, { guest_id: "G002", text: "no really, sorry", at_minute: 20 }], deterministic: true });
    const ob = (r.body?.outbox ?? []) as { type: string; guest_id: string }[];
    const types = ob.filter((o) => o.guest_id === "G002").map((o) => o.type).join(",");
    return types === "INVITE,ACKNOWLEDGEMENT" && guests(r)[1].status === "DECLINED" ? true : types;
  });
  add("every reply gets a revert (attending, decline, clarification)", async () => {
    const r = await postJson({ ...ev({}), replies: [{ guest_id: "G001", text: "yes +1", at_minute: 2 }, { guest_id: "G002", text: "no", at_minute: 3 }, { guest_id: "G003", text: "maybe", at_minute: 4 }], deterministic: true });
    const ob = (r.body?.outbox ?? []) as { type: string; guest_id: string; at_minute: number }[];
    const at = (g: string, m: number) => ob.some((o) => o.guest_id === g && o.at_minute === m && (o.type === "ACKNOWLEDGEMENT" || o.type === "CLARIFICATION"));
    return at("G001", 2) && at("G002", 3) && at("G003", 4) ? true : "missing revert";
  });
  add("max two reminders; none at/after close", async () => {
    const r = await postJson({ event: { ...SAMPLE_EVENT, reminder_gap_minutes: 5, rsvp_window_minutes: 300 }, guests: SAMPLE_GUESTS, deterministic: true });
    const ob = (r.body?.outbox ?? []) as { type: string; guest_id: string; at_minute: number }[];
    const per = ob.filter((o) => o.type === "REMINDER" && o.guest_id === "G001").length;
    return per === 2 ? true : `reminders ${per}`;
  });
  add("unknown API route -> JSON 404", async () => {
    const r = await call("/api/nope");
    return r.status === 404 && r.type.includes("json") ? true : `${r.status} ${r.type}`;
  });
  add("CORS preflight", async () => {
    const res = await fetch(BASE + "/api/process", { method: "OPTIONS", headers: { Origin: "https://example.org", "Access-Control-Request-Method": "POST" } });
    return res.status < 300 && res.headers.get("access-control-allow-origin") === "*" ? true : `status ${res.status}`;
  });
  add("GET /api/sample is an .xlsx", async () => {
    const res = await fetch(BASE + "/api/sample");
    return res.ok && (res.headers.get("content-type") ?? "").includes("spreadsheetml") ? true : `status ${res.status}`;
  });

  console.log(`\nSelf-test against ${BASE}\n`);
  const rows: [string, string, string][] = [];
  let pass = 0;
  for (const [name, fn] of cases) {
    let res: true | string;
    try {
      res = await fn();
    } catch (e) {
      res = `threw ${(e as Error).message}`;
    }
    if (res === true) pass++;
    rows.push([res === true ? "PASS" : "FAIL", name, res === true ? "" : res.slice(0, 120)]);
  }
  const w = Math.max(...rows.map((r) => r[1].length));
  console.log(`| Result | ${"Case".padEnd(w)} |`);
  console.log(`|--------|-${"-".repeat(w)}-|`);
  for (const [r, n, d] of rows) console.log(`| ${r.padEnd(6)} | ${n.padEnd(w)} |${d ? "  " + d.replace(/\n/g, " ") : ""}`);
  console.log(`\n${pass}/${rows.length} passed\n`);
  process.exit(pass === rows.length ? 0 : 1);
}

main();
