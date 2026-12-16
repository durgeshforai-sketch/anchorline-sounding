// Bundles the whole site into one function plus static files, in the folder layout Vercel deploys as is.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const out = ".vercel/output", fn = `${out}/functions/index.func`;
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
await build({
  entryPoints: ["src/vercel.ts"], outfile: `${fn}/index.mjs`, bundle: true, platform: "node", format: "esm", target: "node24", minifySyntax: true, logLevel: "warning",
  banner: { js: `import { createRequire as __cr } from "node:module"; import { fileURLToPath as __fp } from "node:url"; import { dirname as __dn } from "node:path"; const require = __cr(import.meta.url), __filename = __fp(import.meta.url), __dirname = __dn(__filename);` },
});
const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2));
json(`${fn}/package.json`, { type: "module" });
json(`${fn}/.vc-config.json`, { runtime: "nodejs24.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 120 });
cpSync("public", `${out}/static`, { recursive: true });
json(`${out}/config.json`, { version: 3, routes: [
  { src: "/.*\\.woff2", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
  { handle: "filesystem" }, { src: "/.*", dest: "/index" },
] });
console.log("Built .vercel/output");
