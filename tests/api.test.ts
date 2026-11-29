import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as processPOST, GET as processGET } from "@/app/api/process/route";
import { POST as classifyPOST } from "@/app/api/classify/route";
import { POST as exportPOST } from "@/app/api/export/route";
import { GET as healthGET } from "@/app/api/health/route";
import { buildWorkbook, SAMPLE_EVENT, SAMPLE_GUESTS, SAMPLE_REPLIES } from "@/lib/samples";
import { headcountBody } from "@/lib/templates";
import { clearRunCache } from "@/lib/process";

let ip = 0;
const req = (body: BodyInit | null, type?: string, url = "http://localhost/api/process") =>
  new Request(url, { method: "POST", body, headers: { ...(type ? { "content-type": type } : {}), "x-forwarded-for": `10.0.0.${++ip % 250}` } });
const jsonReq = (o: unknown, url?: string) => req(JSON.stringify(o), "application/json", url);
async function post(r: Request) {
  const res = await processPOST(r);
  const text = await res.text();
  expect(res.headers.get("content-type")).toContain("application/json");
  return { status: res.status, body: JSON.parse(text) };
}
async function upload(buf: Uint8Array, name = "event.xlsx", fields: Record<string, string> = {}) {
  const fd = new FormData();
  fd.append("file", new Blob([buf as BlobPart]), name);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return post(new Request("http://localhost/api/process", { method: "POST", body: fd, headers: { "x-forwarded-for": `10.1.0.${++ip % 250}` } }));
}

const savedKey = process.env.GEMINI_API_KEY;
beforeEach(() => {
  delete process.env.GEMINI_API_KEY; // every test here runs with the key unset: the fallback path
  clearRunCache();
});
afterEach(() => {
  if (savedKey) process.env.GEMINI_API_KEY = savedKey;
});

