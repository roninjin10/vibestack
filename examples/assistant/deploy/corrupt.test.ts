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
import type { CorruptAssistantDO } from "./corrupt.fixture.ts";

const stage = resolveStage({ mode: "test", cwd: path.resolve(import.meta.dirname, "..") }).stage;
const providers = await workerOnlyProviders<Providers>({ from: import.meta.url });
const person = crypto.randomUUID();
const corruptStack = Alchemy.Stack(
  "AssistantCorruptStateTest",
  { providers, state: Alchemy.localState() },
  Effect.gen(function* () {
    const worker = yield* Workers.Worker("CorruptAssistant", {
      main: "./deploy/corrupt.fixture.ts",
      workersDev: true,
      env: {
        ASSISTANT: Workers.DurableObject<CorruptAssistantDO>("CorruptAssistantDO", { className: "CorruptAssistantDO" }),
        SENDER_TOKENS: JSON.stringify({ [person]: "Person" }),
      },
    });
    return { url: worker.url.as<string>() };
  }),
);

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({ providers, dev: true, sidecar: false, stage });
const stack = beforeAll(deploy(corruptStack));
afterAll(destroy(corruptStack));

// spec/assistant.md, "Story: Survive a restart"
test(
  "reports corrupt assistant state across Durable Object RPC on reads and writes",
  Effect.gen(function* () {
    const { url } = yield* stack;
    expect(url).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1):/);
    const base = url.replace(/\/$/, "");
    const headers = { authorization: `Bearer ${person}` };
    for (const request of [
      HttpClient.get(`${base}/api/state`, { headers }),
      HttpClient.post(`${base}/api/hear`, { headers, body: HttpBody.jsonUnsafe({ said: "begin" }) }),
      HttpClient.get(`${base}/api/state`, { headers }),
    ]) {
      const response = yield* request;
      expect(response.status).toBe(500);
      expect(yield* response.json).toEqual({ ok: false, error: "corrupt persisted state" });
    }
  }),
);
