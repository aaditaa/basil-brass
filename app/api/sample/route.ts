import { CORS_HEADERS, preflight, withApi } from "@/lib/http";
import { buildWorkbook } from "@/lib/samples";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const buf = await buildWorkbook();
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="basil-brass-sample-EV-01.xlsx"',
      "Cache-Control": "no-store",
    },
  });
});
export const OPTIONS = () => preflight();
