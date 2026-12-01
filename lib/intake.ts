/**
 * Detects which of the five transports arrived and turns the Request into Parsed + options.
 *  a) multipart/form-data, file field "file"
 *  b) application/json { event, guests, replies }
 *  c) application/json { file_base64, replies }
 *  d) text/csv body
 *  e) JSON collection aliases (handled in parseJsonBody)
 */
import { COLLECTION_ALIASES, normalizeKey } from "./normalize";
import { InputError, MAX_BYTES, extractOptions, parseBytes, parseCsv, parseJsonBody, tooLarge, type Parsed } from "./parse";

export interface Intake {
  parsed: Parsed;
  replies: unknown[] | null;
  options: Record<string, unknown>;
}

const B64_KEYS = ["file_base64", "workbook_base64", "xlsx_base64", "base64", "file_b64", "content_base64", "data_base64"];

function coerceOption(k: string, v: string): unknown {
  if (k === "deterministic" || k === "generate_replies") return /^(1|true|yes|on)$/i.test(v);
  if (k === "seed") return Number.isFinite(Number(v)) && v.trim() !== "" ? Math.trunc(Number(v)) : null;
  return v;
}

function queryOptions(url: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  try {
    const u = new URL(url);
    for (const [k, v] of u.searchParams) {
      const n = normalizeKey(k);
      if (["clock", "deterministic", "seed", "seating_policy", "request_id", "generate_replies", "mode", "live_key"].includes(n)) out[n] = coerceOption(n, v);
    }
  } catch {
    /* ignore */
  }
  return out;
}

function normaliseJsonOptions(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k] = typeof v === "string" ? coerceOption(k, v) : v;
  return out;
}

function decodeBase64(s: string): Uint8Array {
  const clean = s.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!clean || !/^[A-Za-z0-9+/_-]+=*$/.test(clean)) throw new InputError("E_BAD_FORMAT", "file_base64 is not valid base64.", [{ code: "E_BAD_FORMAT", message: "file_base64 could not be decoded." }]);
  const buf = Buffer.from(clean.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  return new Uint8Array(buf);
}

async function repliesFromForm(v: FormDataEntryValue | null): Promise<unknown[] | null> {
  if (v instanceof Blob) return repliesFrom(await v.text());
  return repliesFrom(v);
}

function repliesFrom(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim()) {
    try {
      const j = JSON.parse(v);
      return Array.isArray(j) ? j : null;
    } catch {
      return null;
    }
  }
  return null;
}

async function fromJson(obj: unknown, query: Record<string, unknown>): Promise<Intake> {
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    const rec = obj as Record<string, unknown>;
    const b64Key = Object.keys(rec).find((k) => B64_KEYS.includes(normalizeKey(k)));
    const replyKey = Object.keys(rec).find((k) => COLLECTION_ALIASES.replies.includes(normalizeKey(k)));
    const options = { ...normaliseJsonOptions(extractOptions(rec)), ...query };
    if (b64Key) {
      const v = rec[b64Key];
      if (typeof v !== "string" || !v.trim()) throw new InputError("E_NO_INPUT", `${b64Key} is empty.`, [{ code: "E_NO_INPUT", message: `${b64Key} is empty.` }]);
      if (v.length > Math.ceil((MAX_BYTES * 4) / 3) + 100) throw tooLarge(Math.floor((v.length * 3) / 4));
      const filename = typeof rec.filename === "string" ? rec.filename : typeof rec.file_name === "string" ? rec.file_name : null;
      const parsed = await parseBytes(decodeBase64(v), filename, "base64");
      return { parsed, replies: replyKey ? repliesFrom(rec[replyKey]) : parsed.replies, options };
    }
    const parsed = parseJsonBody(rec, "json");
    if (!parsed.guests && !parsed.event) {
      const meaningful = Object.keys(rec).filter((k) => ![...COLLECTION_ALIASES.replies, "clock", "deterministic", "seed", "seating_policy", "request_id", "generate_replies", "mode", "live_key"].includes(normalizeKey(k)));
      if (!meaningful.length) throw new InputError("E_NO_INPUT", "The JSON body has no event or guests. Send { event, guests, replies } or { file_base64 }.", [{ code: "E_NO_INPUT", message: "No event or guests in body." }]);
    }
    return { parsed, replies: parsed.replies, options: { ...normaliseJsonOptions(parsed.options), ...query } };
  }
  const parsed = parseJsonBody(obj, "json");
  return { parsed, replies: parsed.replies, options: query };
}

