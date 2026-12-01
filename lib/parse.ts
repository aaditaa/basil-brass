/**
 * Turns any accepted transport (xlsx, csv, json, base64) into neutral tables.
 * No validation of values happens here - see validate.ts.
 */
import ExcelJS from "exceljs";
import {
  COLLECTION_ALIASES,
  EVENT_FIELDS,
  GUEST_FIELDS,
  aliasKey,
  aliasRecord,
  isBlank,
  normalizeKey,
  type Kind,
} from "./normalize";
import type { ErrorCode, Issue } from "./types";

export const MAX_BYTES = 5 * 1024 * 1024;

export interface TableRow {
  row: number;
  values: Record<string, unknown>;
}
export interface Table {
  sheet: string;
  columns: string[];
  rows: TableRow[];
  layout: "rows" | "key_value";
  /** extra data rows found on an event sheet */
  extraRows?: number;
}
export interface Parsed {
  format: string;
  guests: Table | null;
  event: Table | null;
  replies: unknown[] | null;
  options: Record<string, unknown>;
  sheetNames: string[];
}

export class InputError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public issues: Issue[] = [],
  ) {
    super(message);
  }
}

/* ------------------------------------------------------------------ */
/* Grid helpers                                                        */
/* ------------------------------------------------------------------ */

type Grid = unknown[][];

function cellToPrimitive(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text?: string }[]).map((t) => t.text ?? "").join("");
    if ("result" in o) return cellToPrimitive(o.result);
    if ("text" in o) return cellToPrimitive(o.text);
    if ("error" in o) return null;
    return String(v);
  }
  return v;
}

const isBlankRow = (r: unknown[] | undefined) => !r || r.every((c) => isBlank(c));

const GUEST_KEYS = new Set<string>(GUEST_FIELDS);
const EVENT_KEYS = new Set<string>(EVENT_FIELDS);

function scoreRow(row: unknown[], kind: Kind): number {
  const keys = kind === "guest" ? GUEST_KEYS : EVENT_KEYS;
  const hit = new Set<string>();
  for (const c of row) {
    if (isBlank(c)) continue;
    const a = aliasKey(c, kind);
    // "name" aliases to event_name for events; it is too weak alone to identify an event sheet
    if (keys.has(a) && !(kind === "event" && normalizeKey(c) === "name")) hit.add(a);
  }
  return hit.size;
}

function findHeaderRow(grid: Grid, kind: Kind): { index: number; score: number } {
  let best = { index: -1, score: 0 };
  let seen = 0;
  for (let i = 0; i < grid.length && seen < 15; i++) {
    if (isBlankRow(grid[i])) continue;
    seen++;
    const s = scoreRow(grid[i], kind);
    if (s > best.score) best = { index: i, score: s };
  }
  return best;
}

function firstNonBlankRow(grid: Grid): number {
  return grid.findIndex((r) => !isBlankRow(r));
}

function kvScore(grid: Grid): number {
  const hit = new Set<string>();
  for (const r of grid) {
    if (!r || isBlank(r[0])) continue;
    const a = aliasKey(r[0], "event");
    if (EVENT_KEYS.has(a)) hit.add(a);
  }
  return hit.size;
}

function gridToTable(sheet: string, grid: Grid, headerIndex: number, kind: Kind, onlyKeys?: Set<string>): Table {
  const header = grid[headerIndex] ?? [];
  const cols = header.map((h) => (isBlank(h) ? "" : aliasKey(h, kind)));
  const rows: TableRow[] = [];
  for (let i = headerIndex + 1; i < grid.length; i++) {
    const r = grid[i];
    if (isBlankRow(r)) continue;
    // a section marker or repeated header inside the data ends nothing - repeated headers are skipped
    if (scoreRow(r, kind) >= 2 && r.every((c, j) => isBlank(c) || aliasKey(c, kind) === cols[j])) continue;
    const values: Record<string, unknown> = {};
    cols.forEach((c, j) => {
      if (!c) return;
      if (onlyKeys && !onlyKeys.has(c)) return;
      if (!(c in values) || isBlank(values[c])) values[c] = r[j] ?? null;
    });
    rows.push({ row: i + 1, values });
  }
  const columns = [...new Set(cols.filter((c) => c && (!onlyKeys || onlyKeys.has(c))))];
  return { sheet, columns, rows, layout: "rows" };
}

