import { json, preflight, withApi } from "@/lib/http";
import { sampleBody } from "@/lib/samples";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withApi(() => json(sampleBody()));
export const OPTIONS = () => preflight();
