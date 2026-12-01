import { errorJson, json, preflight, withApi } from "@/lib/http";
import { LiveError, liveView } from "@/lib/live/engine";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withApi(async (req: Request) => {
  const id = new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "";
  try {
    return json(await liveView(decodeURIComponent(id), { tick: new URL(req.url).searchParams.get("tick") !== "0" }));
  } catch (e) {
    if (e instanceof LiveError) return errorJson(e.status, e.code, e.message);
    throw e;
  }
});
export const OPTIONS = () => preflight();
