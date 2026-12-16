import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { app } from "./app.tsx";
import { tick } from "./engine/tick.ts";
import { isLive, world } from "./world.ts";

const site = new Hono().use("*", serveStatic({ root: "./public" })).route("/", app);
site.notFound((c) => app.fetch(c.req.raw));
const port = Number(process.env.PORT ?? 4180);
serve({ fetch: site.fetch, port }, () => console.log(`Anchorline pilot at http://localhost:${port} (${isLive() ? "LIVE paper account" : "rehearsal"})`));
// On a machine that stays on, this is the whole system: no outside scheduler is needed.
if (isLive() && process.env.SELF_TICK === "1") { const run = async () => { try { await tick(await world()); } catch (e) { console.error(e); } }; void run(); setInterval(run, 60_000); }