function kvToTable(sheet: string, grid: Grid): Table {
  const values: Record<string, unknown> = {};
  let firstRow = 1;
  grid.forEach((r, i) => {
    if (!r || isBlank(r[0])) return;
    const a = aliasKey(r[0], "event");
    if (EVENT_KEYS.has(a) && !(a in values)) {
      values[a] = r[1] ?? null;
      if (Object.keys(values).length === 1) firstRow = i + 1;
    }
  });
  return { sheet, columns: Object.keys(values), rows: [{ row: firstRow, values }], layout: "key_value" };
}

const nameHint = (name: string, list: string[]) => list.includes(normalizeKey(name));

interface SheetGrid {
  name: string;
  grid: Grid;
}

/** Find the Guests / Event / Replies sheets by headers first, sheet name second. */
export function tablesFromGrids(sheets: SheetGrid[], format: string): Parsed {
  const sheetNames = sheets.map((s) => s.name);
  const nonEmpty = sheets.filter((s) => firstNonBlankRow(s.grid) >= 0 || nameHint(s.name, COLLECTION_ALIASES.guests) || nameHint(s.name, COLLECTION_ALIASES.event));

  const scored = nonEmpty.map((s) => {
    const g = findHeaderRow(s.grid, "guest");
    const e = findHeaderRow(s.grid, "event");
    const kv = kvScore(s.grid);
    const isReplies =
      nameHint(s.name, COLLECTION_ALIASES.replies) ||
      (() => {
        const i = firstNonBlankRow(s.grid);
        if (i < 0) return false;
        const keys = s.grid[i].map((c) => aliasKey(c, "reply"));
        return keys.includes("text") && (keys.includes("at_minute") || keys.includes("guest_id")) && !keys.includes("name");
      })();
    return {
      s,
      g,
      e,
      kv,
      isReplies,
      gName: nameHint(s.name, COLLECTION_ALIASES.guests),
      eName: nameHint(s.name, COLLECTION_ALIASES.event),
    };
  });

  const candidates = scored.filter((x) => !x.isReplies);
  const guestPick = [...candidates]
    .filter((x) => x.gName || x.g.score >= 2 || (x.g.score >= 1 && x.e.score === 0 && x.kv < 3))
    .sort((a, b) => Number(b.gName) * 10 + b.g.score - (Number(a.gName) * 10 + a.g.score))[0];

  const eventPick = [...candidates]
    .filter((x) => x !== guestPick)
    .filter((x) => x.eName || x.e.score >= 1 || x.kv >= 2)
    .sort((a, b) => Number(b.eName) * 10 + Math.max(b.e.score, b.kv) - (Number(a.eName) * 10 + Math.max(a.e.score, a.kv)))[0];

  let guests: Table | null = null;
  let event: Table | null = null;

  if (guestPick) {
    const hi = guestPick.g.index >= 0 ? guestPick.g.index : firstNonBlankRow(guestPick.s.grid);
    if (hi >= 0) {
      // A single flat sheet may carry event columns too (CSV or one-sheet workbook)
      const headerEventScore = scoreRow(guestPick.s.grid[hi], "event");
      guests = gridToTable(guestPick.s.name, guestPick.s.grid, hi, "guest");
      if (!eventPick && headerEventScore >= 2) {
        event = flatEventFrom(guestPick.s.name, guestPick.s.grid, hi);
        guests.columns = guests.columns.filter((c) => GUEST_KEYS.has(c));
      }
    } else {
      guests = { sheet: guestPick.s.name, columns: [], rows: [], layout: "rows" };
    }
  }

  if (eventPick) {
    const grid = eventPick.s.grid;
    if (eventPick.kv >= 3 && eventPick.kv > eventPick.e.score) {
      event = kvToTable(eventPick.s.name, grid);
    } else {
      const hi = eventPick.e.index >= 0 ? eventPick.e.index : firstNonBlankRow(grid);
      if (hi >= 0) {
        event = gridToTable(eventPick.s.name, grid, hi, "event");
        if (event.rows.length > 1) event.extraRows = event.rows.length - 1;
      } else event = { sheet: eventPick.s.name, columns: [], rows: [], layout: "rows" };
    }
  }

  let replies: unknown[] | null = null;
  const rep = scored.find((x) => x.isReplies);
  if (rep) {
    const hi = firstNonBlankRow(rep.s.grid);
    if (hi >= 0) {
      const t = gridToTable(rep.s.name, rep.s.grid, hi, "reply");
      replies = t.rows.map((r) => r.values);
    }
  }

  return { format, guests, event, replies, options: {}, sheetNames };
}