describe("POST /api/process", () => {
  it("bare sample workbook, no replies: 200, all NO_REPLY, headcount 0, VIP escalations", async () => {
    const { status, body } = await upload(new Uint8Array(await buildWorkbook()));
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.guests.every((g: { status: string }) => g.status === "NO_REPLY")).toBe(true);
    expect(body.headcount.total).toBe(0);
    expect(body.escalations.map((e: { subject: string }) => e.subject)).toEqual(["[EV-01] ESCALATION [G001]", "[EV-01] ESCALATION [G004]", "[EV-01] ESCALATION [G008]"]);
    for (const k of ["guests", "warnings", "errors", "outbox", "escalations", "timeline", "dietary"]) expect(Array.isArray(body[k])).toBe(true);
    expect(body.run_id).toMatch(/^run_/);
  });

  it("GEMINI_API_KEY unset: still 200 with ai_used false, a fallback reason and W_AI_FALLBACK", async () => {
    const { status, body } = await post(jsonReq({ event: SAMPLE_EVENT, guests: SAMPLE_GUESTS, replies: SAMPLE_REPLIES }));
    expect(status).toBe(200);
    expect(body.meta.ai_used).toBe(false);
    expect(body.meta.fallback_reason).toBe("no_api_key");
    expect(body.warnings.map((w: { code: string }) => w.code)).toContain("W_AI_FALLBACK");
    expect(body.headcount.total).toBeGreaterThan(0);
  });

  it("sample workbook + replies returns the exact host email text", async () => {
    const { body } = await upload(new Uint8Array(await buildWorkbook()), "event.xlsx", { replies: JSON.stringify(SAMPLE_REPLIES), deterministic: "true" });
    const expected = [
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
    expect(body.host_email.subject).toBe("[EV-01] Final headcount");
    expect(body.host_email.body).toBe(expected);
    expect(body.host_email.to).toBe("host@example.com");
    expect(body.outbox.every((o: { subject: string }) => o.subject.startsWith("[EV-01]"))).toBe(true);
    expect(body.escalations.map((e: { guest_id: string }) => e.guest_id)).toEqual(["G004"]);
    expect(body.meta.deterministic).toBe(true);
    expect(body.meta.ai_used).toBe(false);
  });

  it("dietary-free headcount prints 'none recorded'", () => {
    expect(headcountBody([{ guest_id: "G1", status: "ATTENDING", counted: 1 }], [])).toBe("G1 | ATTENDING | 1\n\nTotal headcount (including plus-ones): 1\n\nDietary requirements: none recorded");
  });

  it("accepts file_base64 JSON", async () => {
    const b64 = Buffer.from(await buildWorkbook()).toString("base64");
    const { status, body } = await post(jsonReq({ file_base64: b64, replies: [{ guest_id: "G002", text: "yes", at_minute: 1 }] }));
    expect(status).toBe(200);
    expect(body.guests[1].status).toBe("ATTENDING");
  });

  it("accepts a text/csv body", async () => {
    const csv = "guests\nguest_id,name,email,vip\nG001,A,a@example.com,yes\nevent\nevent_id,event_name,venue_capacity,host_email,reminder_gap_minutes,rsvp_window_minutes\nEV-07,Dinner,10,h@example.com,10,30\n";
    const { status, body } = await post(req(csv, "text/csv"));
    expect(status).toBe(200);
    expect(body.host_email.subject).toBe("[EV-07] Final headcount");
  });

  it("500 guests in one request", async () => {
    const gs = Array.from({ length: 500 }, (_, i) => ({ guest_id: `G${i + 1}`, name: `Guest ${i + 1}`, email: `g${i + 1}@example.com`, vip: i % 50 === 0 ? "yes" : "no" }));
    const { status, body } = await post(jsonReq({ event: SAMPLE_EVENT, guests: gs, seed: 7 }));
    expect(status).toBe(200);
    expect(body.guests).toHaveLength(500);
    expect(body.headcount.total).toBeLessThanOrEqual(60);
  });

  it("seeded generator is stable across reruns", async () => {
    const a = await post(jsonReq({ event: SAMPLE_EVENT, guests: SAMPLE_GUESTS, seed: 11, deterministic: true }));
    const b = await post(jsonReq({ event: SAMPLE_EVENT, guests: SAMPLE_GUESTS, seed: 11, deterministic: true }));
    expect(a.body.host_email.body).toBe(b.body.host_email.body);
    expect(a.body.meta.replies_generated).toBe(true);
  });

  it("idempotency: request_id returns the cached run", async () => {
    const a = await post(jsonReq({ event: SAMPLE_EVENT, guests: SAMPLE_GUESTS, request_id: "abc" }));
    const b = await post(jsonReq({ event: SAMPLE_EVENT, guests: SAMPLE_GUESTS, request_id: "abc" }));
    expect(b.body.run_id).toBe(a.body.run_id);
    expect(b.body.meta.cached).toBe(true);
  });

  it("bad workbook: 400 JSON, no guest emailed, host error email with sheet/row/column", async () => {
    const buf = await buildWorkbook({ guests: [{ guest_id: "G1", name: "A", email: "a@example.com", vip: "no" }], event: { ...SAMPLE_EVENT, venue_capacity: -3 } });
    const { status, body } = await upload(new Uint8Array(buf));
    expect(status).toBe(400);
    expect(body).toMatchObject({ ok: false, error_code: "E_BAD_CAPACITY", guests: [] });
    expect(body.outbox.every((o: { type: string }) => o.type === "ERROR")).toBe(true);
    expect(body.host_email.subject).toBe("[EV-01] Cannot process guest list");
    expect(body.host_email.body).toMatch(/E_BAD_CAPACITY \| sheet Event, row 2, column venue_capacity/);
  });

  it("missing event id: error email subject uses [UNKNOWN]", async () => {
    const { status, body } = await post(jsonReq({ event: { ...SAMPLE_EVENT, event_id: "" }, guests: SAMPLE_GUESTS }));
    expect(status).toBe(400);
    expect(body.host_email.subject).toBe("[UNKNOWN] Cannot process guest list");
  });

  it.each([
    ["E_NO_INPUT", () => req(null, "application/json")],
    ["E_NO_INPUT", () => jsonReq({})],
    ["E_BAD_FORMAT", () => req("{not json", "application/json")],
    ["E_BAD_FORMAT", () => req("null", "application/json")],
  ])("%s is returned as JSON 400", async (code, mk) => {
    const { status, body } = await post(mk());
    expect(status).toBe(400);
    expect(body.ok).toBe(false);
    expect([code, "E_NO_INPUT"]).toContain(body.error_code);
    expect(Array.isArray(body.errors) && Array.isArray(body.guests) && Array.isArray(body.warnings)).toBe(true);
  });

  it("multipart without a file is E_NO_INPUT; a renamed .txt is E_BAD_FORMAT", async () => {
    const fd = new FormData();
    fd.append("note", "hi");
    const a = await post(new Request("http://localhost/api/process", { method: "POST", body: fd }));
    expect(a.body.error_code).toBe("E_NO_INPUT");
    const b = await upload(new TextEncoder().encode("this is just text"), "guests.xlsx");
    expect(b.status).toBe(400);
    expect(b.body.error_code).toBe("E_BAD_FORMAT");
  });

  it("GET /api/process answers JSON, not HTML", async () => {
    const res = await processGET(new Request("http://localhost/api/process"));
    expect(res.status).toBe(405);
    expect((await res.json()).ok).toBe(false);
  });
});

describe("other routes", () => {
  it("health is ok and reports ai_configured false without a key", async () => {
    const body = await (await healthGET(new Request("http://localhost/api/health"))).json();
    expect(body).toMatchObject({ ok: true, ai_configured: false, provider: "gemini" });
  });
  it("classify returns a verdict via the rules fallback", async () => {
    const res = await classifyPOST(new Request("http://localhost/api/classify", { method: "POST", body: JSON.stringify({ text: "haan aa raha hoon, 2 log" }) }));
    const body = await res.json();
    expect(body.verdict).toMatchObject({ intent: "ATTENDING", plus_ones: 1, party_size: 2 });
  });
  it("export produces an .eml with the host email", async () => {
    const run = (await post(jsonReq({ event: SAMPLE_EVENT, guests: SAMPLE_GUESTS }))).body;
    const res = await exportPOST(new Request("http://localhost/api/export", { method: "POST", body: JSON.stringify({ run, format: "eml" }) }));
    const text = await res.text();
    expect(res.headers.get("content-type")).toBe("message/rfc822");
    expect(text).toContain("Subject: [EV-01] Final headcount");
    expect(text).toContain("G001 | NO_REPLY | 0");
  });
});
