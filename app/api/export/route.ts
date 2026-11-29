import { exportFile } from "@/lib/export";
import { CORS_HEADERS, errorJson, preflight, withApi } from "@/lib/http";
import { ExportRequestSchema } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const POST = withApi(async (req: Request) => {
  let body: unknown;
  try {
    body = JSON.parse((await req.text()) || "null");
  } catch {
    return errorJson(400, "E_BAD_FORMAT", "Body must be JSON: { run, format }.");
  }
  const parsed = ExportRequestSchema.safeParse(body);
  if (!parsed.success) return errorJson(400, "E_BAD_FORMAT", 'Body must be { "run": <a /api/process response>, "format": "xlsx" | "csv" | "json" | "eml" }.');
  const file = await exportFile(parsed.data.run, parsed.data.format);
  const payload = typeof file.body === "string" ? file.body : new Uint8Array(file.body);
  return new Response(payload, {
    status: 200,
    headers: { ...CORS_HEADERS, "Content-Type": file.type, "Content-Disposition": `attachment; filename="${file.filename}"`, "Cache-Control": "no-store" },
  });
});
export const OPTIONS = () => preflight();