function flatEventFrom(sheet: string, grid: Grid, hi: number): Table {
  const header = grid[hi];
  const cols = header.map((h) => {
    if (isBlank(h)) return "";
    const g = aliasKey(h, "guest");
    if (GUEST_KEYS.has(g)) return "";
    const e = aliasKey(h, "event");
    return EVENT_KEYS.has(e) ? e : "";
  });
  for (let i = hi + 1; i < grid.length; i++) {
    const r = grid[i];
    if (isBlankRow(r)) continue;
    const values: Record<string, unknown> = {};
    cols.forEach((c, j) => {
      if (c && !isBlank(r[j]) && !(c in values)) values[c] = r[j];
    });
    if (Object.keys(values).length) {
      cols.forEach((c, j) => {
        if (c && !(c in values)) values[c] = r[j] ?? null;
      });
      return { sheet, columns: [...new Set(cols.filter(Boolean))], rows: [{ row: i + 1, values }], layout: "rows" };
    }
  }
  return { sheet, columns: [...new Set(cols.filter(Boolean))], rows: [], layout: "rows" };
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "").slice(0, 8);
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0, "|": 0 };
  for (const line of lines) {
    let q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (!q && ch in counts) counts[ch]++;
    }
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : ",";
}

export function parseCsvText(input: string): Grid {
  const text = input.replace(/^﻿/, "");
  const d = detectDelimiter(text);
  const rows: Grid = [];
  let row: unknown[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell.trim() === "") {
      q = true;
      cell = "";
    } else if (ch === d) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows;
}

/** CSV either as sections ("Guests" line, table, "Event" line, table) or one flat table. */
export function parseCsv(text: string, format = "csv"): Parsed {
  const grid = parseCsvText(text);
  const sections: SheetGrid[] = [];
  let current: SheetGrid | null = null;
  const all = [...COLLECTION_ALIASES.guests, ...COLLECTION_ALIASES.event, ...COLLECTION_ALIASES.replies];
  for (const r of grid) {
    const filled = r.filter((c) => !isBlank(c));
    if (filled.length === 1 && all.includes(normalizeKey(filled[0])) && !isBlank(r[0])) {
      current = { name: String(filled[0]).replace(/[^A-Za-z _-]/g, "").trim() || "Sheet", grid: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { name: "csv", grid: [] };
      sections.push(current);
    }
    current.grid.push(r);
  }
  // keep empty grid rows so row numbers inside a section stay readable
  return tablesFromGrids(sections, format);
}

/* ------------------------------------------------------------------ */
/* XLSX                                                                */
/* ------------------------------------------------------------------ */

export async function parseXlsx(buf: Uint8Array, format = "xlsx"): Promise<Parsed> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(buf) as unknown as ArrayBuffer);
  } catch (e) {
    throw new InputError("E_BAD_FORMAT", `The file could not be read as an Excel workbook (${(e as Error).message?.slice(0, 120) ?? "unknown error"}).`, [
      { code: "E_BAD_FORMAT", message: "Workbook is corrupt or not a real .xlsx file.", sheet: null, row: null, column: null },
    ]);
  }
  const sheets: SheetGrid[] = [];
  wb.eachSheet((ws) => {
    const grid: Grid = [];
    const rc = ws.rowCount;
    const cc = Math.min(ws.columnCount, 60);
    for (let r = 1; r <= rc; r++) {
      const row = ws.getRow(r);
      const out: unknown[] = [];
      for (let c = 1; c <= cc; c++) out.push(cellToPrimitive(row.getCell(c).value));
      grid.push(out);
    }
    sheets.push({ name: ws.name, grid });
  });
  if (!sheets.length) throw new InputError("E_BAD_FORMAT", "The file is a zip archive but not an Excel workbook (no worksheets found).", [{ code: "E_BAD_FORMAT", message: "No worksheets found; not a valid .xlsx.", sheet: null }]);
  return tablesFromGrids(sheets, format);
}

