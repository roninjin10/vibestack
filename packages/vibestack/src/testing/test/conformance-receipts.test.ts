import assert from "node:assert/strict";
import { describe, expect, expectTypeOf, it } from "vitest";
import { check, departure, receiptProblem, replay, type Driver, type Filed, type Found, type Oracle } from "../../conformance.ts";
import { fileDebt, fileReceipt, prove, type Accepted, type Receipt } from "../../machine.ts";

type Notice = { type: "publish"; id: number };
type State = { online: boolean };
const first: Notice = { type: "publish", id: 1 };
const second: Notice = { type: "publish", id: 2 };
const oracle: Oracle<State, Notice> = {
  initial: { online: true },
  enabled: (state) => state.online,
  step: (state, event) => ({ state, out: state.online ? [event.id] : [] }),
  parseEvent: (raw) => raw && typeof raw === "object" && "type" in raw && raw.type === "publish"
    && "id" in raw && typeof raw.id === "number" ? { type: "publish", id: raw.id } : undefined,
  parseState: (raw) => raw && typeof raw === "object" && "online" in raw && typeof raw.online === "boolean"
    ? { online: raw.online } : undefined,
};
const found: Found<Notice> = {
  spec: "feed", source: "feed", sender: false, events: [first, second], journeys: [],
  shape: "scalar", outputShape: { list: "scalar" },
};

function receipts() {
  const state = { online: true };
  const before = prove("feed", state, first);
  const after = prove("feed", before, second);
  const other = prove("archive", state, first);
  const write = fileReceipt("feed", "write", before);
  const debt = fileDebt("feed", "metrics");
  return {
    w: write,
    n: fileReceipt("feed", "notify", before),
    d: debt,
    s: fileReceipt("feed", "write", after),
    f: fileReceipt("archive", "write", other),
    x: fileDebt("archive", "metrics"),
    m: { ...write, step: "remove" },
    i: { ...debt, event: first },
  };
}

describe("receipts for accepted and refused transitions", () => {
  it("binds a proof to its original machine and object even after reusing the same state", () => {
    const state = Object.freeze({ online: true });
    const proof = prove("feed", state, first);
    const reused = prove("archive", state, second);
    expect(proof).toBe(state);
    expect(reused).not.toBe(proof);
    expect(reused).toEqual(state);
    const copied = { ...proof };
    expectTypeOf(copied).not.toExtend<Accepted<"feed", Notice>>();
    expectTypeOf(proof).not.toExtend<Accepted<"archive", Notice>>();
    const receipt = fileReceipt("feed", "write", proof);
    expectTypeOf(receipt).toEqualTypeOf<Receipt<"feed", "write", "publish">>();
    expect(receipt.event).toEqual(first);
    expect(fileReceipt("archive", "write", reused).event).toEqual(second);
    expect(() => fileReceipt(found.spec, "write", reused)).toThrow(TypeError);
  });

  it("matches the allowed receipt sequences of length zero through three, ignoring only local debts", () => {
    const alphabet = receipts();
    const contracts = [
      { files: undefined, valid: /^[wn]*$/ },
      { files: [], valid: /^$/ },
      { files: ["write"], valid: /^w$/ },
      { files: ["write", "notify"], valid: /^(wn|nw)$/ },
    ];
    let cases = 0;
    const check = (word: string, items: unknown[]) => {
      const effects = word.replaceAll("d", "");
      for (const allowed of [false, true]) {
        for (const { files, valid } of contracts) {
          const problem = receiptProblem(oracle, found, first, allowed, items, files);
          const expected = allowed ? valid.test(effects) : effects === "";
          assert.equal(problem === undefined, expected, JSON.stringify({ word, allowed, files, problem }));
          cases++;
        }
      }
      if (word.length < 3) {
        for (const [letter, receipt] of Object.entries(alphabet)) check(word + letter, [...items, receipt]);
      }
    };
    check("", []);
    expect(cases).toBe(4680);
  });

  it("retains each event across unchanged states and reports the first bad receipt in a recorded trace", () => {
    const { w, s, d } = receipts();
    expect([w.event, s.event]).toEqual([first, second]);
    const start = { event: first, state: { online: true }, out: [1], receipts: [w] };
    const next = { event: second, state: { online: true }, out: [2], receipts: [s, d] };
    const offline = { state: { online: false } };
    const refused = { event: first, state: { online: false }, out: [], receipts: [d] };
    expect(departure(oracle, found, [start, next, offline, refused])).toBeUndefined();
    expect(departure(oracle, found, [start, { ...next, receipts: [w] }, { ...offline, out: [3] }]))
      .toEqual({ line: 2, why: expect.stringContaining("not for the event the spec accepted") });
    expect(departure(oracle, found, [start, next, offline, { ...refused, receipts: [d, w] }]))
      .toEqual({ line: 4, why: expect.stringContaining("event the spec refuses") });
  });

  it("enforces the same effect contract on generated paths and replay, without counting debt as a required effect", async () => {
    const state = { online: true };
    let filed: Filed[] = [];
    let out: number[] = [];
    const driver: Driver<Notice, State> = {
      reset: () => { filed = []; out = []; },
      dispatch: (_key, event) => {
        const proof = prove("feed", state, event);
        filed = [fileReceipt("feed", "write", proof), fileDebt("feed", "notify")];
        out = [event.id];
        return "accepted";
      },
      observe: () => state,
      observeOutput: () => out,
      observeReceipts: () => filed,
    };
    const options = { walks: 0, keys: ["a"], receipts: { publish: ["write"] } };
    await expect(check(oracle, found, driver, options)).resolves.toMatchObject({ plans: 1, receipts: 2, effects: "checked" });
    const required = { ...options, receipts: { publish: ["notify", "write"] } };
    const missing = /filed receipts of \["write"\].*files \["notify","write"\]/;
    await expect(check(oracle, found, driver, required)).rejects.toThrow(missing);
    await expect(replay(oracle, found, driver, [["a", second]], required)).rejects.toThrow(missing);
  });
});
