import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const cli = "the command line and what a failed proof leaves to start from";

function shardRunner(t, file, source) {
  const root = mkdtempSync(join(tmpdir(), "selftest-shards-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(new URL("../package.json", import.meta.url), join(root, "package.json"));
  const path = join(root, "selftest", file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, source);
  return (command, expectedStatus = 0) => {
    const log = join(root, "ran");
    writeFileSync(log, "");
    const result = spawnSync(process.execPath, ["--run", command], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: dirname(process.execPath) },
    });
    assert.ifError(result.error);
    assert.equal(result.status, expectedStatus, command + "\n" + result.stdout + result.stderr);
    return readFileSync(log, "utf8").split("\n").filter(Boolean).sort();
  };
}

function checkShards(t, file, suite, groups, fallback) {
  const suites = [suite, "outside " + suite];
  const source = `
    import { appendFileSync } from "node:fs";
    import { describe, test } from "node:test";
    for (const parent of ${JSON.stringify(suites)}) {
      describe(parent, () => {
        for (const group of ${JSON.stringify([...groups.keys()])}) {
          const record = (kind) => () => appendFileSync("ran", [parent, group, kind].join(" / ") + "\\n");
          test(group, record("bare"));
          test(group + " check", record("flat"));
          describe(group, () => {
            test("check", record("direct"));
            describe("nested", () => test("check", record("nested")));
          });
        }
      });
    }
  `;
  const run = shardRunner(t, file, source);
  for (const command of new Set([...groups.values()].filter(Boolean))) {
    const expected = [];
    for (const parent of suites) {
      for (const [group, owner] of groups) {
        const id = parent + " / " + group + " / ";
        if (command === fallback) expected.push(id + "bare");
        const target = parent === suite ? owner : fallback;
        if (command === target) expected.push(id + "flat", id + "direct", id + "nested");
      }
    }
    assert.deepEqual(run(command), expected.sort(), command);
  }
}

test("the tool shards partition checks, leaving near matches and ungrouped tests to rest", (t) => {
  const shard = "each check catches its own kind of mistake in shard ";
  const rest = "selftest:tools:rest";
  const groups = new Map();
  for (const letter of "abcdef") groups.set(shard + letter, "selftest:tools:" + letter);
  groups.set(cli, "selftest:tools:cli");
  for (const other of ["A", "aa", "a-b", "g"]) groups.set(shard + other, rest);
  groups.set(cli + "s", rest);
  groups.set("other checks", rest);
  checkShards(t, "selftest.ts", "the tools", groups, rest);
});

test("each standalone example runs only its own checks", (t) => {
  const groups = new Map();
  for (const name of ["assistant", "dashboard", "everything-dev", "fullstack", "order", "python-llm", "rust-game"]) {
    groups.set("the " + name + " example", "selftest:examples:" + name);
    groups.set("the " + name + " examples", undefined);
  }
  checkShards(t, "selftests/examples.ts", "the standalone examples", groups);
});

test("the docs command requires a space after the exact suite name", (t) => {
  const groups = new Map([
    ["name what exists", "selftest:docs"],
    ["name what exists!", undefined],
    ["name what existed", undefined],
  ]);
  checkShards(t, "selftests/docs.ts", "the documents", groups);
});

test("a failing command line check fails its shard and leaves the rest unaffected", (t) => {
  const source = `
    import { appendFileSync } from "node:fs";
    import { describe, test } from "node:test";
    describe("the tools", () => {
      test("${cli} reports a failure", () => {
        appendFileSync("ran", "cli\\n");
        throw new Error("deliberate failure");
      });
      test("another check", () => appendFileSync("ran", "rest\\n"));
    });
  `;
  const run = shardRunner(t, "selftest.ts", source);
  assert.deepEqual(run("selftest:tools:cli", 1), ["cli"]);
  assert.deepEqual(run("selftest:tools:rest"), ["rest"]);
});