export async function intakeRequest(req: Request): Promise<Intake> {
  const query = queryOptions(req.url);
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > MAX_BYTES + 256 * 1024) throw tooLarge(len);
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();

  if (ct.includes("multipart/form-data")) {
    let fd: FormData;
    try {
      fd = await req.formData();
    } catch {
      throw new InputError("E_BAD_FORMAT", "The multipart body could not be read.", [{ code: "E_BAD_FORMAT", message: "Malformed multipart/form-data." }]);
    }
    let file = fd.get("file");
    if (!(file instanceof Blob)) {
      for (const [, v] of fd.entries()) if (v instanceof Blob) file = v;
    }
    const options: Record<string, unknown> = { ...query };
    for (const [k, v] of fd.entries()) {
      const n = normalizeKey(k);
      if (typeof v === "string" && ["clock", "deterministic", "seed", "seating_policy", "request_id", "generate_replies", "mode", "live_key"].includes(n)) options[n] = coerceOption(n, v);
    }
    const replyField = [...fd.keys()].find((k) => COLLECTION_ALIASES.replies.includes(normalizeKey(k)));
    const replies = replyField ? await repliesFromForm(fd.get(replyField)) : null;
    if (!(file instanceof Blob)) {
      const json = fd.get("json") ?? fd.get("body");
      if (typeof json === "string" && json.trim()) {
        try {
          const r = await fromJson(JSON.parse(json), options);
          return { ...r, replies: replies ?? r.replies };
        } catch (e) {
          if (e instanceof InputError) throw e;
        }
      }
      throw new InputError("E_NO_INPUT", 'No file uploaded. Send the workbook in a form field named "file".', [{ code: "E_NO_INPUT", message: 'Missing form field "file".' }]);
    }
    if (file.size > MAX_BYTES) throw tooLarge(file.size);
    const name = (file as File).name ?? null;
    const buf = new Uint8Array(await file.arrayBuffer());
    const parsed = await parseBytes(buf, name, "multipart");
    return { parsed, replies: replies ?? parsed.replies, options };
  }

  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength > MAX_BYTES) throw tooLarge(buf.byteLength);
  if (buf.byteLength === 0) throw new InputError("E_NO_INPUT", "The request body is empty. POST a workbook (multipart field \"file\"), JSON, or CSV.", [{ code: "E_NO_INPUT", message: "Empty request body." }]);

  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  if (!isZip && (ct.includes("json") || ct === "" || ct.includes("text/plain") || ct.includes("x-www-form-urlencoded"))) {
    const text = new TextDecoder().decode(buf).replace(/^﻿/, "").trim();
    if (text.startsWith("{") || text.startsWith("[") || ct.includes("json")) {
      let obj: unknown;
      try {
        obj = JSON.parse(text);
      } catch (e) {
        throw new InputError("E_BAD_FORMAT", `The body is not valid JSON (${(e as Error).message.slice(0, 80)}).`, [{ code: "E_BAD_FORMAT", message: "Invalid JSON." }]);
      }
      if (obj === null) throw new InputError("E_NO_INPUT", "The JSON body is null.", [{ code: "E_NO_INPUT", message: "Body is null." }]);
      return fromJson(obj, query);
    }
    if (ct.includes("text/plain") || ct === "") {
      const parsed = parseCsv(text, "text");
      return { parsed, replies: parsed.replies, options: query };
    }
  }
  if (ct.includes("csv")) {
    const parsed = parseCsv(new TextDecoder().decode(buf), "csv");
    return { parsed, replies: parsed.replies, options: query };
  }
  const parsed = await parseBytes(buf, null, "binary");
  return { parsed, replies: parsed.replies, options: query };
}
