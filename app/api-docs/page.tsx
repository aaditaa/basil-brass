import type { Metadata } from "next";

export const metadata: Metadata = { title: "API docs · Basil & Brass" };

const ERRORS: [string, string][] = [
  ["E_NO_INPUT", "Empty body, no file field, or JSON without event/guests"],
  ["E_BAD_FORMAT", "Invalid JSON, corrupt workbook, binary .xls, a .txt renamed .xlsx"],
  ["E_FILE_TOO_LARGE", "Upload over 5 MB"],
  ["E_MISSING_SHEET", "No sheet with Guests or Event headers"],
  ["E_MISSING_COLUMN", "A required column (or event_id value) is absent"],
  ["E_EMPTY_GUESTS", "Guests sheet has headers but no usable rows"],
  ["E_NO_EVENT_ROW", "Event sheet has headers but no data row"],
  ["E_BAD_CAPACITY", "venue_capacity not a whole number from 1"],
  ["E_BAD_WINDOW", "reminder gap / RSVP window not a positive number"],
  ["E_BAD_HOST_EMAIL", "host_email blank or invalid"],
  ["E_TOO_MANY_ROWS", "More than 2000 guest rows"],
  ["E_REMINDER_GTE_WINDOW", "reminder_gap_minutes >= rsvp_window_minutes"],
];
const WARNINGS: [string, string][] = [
  ["W_MISSING_GUEST_ID", "Row skipped"],
  ["W_MISSING_NAME", "Name defaulted from email"],
  ["W_BAD_EMAIL", "Row skipped (cannot be invited)"],
  ["W_DUPLICATE_ID", "Later row skipped"],
  ["W_DUPLICATE_EMAIL", "Later row skipped"],
  ["W_VIP_UNPARSED", "Treated as not VIP"],
  ["W_EXTRA_EVENT_ROWS", "First event row used"],
  ["W_UNKNOWN_SENDER", "Reply ignored"],
  ["W_PLUS_ONES_CLAMPED", "Clamped to 10"],
  ["W_CAPACITY_EXCEEDED", "Some parties waitlisted"],
  ["W_AI_FALLBACK", "Rules + templates used; headcount unaffected"],
  ["W_LATE_REPLY", "Recorded, not counted"],
];

const Code = ({ children }: { children: string }) => <pre className="overflow-x-auto rounded-lg bg-stone-950 p-3 font-mono text-xs text-stone-100">{children}</pre>;

export default function ApiDocs() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">API contract</h1>
        <p className="mt-1 max-w-3xl text-sm text-stone-600 dark:text-stone-400">
          No auth. CORS open. Every route answers JSON (never HTML, never 500). 60 requests per minute per IP. Replace <code>$URL</code> with the deployment URL.
        </p>
      </div>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Routes</h2>
        <ul className="list-inside list-disc text-sm">
          <li><code>GET /api/health</code> → {"{ ok, version, ai_configured, provider, time }"}</li>
          <li><code>GET /api/schema</code> → JSON Schema of request and response</li>
          <li><code>GET /api/example</code> → a ready-to-POST body with replies</li>
          <li><code>GET /api/sample</code> → sample .xlsx</li>
          <li><code>POST /api/process</code> → the whole RSVP window on a simulated clock</li>
          <li><code>POST /api/classify</code> {"{ text }"} → classifier verdict</li>
          <li><code>POST /api/export</code> {"{ run, format: xlsx|csv|json|eml }"} → file</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">curl</h2>
        <Code>{`# health
curl -s $URL/api/health

# upload a workbook (no replies: everyone NO_REPLY, VIPs escalated)
curl -s -o sample.xlsx $URL/api/sample
curl -s -F file=@sample.xlsx $URL/api/process

# workbook + replies + options as form fields
curl -s -F file=@sample.xlsx -F 'replies=[{"guest_id":"G001","text":"yes +1, veg","at_minute":7}]' -F deterministic=true $URL/api/process

# JSON body
curl -s -H 'content-type: application/json' -d "$(curl -s $URL/api/example)" $URL/api/process

# base64 workbook
curl -s -H 'content-type: application/json' -d "{\\"file_base64\\":\\"$(base64 < sample.xlsx | tr -d '\\n')\\"}" $URL/api/process

# CSV body (sections) - options in the query string
curl -s -H 'content-type: text/csv' --data-binary @guests.csv "$URL/api/process?deterministic=true"

# classifier
curl -s -H 'content-type: application/json' -d '{"text":"haan aa raha hoon, 2 log"}' $URL/api/classify`}</Code>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Request options</h2>
        <Code>{`replies[]       [{ guest_id | email, text, at_minute }]   default []
clock           "simulated" (default) | "real"
deterministic   false (default) - true skips the model entirely
seed            integer - with no replies, generates replies deterministically
seating_policy  "strict" (default) | "fill"
request_id      idempotency key - the same id returns the cached run`}</Code>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">The host email (graded format)</h2>
        <Code>{`Subject: [EV-01] Final headcount

G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | WAITLISTED | 0
G004 | NO_REPLY | 0

Total headcount (including plus-ones): 2

Dietary requirements:
VEGETARIAN | 1`}</Code>
        <p className="text-sm text-stone-600 dark:text-stone-400">
          Returned verbatim in <code>host_email.body</code>. One line per guest in sheet order; the number is seats counted. Escalations use <code>[EV-01] ESCALATION [G004]</code>; a bad file
          produces <code>[EV-01] Cannot process guest list</code> (or <code>[UNKNOWN]</code>).
        </p>
      </section>

      <section className="grid gap-6 md:grid-cols-2">
        <div>
          <h2 className="text-lg font-semibold">Request errors (HTTP 400)</h2>
          <table className="mt-2 w-full text-left text-sm">
            <tbody>
              {ERRORS.map(([c, d]) => (
                <tr key={c} className="border-t border-stone-200 dark:border-stone-800">
                  <td className="py-1 pr-3 font-mono text-xs text-rose-700 dark:text-rose-300">{c}</td>
                  <td>{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h2 className="text-lg font-semibold">Row warnings (HTTP 200)</h2>
          <table className="mt-2 w-full text-left text-sm">
            <tbody>
              {WARNINGS.map(([c, d]) => (
                <tr key={c} className="border-t border-stone-200 dark:border-stone-800">
                  <td className="py-1 pr-3 font-mono text-xs text-amber-700 dark:text-amber-300">{c}</td>
                  <td>{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
