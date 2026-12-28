import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { createNewSpec, runCiCommand } from "../../commands.ts";
import { cacheDirectory } from "../../config.ts";

it("transfers a restored simulation aggregate only when it was rewritten", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "simulation-delta-test-"));
  try {
    fs.writeFileSync(path.join(root, "package.json"), '{"name":"fixture","type":"module"}\n');
    createNewSpec(root, "index", { badSpecName: () => undefined, specFiles: () => [], specName: (file) => file });
    const cache = cacheDirectory(root);
    const rewritten = `simulate-${"a".repeat(24)}.json.zst`;
    const untouched = `simulate-${"b".repeat(24)}.json.zst`;
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, rewritten), "before");
    fs.writeFileSync(path.join(cache, untouched), "same");
    const output = path.join(root, "github-output");
    const args = ["precompute-simulations", "--shard", "1", "--shards", "1", "--out", path.join(root, "out"), "--github-output", output];

    const status = await runCiCommand(root, args, () => {
      fs.writeFileSync(path.join(cache, rewritten), "after the rewrite");
      return Promise.resolve({ results: [] });
    });

    expect(status).toBe(0);
    const transfer = /^directory=(.+)$/m.exec(fs.readFileSync(output, "utf8"))?.[1];
    expect(transfer).toBeDefined();
    expect(fs.readdirSync(transfer!)).toEqual([rewritten]);
    expect(fs.readFileSync(path.join(transfer!, rewritten), "utf8")).toBe("after the rewrite");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
