import { errorJson, preflight } from "@/lib/http";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const notFound = (req: Request) => errorJson(404, "E_NOT_FOUND", `No API route at ${new URL(req.url).pathname}. Routes: /api/health, /api/schema, /api/example, /api/sample, /api/process, /api/classify, /api/export.`);
export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const DELETE = notFound;
export const PATCH = notFound;
export const OPTIONS = () => preflight();
