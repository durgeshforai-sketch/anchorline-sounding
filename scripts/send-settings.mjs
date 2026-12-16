// Copies the settings in .env to this project on Vercel (production only). Values are never printed.
// Add --preview to see the names without sending anything.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const LOCAL_ONLY = new Set(["TURSO_API_TOKEN", "SELF_TICK"]);
const settings = readFileSync(new URL("../.env", import.meta.url), "utf8").split(/\r?\n/)
  .map((l) => l.match(/^([A-Z_]+)=(.+)$/)).filter((m) => m && !LOCAL_ONLY.has(m[1])).map((m) => [m[1], m[2].trim()]);
const project = JSON.parse(readFileSync(new URL("../.vercel/project.json", import.meta.url), "utf8")).projectName;

console.log(`${settings.length} settings for ${project}, production:`);
let failed = 0;
for (const [name, value] of settings) {
  if (process.argv.includes("--preview")) { console.log(`  ${name}`); continue; }
  const r = spawnSync("vercel", ["env", "add", name, "production", "--sensitive", "--force", "--yes"], { input: value, encoding: "utf8", cwd: new URL("..", import.meta.url) });
  const ok = r.status === 0; if (!ok) failed++;
  console.log(`  ${ok ? "saved " : "FAILED"} ${name}${ok ? "" : `: ${(r.stderr || r.error?.message || "").replaceAll(value, "(hidden)").trim().split("\n").at(-1)}`}`);
}
if (!process.argv.includes("--preview")) console.log(failed ? `${failed} not saved.` : "All saved. Nothing changes on the live site until the next deploy.");
