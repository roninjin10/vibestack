// node --test tests/rust-inputs.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { rustIncludes } from "../packages/vibestack/src/testing/rust-lex.ts";

test("input discovery ignores comments and literals that look like include calls", () => {
  const source = `
    /* outer /* include!("nested.rs") */ include!("other.rs") */
    let example = r#"include_bytes!("sample.bin")"#;
    let data = include_bytes!("real.bin");
    // include_str!("notes.txt")
    include!("generated.rs");
  `;
  assert.deepEqual(rustIncludes(source), [
    { path: "real.bin", manifest: false, source: false },
    { path: "generated.rs", manifest: false, source: true },
  ]);
});

test("Cargo-relative inputs and dynamic inputs stay distinguishable for caching", () => {
  const source = `
    const BODY: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/data/body.txt"));
    include!(concat!(env!("OUT_DIR"), "/bindings.rs"));
  `;
  assert.deepEqual(rustIncludes(source), [
    { path: "data/body.txt", manifest: true, source: false },
    undefined,
  ]);
});
