import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

function budget(t, assets) {
  const root = mkdtempSync(join(tmpdir(), "frontend-budget-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "bench"));
  copyFileSync(new URL("../bench/frontend.mjs", import.meta.url), join(root, "bench/frontend.mjs"));
  for (const [file, content] of Object.entries(assets)) {
    const path = join(root, "apps/site/dist", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  const result = spawnSync(process.execPath, ["--experimental-vm-modules", "bench/frontend.mjs"], { cwd: root, encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

test("the budget parses modules without executing them and compresses included files separately", (t) => {
  const assets = {
    "index.html": "<main></main>",
    "main.js": "throw Error('must not run')",
    "lazy/part.mjs": "export const part = 42",
    "style.css": "body {}",
    "core.wasm": Buffer.from([0, 97, 115, 109]),
    "lazy/view.css": "a {}",
  };
  const result = budget(t, { ...assets, "index.js.map": "ignored", "img.png": "ignored", "font.woff": "ignored" });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  const sizes = Object.entries(assets).map(([path, bytes]) => ({
    path: "apps/site/dist/" + path,
    gzip: gzipSync(bytes, { level: 6 }).length,
  }));
  assert.equal(report.files, sizes.length);
  assert.equal(report.scripts, 2);
  assert.equal(report.totals.rawBytes, Object.values(assets).reduce((n, bytes) => n + Buffer.byteLength(bytes), 0));
  assert.equal(report.totals.gzipBytes, sizes.reduce((n, file) => n + file.gzip, 0));
  assert.deepEqual(report.largest, sizes.sort((a, b) => b.gzip - a.gzip || a.path.localeCompare(b.path)).slice(0, 5));
  assert.equal(report.samples.length, 5);
  assert.equal(report.totals.parseCpuMs, report.samples.sort((a, b) => a - b)[2]);
  assert.deepEqual(report.limits, { rawBytes: 1474560, gzipBytes: 342528, parseCpuMs: 66 });
});

test("missing or invalid scripts and a one-byte budget overrun fail the build", (t) => {
  for (const [assets, message] of [
    [{ "index.html": "" }, /No JavaScript/],
    [{ "invalid.js": "export const =" }, /SyntaxError/],
    [{ "app.js": "1", "big.css": Buffer.alloc(1474560) }, /rawBytes exceeds the frontend budget by 1 /],
  ]) {
    const result = budget(t, assets);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});
