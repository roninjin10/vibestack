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
import type { CorruptTrackerDO } from "./corrupt.fixture.ts";

const stage = resolveStage({ mode: "test", cwd: path.resolve(import.meta.dirname, "..") }).stage;
const providers = await workerOnlyProviders<Providers>({ from: import.meta.url });
const fixtureToken = crypto.randomUUID();
const corruptStack = Alchemy.Stack(
  "DashboardCorruptStateTest",
  { providers, state: Alchemy.localState() },
  Effect.gen(function* () {
    const worker = yield* Workers.Worker("CorruptDashboard", {
      main: "./deploy/corrupt.fixture.ts",
      workersDev: true,
      env: {
        TRACKER: Workers.DurableObject<CorruptTrackerDO>("CorruptTrackerDO", { className: "CorruptTrackerDO" }),
        SENDER_TOKENS: JSON.stringify({ [fixtureToken]: "ana" }),
      },
    });
    return { url: worker.url.as<string>() };
  }),
);

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({ providers, dev: true, sidecar: false, stage });
const corruptRoom = beforeAll(deploy(corruptStack));
afterAll(destroy(corruptStack));

// spec/tracker.md, "Story: Edit through the dashboard"; spec/kernel.md, "Story: A list page never comes up empty"
test(
  "reports corrupt persisted state across Durable Object RPC on reads and writes in local workerd",
  Effect.gen(function* () {
    const { url } = yield* corruptRoom;
    expect(url).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1):/);
    const base = url.replace(/\/$/, "");
    const headers = { authorization: `Bearer ${fixtureToken}` };
    const stamp = Math.floor(Date.now() / 1000);
    for (const request of [
      HttpClient.get(`${base}/api/state`, { headers }),
      HttpClient.get(`${base}/api/chat/tasks?stamp=${stamp}`, { headers }),
      HttpClient.post(`${base}/api/events`, { headers, body: HttpBody.jsonUnsafe({ event: { type: "create" } }) }),
      HttpClient.get(`${base}/api/state`, { headers }),
    ]) {
      const response = yield* request;
      expect(response.status).toBe(500);
      expect(yield* response.json).toEqual({ ok: false, error: "corrupt persisted state" });
    }
  }),
);
