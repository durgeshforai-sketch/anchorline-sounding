import { tick } from "../src/engine/tick.ts";
import { isLive, world } from "../src/world.ts";
if (!isLive()) { console.log("No paper account connected. Fill in .env first."); process.exit(1); }
console.dir(await tick(await world()), { depth: 6 });
