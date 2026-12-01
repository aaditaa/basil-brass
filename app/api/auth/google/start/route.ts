import { timingSafeEqual, createHash } from "node:crypto";
import { redirectUri, signState } from "@/lib/live/oauth";
import { errorJson, withApi } from "@/lib/http";
import { GMAIL_SCOPES, oauthConfig } from "@/lib/live/mailer";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const h = (s: string) => createHash("sha256").update(s).digest();

/** Owner-only: connects the Gmail account that sends invites and reads replies. */
export const GET = withApi(async (req: Request) => {
  const admin = process.env.ADMIN_KEY?.trim();
  const cfg = oauthConfig();
  if (!admin) return errorJson(503, "E_NOT_CONFIGURED", "Set ADMIN_KEY on the server first.");
  if (!cfg) return errorJson(503, "E_NOT_CONFIGURED", "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server first.");
  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!timingSafeEqual(h(key), h(admin))) return errorJson(401, "E_ADMIN_KEY", "Wrong or missing ?key=ADMIN_KEY.");
  const ts = String(Date.now());
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: cfg.id,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: `${ts}.${signState(ts)}`,
  }).toString();
  return Response.redirect(url.toString(), 302);
}, { rateLimit: true });
