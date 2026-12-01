import { errorJson, withApi } from "@/lib/http";
import { GMAIL_SCOPES, exchangeCode, gmailProfile } from "@/lib/live/mailer";
import { getStore, storeUsable } from "@/lib/live/store";
import { redirectUri, signState } from "@/lib/live/oauth";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withApi(async (req: Request) => {
  const u = new URL(req.url);
  if (u.searchParams.get("error")) return errorJson(400, "E_OAUTH", `Google returned: ${u.searchParams.get("error")}`);
  const [ts, sig] = (u.searchParams.get("state") ?? "").split(".");
  if (!ts || !sig || sig !== signState(ts) || Date.now() - Number(ts) > 10 * 60_000) return errorJson(400, "E_OAUTH_STATE", "OAuth state is missing, invalid or older than 10 minutes. Start again from /api/auth/google/start.");
  const code = u.searchParams.get("code");
  if (!code) return errorJson(400, "E_OAUTH", "No authorization code returned.");
  const su = storeUsable();
  if (!su.ok) return errorJson(503, "E_NOT_CONFIGURED", su.reason!);
  const tok = await exchangeCode(code, redirectUri(req));
  if (!tok.refresh_token) return errorJson(400, "E_OAUTH", "Google did not return a refresh token. Remove the app's access at myaccount.google.com/permissions and connect again.");
  const granted = (tok.scope ?? "").split(/\s+/);
  const missing = GMAIL_SCOPES.filter((s) => !granted.includes(s));
  if (tok.scope && missing.length) {
    return errorJson(400, "E_OAUTH_SCOPES", `Google granted only part of the access. Missing: ${missing.map((s) => s.split("/").pop()).join(", ")}. Open the connect link again and tick BOTH boxes: "Send email on your behalf" and "View your email messages and settings". The agent needs to read replies to answer them.`);
  }
  let address: string;
  try {
    address = await gmailProfile(tok.access_token!);
  } catch (e) {
    return errorJson(400, "E_GMAIL_PROFILE", (e as Error).message);
  }
  const store = getStore();
  await store.setSetting("gmail_refresh_token", tok.refresh_token);
  await store.setSetting("gmail_address", address);
  return Response.redirect(new URL("/?gmail=connected", u.origin).toString(), 302);
});
