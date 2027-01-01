import { expect, it } from "vitest";
import { edits, nodeId, ruleKey } from "../src/markdown.ts";

function* words(prefix = ""): Generator<string> {
  yield prefix;
  if (prefix.length < 4) {
    for (const letter of "ABC") yield* words(prefix + letter);
  }
}

function subsequences(word: string) {
  let parts = [""];
  for (const letter of word) parts = [...parts, ...parts.map((part) => part + letter)];
  return new Set(parts);
}

// spec/index.md, "Story: Edit, then publish"
it("replays both sides of every short diff at the right offsets with the fewest insertions and deletions", () => {
  const inputs = Array.from(words(), (word) => ({ word, parts: subsequences(word) }));
  expect(inputs).toHaveLength(121);
  for (const before of inputs) {
    for (const after of inputs) {
      const common = [...before.parts].filter((part) => after.parts.has(part));
      const longest = Math.max(...common.map((part) => part.length));
      const diff = edits([...before.word], [...after.word]);
      const left: string[] = [];
      const right: string[] = [];
      const expectedOffsets: string[] = [];
      for (const { op, item } of diff) {
        expectedOffsets.push(`${left.length}:${right.length}`);
        if (op === " " || op === "-") left.push(item);
        if (op === " " || op === "+") right.push(item);
      }
      const offsets = diff.map(({ at }) => at);
      const changes = diff.filter(({ op }) => op !== " ").length;
      expect({ left, right, offsets, changes }, `${before.word} → ${after.word}`).toEqual({
        left: [...before.word],
        right: [...after.word],
        offsets: expectedOffsets,
        changes: before.word.length + after.word.length - 2 * longest,
      });
    }
  }
});

// spec/index.md, "Story: Edit, then publish"
it("distinguishes a new final newline from a change to the preceding line", () => {
  const before = "## Story: Pay\n\nCafé  ".split("\n");
  const after = "## Story: Pay\n\nCafé  \n".split("\n");
  expect(edits(before, after)).toEqual([
    { op: " ", item: "## Story: Pay", at: "0:0" },
    { op: " ", item: "", at: "1:1" },
    { op: " ", item: "Café  ", at: "2:2" },
    { op: "+", item: "", at: "3:3" },
  ]);
});

// spec/outline.md, "Story: Group rules under stories"
it("identifies just the moved rule among siblings with the same story prefix", () => {
  const [pay, refund, close] = ["Pay", "Refund", "Close"].map((heading) => nodeId("spec/shop.md", ruleKey("Story: Shop", heading)));
  expect(edits([pay, refund, close], [refund, close, pay])).toEqual([
    { op: "-", item: pay, at: "0:0" },
    { op: " ", item: refund, at: "1:0" },
    { op: " ", item: close, at: "2:1" },
    { op: "+", item: pay, at: "3:2" },
  ]);
});
