/** npm run samples - writes /samples/*.xlsx and replies.json */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildWorkbook, SAMPLE_EVENT, SAMPLE_GUESTS, SAMPLE_REPLIES } from "../lib/samples";

async function main() {
  const dir = path.join(process.cwd(), "samples");
  mkdirSync(dir, { recursive: true });
  const w = (name: string, buf: Uint8Array | string) => {
    writeFileSync(path.join(dir, name), buf);
    console.log("wrote samples/" + name);
  };

  w("valid.xlsx", await buildWorkbook());
  w(
    "missing_column.xlsx",
    await buildWorkbook({ guestHeaders: ["guest_id", "name", "vip"] }), // no email column -> E_MISSING_COLUMN
  );
  w(
    "bad_email.xlsx",
    await buildWorkbook({
      guests: SAMPLE_GUESTS.map((g, i) => (i === 1 ? { ...g, email: "rohan.mehta(at)example" } : i === 4 ? { ...g, email: "" } : i === 6 ? { ...g, email: "  SNEHA.IYER@Example.com " } : g)),
    }), // 200 with W_BAD_EMAIL x2 (listed as NO_REPLY, never emailed); stray whitespace/capitals are cleaned
  );
  w("no_host_email.xlsx", await buildWorkbook({ event: { ...SAMPLE_EVENT, host_email: "" } })); // E_BAD_HOST_EMAIL
  w("over_capacity.xlsx", await buildWorkbook({ event: { ...SAMPLE_EVENT, venue_capacity: 5 } })); // with replies.json -> waitlist
  w("empty.xlsx", await buildWorkbook({ guests: [] })); // E_EMPTY_GUESTS
  const good = await buildWorkbook();
  w("corrupt.xlsx", good.subarray(0, Math.floor(good.length / 3))); // truncated zip -> E_BAD_FORMAT
  w("replies.json", JSON.stringify(SAMPLE_REPLIES, null, 2) + "\n");
  w(
    "valid.csv",
    "﻿Guests\nguest_id,name,email,vip\n" +
      SAMPLE_GUESTS.map((g) => [g.guest_id, g.name, g.email, g.vip].join(",")).join("\n") +
      "\n\nEvent\nevent_id,event_name,venue_capacity,host_email,reminder_gap_minutes,rsvp_window_minutes\n" +
      Object.values(SAMPLE_EVENT).join(",") +
      "\n",
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
