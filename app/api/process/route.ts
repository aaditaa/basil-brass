import { errorJson, json, preflight, withApi } from "@/lib/http";
import { intakeRequest } from "@/lib/intake";
import { InputError } from "@/lib/parse";
import { inputErrorResult, processParsed } from "@/lib/process";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const POST = withApi(async (req: Request) => {
  const started = Date.now();
  let intake;
  try {
    intake = await intakeRequest(req);
  } catch (e) {
    if (e instanceof InputError) return json(inputErrorResult(e, started, req.headers.get("content-type") ?? "unknown"), 400);
    throw e;
  }
  const headerKey = req.headers.get("x-live-key");
  const options = headerKey ? { ...intake.options, live_key: headerKey } : intake.options;
  const out = await processParsed(intake.parsed, { replies: intake.replies, options, started });
  return json(out.body, out.status);
});
export const GET = withApi(() =>
  errorJson(405, "E_METHOD", "Use POST /api/process with a workbook (multipart field \"file\"), JSON { event, guests, replies }, JSON { file_base64 }, or a text/csv body. See GET /api/example and /api-docs.", { allow: "POST, OPTIONS" }),
);
const methodNotAllowed = withApi(() => errorJson(405, "E_METHOD", "Use POST /api/process.", { allow: "POST, OPTIONS" }));
export const PUT = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const OPTIONS = () => preflight();
