/**
 * Real email through the host's own Gmail account (OAuth 2.0, Gmail REST API).
 * Sends to the actual guest and host addresses from the workbook. There is no
 * dummy or sandbox recipient: if Gmail is not connected, live runs are refused.
 *
 * The in-memory TestMailer exists only for the automated test suite and is
 * selected only when MAIL_TRANSPORT=test.
 */
import { getStore } from "./store";

export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"];

export interface OutgoingMail {
  to: string;
  subject: string;
  body: string;
  threadId?: string | null;
  inReplyTo?: string | null;
}
export interface SentResult {
  id: string;
  threadId: string;
}
export interface IncomingMail {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  messageId: string | null;
  receivedAt: string;
  text: string;
}
export interface Mailer {
  kind: "gmail" | "test";
  status(): Promise<{ connected: boolean; address: string | null; reason: string | null }>;
  send(m: OutgoingMail): Promise<SentResult>;
  fetchSince(sinceMs: number): Promise<IncomingMail[]>;
}

/* ------------------------------ helpers ------------------------------ */

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
const encodeHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);

export function parseAddress(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim().toLowerCase();
}

/** Keep only what the guest wrote: drop quoted history and signatures. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const next = `${l} ${lines[i + 1] ?? ""}`;
    if (/^\s*On .{3,200}wrote:\s*$/i.test(l) || /^\s*On .{3,200}$/i.test(l) && /wrote:\s*$/i.test(lines[i + 1] ?? "")) break;
    if (/^\s*-{2,}\s*Original Message\s*-{2,}/i.test(l) || /^\s*_{5,}\s*$/.test(l)) break;
    if (/^\s*From:\s.+/i.test(l) && /(Sent|Date|To):/i.test(next + (lines[i + 2] ?? ""))) break;
    if (/^\s*-- ?$/.test(l)) break;
    if (/ने लिखा:\s*$/.test(l)) break;
    if (/^\s*>/.test(l)) continue;
    out.push(l);
  }
  const t = out.join("\n").trim();
  return t || text.trim().slice(0, 2000);
}

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };
function findText(p: Part | undefined, type: string): string | null {
  if (!p) return null;
  if (p.mimeType === type && p.body?.data) return fromB64url(p.body.data);
  for (const c of p.parts ?? []) {
    const t = findText(c, type);
    if (t) return t;
  }
  return null;
}
const htmlToText = (h: string) =>
  h
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<div class="gmail_quote[\s\S]*$/i, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"');

export function buildRaw(from: string, m: OutgoingMail): string {
  const headers = [
    `From: ${from}`,
    `To: ${m.to}`,
    `Subject: ${encodeHeader(m.subject)}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
  ];
  if (m.inReplyTo) headers.push(`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`);
  const body = Buffer.from(m.body, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  return b64url(`${headers.join("\r\n")}\r\n\r\n${body}`);
}

/* ------------------------------ Gmail ------------------------------ */

export function oauthConfig() {
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
}

