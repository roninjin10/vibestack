import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createR2BucketClient, resolveStage, verifyDeploymentEndpoints, type EndpointCheck, type R2BucketConfig } from "../../alchemy.ts";

type Fetch = (url: unknown, init?: RequestInit) => Promise<Response>;

const configs: Record<"s3" | "api", (fetch: Fetch) => R2BucketConfig> = {
  s3: (fetch) => ({ kind: "s3", accountId: "account", bucket: "bucket", accessKeyId: "id", secretAccessKey: "key", maxRetries: 1, fetch }),
  api: (fetch) => ({ kind: "api", accountId: "account", bucket: "bucket", apiToken: "token", maxRetries: 1, fetch }),
};

function bucket(kind: "s3" | "api", version: string | undefined, firstReply: (commit: () => void) => Response) {
  let current = version;
  let calls = 0;
  const handle = (init?: RequestInit): Response => {
    const headers = new Headers(init?.headers);
    const ifMatch = headers.get("if-match");
    const refused = (ifMatch !== null && ifMatch !== current) || (headers.get("if-none-match") === "*" && current !== undefined);
    if (refused) return new Response(null, { status: 412 });
    const commit = () => { current = "v2"; };
    calls += 1;
    if (calls === 1) return firstReply(commit);
    commit();
    return new Response(null, { status: 200, headers: { etag: "v2" } });
  };
  // A lost response throws inside the executor, which rejects the promise.
  return createR2BucketClient(configs[kind]((_url, init) => new Promise((resolve) => { resolve(handle(init)); })));
}

const lost = (commit: () => void): Response => { commit(); throw new TypeError("connection reset"); };
const unavailable = (commit: () => void): Response => { commit(); return new Response(null, { status: 503 }); };

describe.each(["s3", "api"] as const)("conditional R2 writes through %s", (kind) => {
  for (const { name, condition, version, reply } of [
    { name: "if-match, lost response", condition: { ifVersion: "v1" }, version: "v1", reply: lost },
    { name: "if-match, HTTP 503", condition: { ifVersion: "v1" }, version: "v1", reply: unavailable },
    { name: "if-none-match, HTTP 503", condition: { ifAbsent: true }, version: undefined, reply: unavailable },
  ] as const) {
    it(`rejects rather than reporting a conflict: ${name}`, async () => {
      await expect(bucket(kind, version, reply).write("state.json", "{}", condition)).rejects.toThrow("unknown outcome");
    });
  }

  it("still reports a conflict when the earlier attempt was only rate limited", async () => {
    const client = bucket(kind, "v1", (commit) => { commit(); return new Response(null, { status: 429 }); });
    expect(await client.write("state.json", "{}", { ifVersion: "v1" })).toBeUndefined();
  });

  it("still retries a conditional write that was not applied", async () => {
    const client = bucket(kind, "v1", () => new Response(null, { status: 503 }));
    expect(await client.write("state.json", "{}", { ifVersion: "v1" })).toBe("v2");
  });
});

function probe(check: Omit<EndpointCheck, "path">, replies: (() => Response)[], commitSha?: string) {
  let next = 0;
  return verifyDeploymentEndpoints("https://app.example", [{ path: "/version", ...check }], {
    commitSha,
    fetch: () => Promise.resolve(replies[Math.min(next++, replies.length - 1)]!()),
    sleep: async () => {},
    throwOnFailure: false,
  });
}

const version = (commitSha: string, value: number) => () => Response.json({ commitSha, version: value });
const isVersion2 = (parsed: unknown) => (parsed as { version: number }).version === 2;

describe("deployment probes", () => {
  it("retries a stale commit before judging its JSON", async () => {
    const receipt = await probe({ expectJson: isVersion2 }, [version("old", 1), version("new", 2)], "new");
    expect(receipt.probes[0]).toMatchObject({ ok: true, attempts: 2 });
  });

  it("retries a stale commit before judging its headers and body", async () => {
    const reply = (sha: string, text: string) => () => new Response(text, { headers: { "x-commit-sha": sha, "x-release": text } });
    for (const check of [{ bodyIncludes: ["fresh"] }, { expectedHeaders: { "x-release": "fresh" } }]) {
      const receipt = await probe({ ...check, expectedCommitSha: "new" }, [reply("old", "stale"), reply("new", "fresh")]);
      expect(receipt.probes[0]).toMatchObject({ ok: true, attempts: 2 });
    }
  });

  it("does not retry a failed predicate on the expected commit", async () => {
    const receipt = await probe({ expectJson: isVersion2 }, [version("new", 1)], "new");
    expect(receipt.probes[0]).toMatchObject({ ok: false, attempts: 1 });
  });

  it("accepts a HEAD response that names its commit in a header", async () => {
    const headers = { "content-type": "application/json", "x-commit-sha": "abc1234" };
    const receipt = await probe({ method: "HEAD", expectedCommitSha: "abc1234" }, [() => new Response(null, { headers })]);
    expect(receipt.probes[0]).toMatchObject({ ok: true, attempts: 1 });
  });
});

describe("default stages", () => {
  it("keeps long worktree names apart and re-parses them unchanged", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "alchemy-stage-"));
    const env = { USER: "alice" };
    try {
      const directory = (name: string) => {
        const cwd = path.join(root, name);
        fs.mkdirSync(path.join(cwd, ".git"), { recursive: true });
        return cwd;
      };
      const a = directory("vibestack-feature-checkout-a");
      const b = directory("vibestack-feature-checkout-b");
      for (const mode of ["dev", "test"] as const) {
        const stage = resolveStage({ cwd: a, env, mode }).stage;
        expect(stage).not.toBe(resolveStage({ cwd: b, env, mode }).stage);
        expect(resolveStage({ cwd: b, env, stage }).stage).toBe(stage);
      }
      expect(resolveStage({ cwd: directory("short-name"), env }).stage).toBe("dev_alice_short-name");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
