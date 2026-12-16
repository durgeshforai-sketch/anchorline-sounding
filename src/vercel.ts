import { getRequestListener } from "@hono/node-server";
import { app, setDefer } from "./app.tsx";

// Vercel stops a function once it has replied unless the remaining work is handed over like this.
setDefer((work) => {
  const holder = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined } | undefined>)[Symbol.for("@vercel/request-context")];
  holder?.get?.()?.waitUntil?.(work);
});
export default getRequestListener(app.fetch);