export async function exchangeCode(code: string, redirectUri: string) {
  const cfg = oauthConfig();
  if (!cfg) throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: cfg.id, client_secret: cfg.secret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  const j = (await res.json()) as { access_token?: string; refresh_token?: string; scope?: string; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google token exchange failed: ${j.error_description ?? j.error ?? res.status}`);
  return j;
}

export async function gmailProfile(accessToken: string): Promise<string> {
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { authorization: `Bearer ${accessToken}` } });
  const j = (await res.json()) as { emailAddress?: string; error?: { message?: string } };
  if (!res.ok || !j.emailAddress) {
    const why = j.error?.message ?? "";
    const hint = /has not been used|is disabled|SERVICE_DISABLED/i.test(why)
      ? " Enable the Gmail API for this Google Cloud project (APIs & Services -> Library -> Gmail API -> Enable), wait a minute, and connect again."
      : /insufficient|scope/i.test(why)
        ? " Reconnect and tick BOTH permissions (send email, and view your email messages)."
        : "";
    throw new Error(`Gmail refused to share the account address (${res.status}): ${why.slice(0, 200)}${hint}`);
  }
  return j.emailAddress.toLowerCase();
}

class GmailMailer implements Mailer {
  kind = "gmail" as const;
  private token: { value: string; exp: number } | null = null;

  private async refreshToken(): Promise<string | null> {
    return (await getStore().getSetting("gmail_refresh_token")) ?? process.env.GMAIL_REFRESH_TOKEN?.trim() ?? null;
  }
  private async address(): Promise<string | null> {
    return (await getStore().getSetting("gmail_address")) ?? process.env.GMAIL_ADDRESS?.trim().toLowerCase() ?? null;
  }
  private async access(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    const cfg = oauthConfig();
    const rt = await this.refreshToken();
    if (!cfg || !rt) throw new Error("Gmail is not connected");
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: cfg.id, client_secret: cfg.secret, refresh_token: rt, grant_type: "refresh_token" }),
    });
    const j = (await res.json()) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !j.access_token) throw new Error(`Gmail token refresh failed: ${j.error_description ?? j.error ?? res.status}`);
    this.token = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3000) * 1000 };
    return j.access_token;
  }
  private async api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
      ...init,
      headers: { authorization: `Bearer ${await this.access()}`, "content-type": "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(20_000),
    });
    const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
    if (!res.ok) throw new Error(`Gmail API ${res.status}: ${j.error?.message ?? "error"}`);
    return j;
  }

  async status() {
    if (!oauthConfig()) return { connected: false, address: null, reason: "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set" };
    if (!(await this.refreshToken())) return { connected: false, address: null, reason: "Gmail not connected yet: open /api/auth/google/start?key=ADMIN_KEY" };
    try {
      await this.access();
      return { connected: true, address: await this.address(), reason: null };
    } catch (e) {
      return { connected: false, address: await this.address(), reason: (e as Error).message };
    }
  }

  async send(m: OutgoingMail): Promise<SentResult> {
    const addr = await this.address();
    const name = process.env.MAIL_FROM_NAME?.trim() || "Basil & Brass RSVP";
    const from = addr ? `"${name}" <${addr}>` : name;
    const res = await this.api<{ id: string; threadId: string }>("messages/send", {
      method: "POST",
      body: JSON.stringify({ raw: buildRaw(from, m), ...(m.threadId ? { threadId: m.threadId } : {}) }),
    });
    return { id: res.id, threadId: res.threadId };
  }

  async fetchSince(sinceMs: number): Promise<IncomingMail[]> {
    const me = await this.address();
    const after = Math.floor(sinceMs / 1000) - 60;
    const ids: string[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 3; page++) {
      const q = encodeURIComponent(`in:inbox after:${after}${me ? ` -from:${me}` : ""}`);
      const r = await this.api<{ messages?: { id: string }[]; nextPageToken?: string }>(`messages?q=${q}&maxResults=100${pageToken ? `&pageToken=${pageToken}` : ""}`);
      ids.push(...(r.messages ?? []).map((x) => x.id));
      if (!r.nextPageToken) break;
      pageToken = r.nextPageToken;
    }
    const store = getStore();
    const out: IncomingMail[] = [];
    for (const id of ids) {
      if (await store.hasInbound(id)) continue;
      const msg = await this.api<{ id: string; threadId: string; internalDate: string; payload: Part }>(`messages/${id}?format=full`);
      const h = (n: string) => msg.payload.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
      const from = h("from");
      if (/mailer-daemon|postmaster/i.test(from)) continue;
      const raw = findText(msg.payload, "text/plain") ?? htmlToText(findText(msg.payload, "text/html") ?? "");
      out.push({
        id: msg.id,
        threadId: msg.threadId,
        from: parseAddress(from),
        subject: h("subject"),
        messageId: h("message-id") || null,
        receivedAt: new Date(Number(msg.internalDate) || Date.now()).toISOString(),
        text: stripQuoted(raw),
      });
    }
    return out.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  }
}

/* ------------------------------ test double ------------------------------ */

export class TestMailer implements Mailer {
  kind = "test" as const;
  sent: (OutgoingMail & SentResult & { at: string })[] = [];
  inbox: IncomingMail[] = [];
  failNext = 0;
  private n = 0;
  async status() {
    return { connected: true, address: "agent@test.invalid", reason: null };
  }
  async send(m: OutgoingMail) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("simulated send failure");
    }
    const id = `t${++this.n}`;
    const threadId = m.threadId ?? `th-${id}`;
    this.sent.push({ ...m, id, threadId, at: new Date().toISOString() });
    return { id, threadId };
  }
  async fetchSince(sinceMs: number) {
    return this.inbox.filter((m) => Date.parse(m.receivedAt) >= sinceMs);
  }
  /** a guest replying in the thread of the last email we sent them */
  reply(from: string, text: string, at: Date, threadOf?: string) {
    const last = [...this.sent].reverse().find((s) => s.to === (threadOf ?? from));
    const id = `in${++this.n}`;
    this.inbox.push({ id, threadId: last?.threadId ?? `th-${id}`, from, subject: `Re: ${last?.subject ?? "RSVP"}`, messageId: `<${id}@guest.test>`, receivedAt: at.toISOString(), text });
  }
}

const g = globalThis as unknown as { __bbMailer?: Mailer };
export function getMailer(): Mailer {
  // the test double can never be selected on a deployment: production always sends through Gmail
  if (!g.__bbMailer) g.__bbMailer = process.env.MAIL_TRANSPORT === "test" && !process.env.VERCEL ? new TestMailer() : new GmailMailer();
  return g.__bbMailer;
}
export function setMailer(m: Mailer) {
  g.__bbMailer = m;
}
