import { test } from "node:test";
import assert from "node:assert/strict";
import { isLive, world } from "../src/world.ts";

test("keys alone never make the pilot live; only GO_LIVE=yes does", async () => {
  Object.assign(process.env, { ALPACA_KEY_ID: "k", ALPACA_SECRET_KEY: "s", DATABASE_URL: "libsql://must-not-be-opened.invalid", GMAIL_ADDRESS: "a@b", GMAIL_APP_PASSWORD: "p" });
  for (const v of [undefined, "", "no", "true", "1"]) { if (v === undefined) delete process.env.GO_LIVE; else process.env.GO_LIVE = v; assert.equal(isLive(), false, String(v)); }
  const w = await world();
  assert.equal(w.config.rehearsal, true); assert.equal(w.broker.kind, "rehearsal"); assert.equal(w.mailbox?.address, "pilot@anchorline.example");
  process.env.GO_LIVE = "yes"; assert.equal(isLive(), true);
});
