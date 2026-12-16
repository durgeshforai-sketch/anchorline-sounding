import { tick } from "../src/engine/tick.ts";
import { isLive, world } from "../src/world.ts";
if (!isLive()) { console.log("Not live. This needs the Alpaca keys and GO_LIVE=yes in .env."); process.exit(1); }
console.dir(await tick(await world()), { depth: 6 });
