import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { modelName, Reader, type Spend } from "../src/io/reader.ts";

const STORY = { ticker: "acme", event: "not_news", strength: 0.4, rumour: false, quote: "q", why: "w" };
const gemini = (content: string, finish_reason = "stop") => ({ choices: [{ finish_reason, message: { content } }], usage: { prompt_tokens: 1000, completion_tokens: 100, cost: 0.0024 } });

async function read(openRouter: boolean, status: number, answer: unknown) {
  let seen: { url?: string; auth?: string; body?: any } = {};
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    seen = { url: req.url, auth: req.headers.authorization, body: JSON.parse(raw) };
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
  }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const spent: Spend[] = [];
  const reader = new Reader({ key: "test-key", openRouter, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` }, openRouter ? "google/gemini-3.5-flash" : "claude-opus-5-5", async (s) => { spent.push(s); });
  try { return { out: await reader.story({ title: "t", publisher: "p", text: "x", tickers: [] }).catch((e: Error) => e), seen, spent }; } finally { server.close(); }
}

test("model ids become readable names", () => {
  assert.equal(modelName("google/gemini-3.5-flash"), "Gemini 3.5 Flash");
  assert.equal(modelName("claude-opus-5-5"), "Claude Opus 5.5");
});

test("Gemini reads an article through OpenRouter, at the reported cost", async () => {
  const { out, seen, spent } = await read(true, 200, gemini(JSON.stringify(STORY)));
  assert.ok(!(out instanceof Error), String(out));
  assert.equal((out as { ticker: string }).ticker, "ACME");
  assert.equal(seen.url, "/api/v1/chat/completions");
  assert.equal(seen.auth, "Bearer test-key");
  assert.equal(seen.body.model, "google/gemini-3.5-flash");
  assert.equal(seen.body.response_format.json_schema.strict, true);
  assert.equal(spent[0]!.usd, 0.0024);
});

test("a key that bills Google directly still has its cost counted", async () => {
  const usage = { prompt_tokens: 1000, completion_tokens: 100, cost: 0 }, good = gemini(JSON.stringify(STORY));
  assert.equal((await read(true, 200, { ...good, usage: { ...usage, cost_details: { upstream_inference_cost: 0.0031 } } })).spent[0]!.usd, 0.0031);
  assert.ok(Math.abs((await read(true, 200, { ...good, usage })).spent[0]!.usd - 0.0024) < 1e-9, "falls back to listed prices");
});

test("bad answers from OpenRouter are errors, so fixed patterns take over", async () => {
  for (const [status, answer, want] of [
    [401, { error: { message: "No auth credentials found" } }, /401.*No auth/],
    [402, { error: { message: "Insufficient credits" } }, /402.*Insufficient/],
    [200, { error: { message: "Provider is down" } }, /Provider is down/],
    [200, gemini('{"ticker":"AC', "length"), /stopped early: length/],
    [200, gemini(""), /empty answer/],
    [200, gemini(JSON.stringify({ ...STORY, event: "moon" })), /event/],
  ] as const) assert.match(String((await read(true, status, answer)).out), want);
});

test("Claude directly from Anthropic still works", async () => {
  const { out, seen, spent } = await read(false, 200, { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(STORY) }], usage: { input_tokens: 1000, output_tokens: 100 } });
  assert.ok(!(out instanceof Error), String(out));
  assert.equal(seen.url, "/v1/messages");
  assert.ok(Math.abs(spent[0]!.usd - 0.006) < 1e-9);
});
