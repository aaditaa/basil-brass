import { createHmac } from "node:crypto";

export function redirectUri(req: Request) {
  const base = process.env.APP_URL?.trim().replace(/\/$/, "") || new URL(req.url).origin;
  return `${base}/api/auth/google/callback`;
}
export function signState(ts: string) {
  return createHmac("sha256", process.env.ADMIN_KEY ?? "").update(ts).digest("hex");
}