/* ------------------------------------------------------------------ */
/* Bytes sniffing                                                      */
/* ------------------------------------------------------------------ */

export async function parseBytes(buf: Uint8Array, filename: string | null, transport: string): Promise<Parsed> {
  if (buf.byteLength > MAX_BYTES) throw tooLarge(buf.byteLength);
  if (buf.byteLength === 0) throw new InputError("E_NO_INPUT", "The uploaded file is empty.", [{ code: "E_NO_INPUT", message: "File has zero bytes." }]);
  const ext = (filename ?? "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  const isOle = buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
  if (isZip) return parseXlsx(buf, `${transport}:xlsx`);
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
    throw new InputError("E_BAD_FORMAT", "The file is a PDF, not a spreadsheet. Upload .xlsx or .csv.", [{ code: "E_BAD_FORMAT", message: "PDF content." }]);
  }
  if (isOle) {
    throw new InputError("E_BAD_FORMAT", "Legacy binary .xls (Excel 97-2003) is not supported. Save the workbook as .xlsx or .csv and upload again.", [
      { code: "E_BAD_FORMAT", message: "Binary .xls detected; please re-save as .xlsx or .csv.", column: null, row: null, sheet: null },
    ]);
  }
  if (ext === "xlsx" || ext === "xlsm") {
    throw new InputError("E_BAD_FORMAT", `"${filename}" has an .${ext} extension but is not a valid Excel workbook (it may be a renamed text file).`, [
      { code: "E_BAD_FORMAT", message: "File content does not match its .xlsx extension.", sheet: null, row: null, column: null },
    ]);
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  const control = (text.match(/[\u0000-\u0008\u000E-\u001F]/g) ?? []).length;
  if (control > Math.max(4, text.length * 0.01)) {
    throw new InputError("E_BAD_FORMAT", "The file is binary and is not a recognised spreadsheet (.xlsx or .csv).", [{ code: "E_BAD_FORMAT", message: "Unrecognised binary content." }]);
  }
  const trimmed = text.replace(/^﻿/, "").trim();
  if (!trimmed) throw new InputError("E_NO_INPUT", "The uploaded file is empty.", [{ code: "E_NO_INPUT", message: "File contains only whitespace." }]);
  if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && ext !== "csv") {
    try {
      return parseJsonBody(JSON.parse(trimmed), `${transport}:json`);
    } catch (e) {
      if (e instanceof InputError) throw e;
    }
  }
  if (trimmed.startsWith("<")) {
    throw new InputError("E_BAD_FORMAT", "The file looks like HTML/XML, not a spreadsheet. Upload .xlsx or .csv.", [{ code: "E_BAD_FORMAT", message: "HTML/XML content." }]);
  }
  const parsed = parseCsv(text, `${transport}:csv`);
  if (!parsed.guests && !parsed.event) {
    throw new InputError("E_BAD_FORMAT", "The file is text but not a recognisable guest list: no Guests or Event headers were found. Upload .xlsx or .csv.", [
      { code: "E_BAD_FORMAT", message: "No Guests or Event table found in the text.", sheet: null, row: null, column: null },
    ]);
  }
  return parsed;
}

