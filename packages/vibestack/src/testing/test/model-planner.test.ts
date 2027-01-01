import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import type { Oracle } from "../../conformance.ts";
import { planModel, runModel, type ModelAdapter } from "../mbt.ts";

const events = [{ type: "a" }, { type: "b" }] as const;
type Input = (typeof events)[number];
type Table = Record<Input["type"], number>[];

function machine(table: Table): Oracle<number, Input> {
  return {
    initial: 0,
    enabled: (state, event) => table[state][event.type] !== -1,
    step: (state, event) => {
      const next = table[state][event.type];
      if (next === -1) throw new Error("planner executed a refused event");
      return next;
    },
    parseState: (raw) => typeof raw === "number" && Object.hasOwn(table, raw) ? raw : undefined,
    parseEvent: (raw) => events.find((event) => raw !== null && typeof raw === "object" && "type" in raw && raw.type === event.type),
  };
}

function reference(table: Table) {
  const distance = new Map<number, number>();
  const firstAccepted = new Map<string, number>();
  const refused = new Set<string>();
  const maximal: string[] = [];
  for (const word of ["", "a", "b", "aa", "ab", "ba", "bb"]) {
    const visited = new Set([0]);
    let state = 0;
    for (const letter of word) {
      state = letter === "a" ? table[state].a : table[state].b;
      if (state === -1 || visited.has(state)) break;
      visited.add(state);
    }
    if (visited.size !== word.length + 1) continue;
    distance.set(state, Math.min(word.length, distance.get(state) ?? Infinity));
    let extendable = false;
    for (const [type, next] of Object.entries(table[state])) {
      if (next === -1) refused.add(type);
      else {
        firstAccepted.set(type, Math.min(word.length, firstAccepted.get(type) ?? Infinity));
        if (!visited.has(next)) extendable = true;
      }
    }
    if (word && !extendable) maximal.push(word);
  }
  return { distance, firstAccepted, refused, maximal };
}

describe("model planning over all three-state, two-event partial machines", () => {
  it.each(["shortest", "simple", "transitions"] as const)("%s agrees with exhaustive word enumeration", (strategy) => {
    const checked = new Set<string>();
    for (let code = 0; code < 4 ** 6; code++) {
      const digit = (i: number) => Math.floor(code / 4 ** i) % 4 - 1;
      const table = [0, 1, 2].map((s) => ({ a: digit(2 * s), b: digit(2 * s + 1) }));
      const { distance, firstAccepted, refused, maximal } = reference(table);
      const plan = planModel(machine(table), events, "scalar", { strategy, stateKey: String });
      const label = JSON.stringify(table);
      assert.equal(plan.coverage.states, distance.size, label);
      assert.equal(plan.coverage.truncated, false, label);
      assert.equal(plan.coverage.paths, plan.paths.length, label);
      const reached = new Set([0]);
      const taken = new Set<string>();
      const denied = new Set<string>();
      const words: string[] = [];
      for (const path of plan.paths) {
        let state = 0;
        let word = "";
        assert.ok(path.steps.length > 0, label);
        assert.deepEqual(path.events, path.steps.map((s) => s.event), label);
        for (const step of path.steps) {
          const next = table[state][step.event.type];
          assert.equal(step.before, state, label);
          assert.equal(step.allowed, next !== -1, label);
          if (step.allowed) {
            state = next;
            word += step.event.type;
            taken.add(step.event.type);
            reached.add(state);
            if (strategy === "shortest") assert.equal(word.length, distance.get(state), label);
          } else {
            assert.equal(strategy, "transitions", label);
            denied.add(step.event.type);
          }
          assert.equal(step.after, state, label);
        }
        assert.equal(path.targetState, String(state), label);
        words.push(word);
      }
      assert.deepEqual(reached, new Set(distance.keys()), label);
      assert.deepEqual(plan.coverage.transitions, {
        total: 2, accepted: [...taken].sort(), refused: [...denied].sort(), uncovered: ["a", "b"].filter((t) => !taken.has(t)),
      }, label);
      for (const [i, word] of words.entries()) {
        assert.ok(!words.some((other, j) => i !== j && other.startsWith(word)), label);
      }
      if (strategy === "simple") assert.deepEqual(words.sort(), maximal.sort(), label);
      if (strategy === "transitions") {
        assert.deepEqual(taken, new Set(firstAccepted.keys()), label);
        assert.deepEqual(denied, refused, label);
        assert.equal(plan.prefixForTransition.size, firstAccepted.size, label);
        for (const [type, { prefix, event }] of plan.prefixForTransition) {
          assert.equal(event.type, type, label);
          assert.equal(prefix.length, firstAccepted.get(type), label);
          let state = 0;
          for (const step of [...prefix, event]) {
            state = table[state][step.type];
            assert.notEqual(state, -1, label);
          }
        }
      }
      checked.add(label);
    }
    expect(checked.size).toBe(4096);
  });
});

