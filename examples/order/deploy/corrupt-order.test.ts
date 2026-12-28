import path from "node:path";
import type { Providers } from "@alchemy.run/cloudflare/Providers";
import * as Workers from "@alchemy.run/cloudflare/Workers";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import { resolveStage, workerOnlyProviders } from "vibestack/alchemy";
import type { CorruptOrderBook } from "./corrupt-order.fixture.ts";

const stage = resolveStage({ mode: "test", cwd: path.resolve(import.meta.dirname, "..") }).stage;
const providers = await workerOnlyProviders<Providers>({ from: import.meta.url });
const shopper = crypto.randomUUID();

const corruptOrders = Alchemy.Stack(
  "CorruptOrderTest",
  { providers, state: Alchemy.localState() },
  Effect.gen(function* () {
    const worker = yield* Workers.Worker("CorruptOrders", {
      main: "./deploy/corrupt-order.fixture.ts",
      workersDev: true,
      env: {
        ORDER_BOOK: Workers.DurableObject<CorruptOrderBook>("CorruptOrderBook", { className: "CorruptOrderBook" }),
        SENDER_TOKENS: JSON.stringify({ [shopper]: "Shopper" }),
      },
    });
    return { url: worker.url.as<string>() };
  }),
);

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({ providers, dev: true, sidecar: false, stage });
const stack = beforeAll(deploy(corruptOrders));
afterAll(destroy(corruptOrders));

// spec/index.md, "Story: Reach the shop over HTTP"
test(
  "reports corrupt order rows across Durable Object RPC on read and write",
  Effect.gen(function* () {
    const { url } = yield* stack;
    expect(url).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1):/);
    const target = `${url.replace(/\/$/, "")}/api/orders/corrupt`;
    const expected = { ok: false, error: "corrupt persisted state" };
    const read = yield* HttpClient.get(target);
    expect(read.status).toBe(500);
    expect(yield* read.json).toEqual(expected);
    const write = yield* HttpClient.post(`${target}/addItem`, {
      body: HttpBody.jsonUnsafe({ qty: 1 }),
      headers: { authorization: `Bearer ${shopper}` },
    });
    expect(write.status).toBe(500);
    expect(yield* write.json).toEqual(expected);
  }),
);
