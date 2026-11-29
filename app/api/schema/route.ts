import { json, preflight, withApi } from "@/lib/http";
import { CLASSIFY_SCHEMA, REQUEST_SCHEMA, RESPONSE_SCHEMA } from "@/lib/schema";
import { ERROR_CODES, VERSION, WARNING_CODES } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withApi(() => json({ ok: true, version: VERSION, request: REQUEST_SCHEMA, response: RESPONSE_SCHEMA, classify: CLASSIFY_SCHEMA, error_codes: ERROR_CODES, warning_codes: WARNING_CODES }));
export const OPTIONS = () => preflight();