describe("bounded model plans", () => {
  const [a, b] = events;
  const chain = machine([{ a: 1, b: -1 }, { a: 2, b: -1 }, { a: -1, b: 0 }]);

  it("reaches exactly the depth bound even when the first two states share a guard mask", () => {
    for (const maxDepth of [0, 1, 2]) {
      const plan = planModel(chain, events, "scalar", { strategy: "shortest", maxDepth, predicates: { initial: (s) => s === 0 } });
      expect(plan.coverage.states).toBe(maxDepth + 1);
      expect(plan.paths.map((path) => path.events)).toEqual(maxDepth === 0 ? [] : [[a, a].slice(0, maxDepth)]);
    }
  });

  it("extends a capped search from valid seeds but stops a seed at its first refusal", () => {
    const options = { maxStates: 1, stateKey: String, includeRefusals: false };
    const stopped = planModel(chain, events, "scalar", { ...options, seedTraces: [[a, b, a, b]] });
    expect(stopped.coverage).toMatchObject({ truncated: true, states: 2, transitions: { uncovered: ["b"] } });
    expect(stopped.prefixForTransition.has("b")).toBe(false);
    const complete = planModel(chain, events, "scalar", { ...options, seedTraces: [[a, a, b]] });
    expect(complete.coverage).toMatchObject({ truncated: true, states: 3, transitions: { uncovered: [] } });
    expect(complete.prefixForTransition.get("b")).toEqual({ prefix: [a, a], event: b });
    expect(complete.paths.map((path) => path.events)).toEqual([[a, a, b]]);
  });

  it("counts only executable paths towards required coverage when the path budget cuts off a branch", async () => {
    const fork = machine([{ a: 1, b: 2 }, { a: -1, b: -1 }, { a: -1, b: -1 }]);
    const options = { events, stateKey: String, maxPaths: 1 };
    const plan = planModel(fork, events, "scalar", options);
    expect(plan.prefixForTransition.size).toBe(2);
    expect(plan.coverage).toMatchObject({ states: 3, paths: 1, truncated: true });
    const taken = plan.paths[0].steps.filter((step) => step.allowed).map((step) => step.event.type);
    expect(taken).toHaveLength(1);
    expect(plan.coverage.transitions).toEqual({
      total: 2, accepted: taken, refused: ["a", "b"], uncovered: taken[0] === "a" ? ["b"] : ["a"],
    });
    const calls: string[] = [];
    const adapter: ModelAdapter<number, Input, undefined, { state: number }> = {
      setup: () => { calls.push("setup"); return { state: 0 }; },
      events: {
        a: (_event, ctx) => { ctx.state = 1; },
        b: (_event, ctx) => { ctx.state = 2; },
      },
      assertState: (state, ctx) => { expect(ctx.state).toBe(state); },
      assertRefusal: (event, state) => { calls.push(`refused ${event.type} at ${state}`); },
    };
    await expect(runModel(fork, adapter, { ...options, assertCoverage: true })).rejects.toThrow(/uncovered transitions \(1\/2\)/);
    expect(calls).toEqual([]);
    const report = await runModel(fork, adapter, options);
    expect(report.coverage).toEqual(plan.coverage);
    const target = taken[0] === "a" ? 1 : 2;
    expect(calls).toEqual(["setup", `refused a at ${target}`, `refused b at ${target}`]);
  });
});