export function tooLarge(bytes: number) {
  return new InputError("E_FILE_TOO_LARGE", `The upload is ${(bytes / 1024 / 1024).toFixed(2)} MB; the limit is 5 MB.`, [
    { code: "E_FILE_TOO_LARGE", message: `Upload size ${bytes} bytes exceeds ${MAX_BYTES} bytes.` },
  ]);
}

/* ------------------------------------------------------------------ */
/* JSON                                                                */
/* ------------------------------------------------------------------ */

function pickCollection(obj: Record<string, unknown>, names: string[]): { key: string; value: unknown } | null {
  for (const [k, v] of Object.entries(obj)) {
    if (names.includes(normalizeKey(k))) return { key: k, value: v };
  }
  return null;
}

function recordsToTable(sheet: string, list: unknown[], kind: Kind): Table {
  const rows: TableRow[] = [];
  const cols = new Set<string>();
  list.forEach((item, i) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      rows.push({ row: i + 1, values: {} });
      return;
    }
    const values = aliasRecord(item as Record<string, unknown>, kind);
    Object.keys(values).forEach((k) => cols.add(k));
    if (Object.values(values).every((v) => isBlank(v))) return; // blank row
    rows.push({ row: i + 1, values });
  });
  return { sheet, columns: [...cols], rows, layout: "rows" };
}

const OPTION_KEYS = ["clock", "deterministic", "seed", "seating_policy", "request_id", "generate_replies", "mode", "live_key"];

export function extractOptions(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const n = normalizeKey(k);
    if (OPTION_KEYS.includes(n)) out[n] = v;
  }
  return out;
}

/** JSON body with event + guests (+ replies), any alias. Arrays are accepted as a guest list. */
export function parseJsonBody(body: unknown, format = "json"): Parsed {
  if (Array.isArray(body)) {
    if (body.length === 1 && body[0] && typeof body[0] === "object" && !Array.isArray(body[0])) {
      const inner = body[0] as Record<string, unknown>;
      if (pickCollection(inner, COLLECTION_ALIASES.guests) || pickCollection(inner, COLLECTION_ALIASES.event)) return parseJsonBody(inner, `${format}:array`);
    }
    return { format: `${format}:array`, guests: recordsToTable("guests", body, "guest"), event: null, replies: null, options: {}, sheetNames: ["guests"] };
  }
  if (body === null || typeof body !== "object") {
    throw new InputError("E_BAD_FORMAT", "The JSON body must be an object with event and guests.", [{ code: "E_BAD_FORMAT", message: `Got JSON ${body === null ? "null" : typeof body}.` }]);
  }
  const obj = body as Record<string, unknown>;
  const g = pickCollection(obj, COLLECTION_ALIASES.guests);
  let e = pickCollection(obj, COLLECTION_ALIASES.event);
  const r = pickCollection(obj, COLLECTION_ALIASES.replies);

  // event fields may sit at the top level
  if (!e) {
    const top = aliasRecord(obj, "event");
    const hits = EVENT_FIELDS.filter((f) => f !== "event_name" && f in top);
    if (hits.length >= 2) e = { key: "(top level)", value: top };
  }

  let guests: Table | null = null;
  if (g) {
    const v = g.value;
    if (Array.isArray(v)) guests = recordsToTable(g.key, v, "guest");
    else if (typeof v === "string") guests = parseCsv(v).guests;
    else if (v && typeof v === "object") guests = recordsToTable(g.key, Object.values(v as Record<string, unknown>), "guest");
    else guests = { sheet: g.key, columns: [], rows: [], layout: "rows" };
  }

  let event: Table | null = null;
  if (e) {
    const v = e.value;
    const list = Array.isArray(v) ? v : v && typeof v === "object" ? [v] : [];
    event = recordsToTable(e.key, list, "event");
    if (event.rows.length > 1) event.extraRows = event.rows.length - 1;
  }

  let replies: unknown[] | null = null;
  if (r && Array.isArray(r.value)) replies = r.value;

  return { format, guests, event, replies, options: extractOptions(obj), sheetNames: [g?.key, e?.key].filter(Boolean) as string[] };
}
