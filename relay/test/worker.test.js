import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import worker from "../worker.js";

const BOT = "U" + "f".repeat(32);
const env = {
  ROUTES: JSON.stringify({ [BOT]: { repo: "learner/stock", token: "GH_TOKEN_LEARNER" } }),
  GH_TOKEN_LEARNER: "github-test-token",
};
let calls;
let pending;
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls = [];
  pending = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

function line(body, headers = { "x-line-signature": "c2lnbmF0dXJl" }) {
  return new Request("https://relay.example/", { method: "POST", headers, body });
}

async function send(request, environment = env) {
  const response = await worker.fetch(request, environment, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  return response;
}

test("forwards the exact raw bytes and signature to the learner's workflow", async () => {
  // Re-serialising this body would turn \u3042 into あ and break LINE's signature.
  const raw = `{"destination":"${BOT}","events":[{"type":"message","message":{"type":"text","text":"台積電\\u3042"}}]}`;
  const response = await send(line(raw));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.github.com/repos/learner/stock/actions/workflows/line-ask.yml/dispatches");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer github-test-token");
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.ref, "main");
  assert.equal(sent.inputs.signature, "c2lnbmF0dXJl");
  assert.deepEqual(Buffer.from(sent.inputs.body, "base64"), Buffer.from(raw, "utf8"));
});

test("LINE's verify request with no events gets 200 and starts nothing", async () => {
  const response = await send(line(`{"destination":"${BOT}","events":[]}`));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 0);
});

test("unknown bot is acknowledged but not forwarded", async () => {
  const other = "U" + "0".repeat(32);
  const response = await send(line(`{"destination":"${other}","events":[{"type":"message"}]}`));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 0);
});

test("route can name its own workflow file and branch", async () => {
  const routes = { [BOT]: { repo: "learner/stock", token: "GH_TOKEN_LEARNER", workflow: "ask.yml", ref: "dev" } };
  await send(line(`{"destination":"${BOT}","events":[{"type":"message"}]}`), { ...env, ROUTES: JSON.stringify(routes) });
  assert.match(calls[0].url, /\/workflows\/ask\.yml\/dispatches$/);
  assert.equal(JSON.parse(calls[0].init.body).ref, "dev");
});

test("rejects requests LINE would never send", async () => {
  const get = await send(new Request("https://relay.example/", { method: "GET" }));
  assert.equal(get.status, 405);
  const unsigned = await send(line(`{"destination":"${BOT}","events":[{}]}`, {}));
  assert.equal(unsigned.status, 400);
  const broken = await send(line("{not json"));
  assert.equal(broken.status, 400);
  // GitHub allows 65,535 characters of inputs; base64 makes the body a third larger.
  const huge = await send(line(`{"destination":"${BOT}","events":[{"x":"${"a".repeat(48_000)}"}]}`));
  assert.equal(huge.status, 413);
  assert.equal(calls.length, 0);
});

test("a failed dispatch still answers LINE with 200", async () => {
  globalThis.fetch = async () => new Response("Bad credentials", { status: 401 });
  const response = await send(line(`{"destination":"${BOT}","events":[{"type":"message"}]}`));
  assert.equal(response.status, 200);
});
