import { describe, expect, it } from "vitest";
import { scanSpec } from "../../vibestack/src/scan.ts";
import { bodyOf, itemsOf, nodesOfOutline, outlineOf, textOf, type Item } from "../src/markdown.ts";

const FILE = "spec/shop.md";

const CHUNKS = [
  "Prose that mentions ## and ### inline.\n",
  "\n",
  "#### A detail, not a rule\n",
  "Caf\u00e9 \u2192 \u{1f6d2}  \n",
  "```quint\n## not a story\n### not a rule\n```\n",
  "```text\n### a sample\n```\n",
  "````quint\n```\n## still code\n```\n````\n",
];

function randomFrom(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

function generated(seed: number) {
  const pick = randomFrom(seed);
  const body = () => Array.from({ length: pick(5) }, () => CHUNKS[pick(CHUNKS.length)]).join("");
  const title = pick(3) ? `Shop ${seed}` : "";
  const outline = { title, body: body(), stories: [] as ReturnType<typeof outlineOf>["stories"], counter: 1 };
  const headings: [number, string][] = [];
  let text = (title ? `# ${title}\n` : "") + outline.body;
  let last: { body: string } = outline;
  const heading = (kind: string, line: string, node: { body: string }) => {
    headings.push([text.split("\n").length - 1, kind]);
    text += `${line}\n${node.body}`;
    last = node;
  };
  for (let s = 0, stories = pick(4); s < stories; s++) {
    const name = `Story: Visit ${s}`;
    const story: (typeof outline.stories)[number] = { id: outline.counter++, title: name, body: body(), origin: `${FILE}\0## ${name}`, rules: [] };
    outline.stories.push(story);
    heading("story", `## ${name}`, story);
    for (let r = 0, rules = pick(4); r < rules; r++) {
      const rule = { id: outline.counter++, title: `Bound ${r}`, body: body(), origin: `${FILE}\0${name} / Bound ${r}` };
      story.rules.push(rule);
      heading("rule", `### Bound ${r}`, rule);
    }
  }
  if (last.body && pick(2)) {
    last.body = last.body.slice(0, -1);
    text = text.slice(0, -1);
  }
  return { text, outline, headings };
}

// spec/outline.md, "Story: Group rules under stories"
describe('Markdown outlines (spec/outline.md, "Story: Group rules under stories")', () => {
  it("places every generated line under its heading and writes the same bytes back", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { text, outline, headings } = generated(seed);
      const at = `seed ${seed}: ${JSON.stringify(text)}`;
      const lines = scanSpec(text);
      expect(lines.map((line) => line.text), at).toEqual(text.split("\n"));
      expect(lines.flatMap(({ kind }, i) => (kind === "story" || kind === "rule" ? [[i, kind]] : [])), at).toEqual(headings);
      const parsed = outlineOf(FILE, text);
      expect(parsed, at).toEqual(outline);
      expect(textOf(parsed), at).toBe(text);
      expect(nodesOfOutline(FILE, parsed).map(({ id, parent }) => [id, parent]), at).toEqual(
        outline.stories.flatMap((s) => [[s.origin, undefined], ...s.rules.map((r) => [r.origin, s.origin])]),
      );
    }
  });

  it("holds rules before the first story in one story without a heading", () => {
    const parsed = outlineOf(FILE, "Intro\n### Loose\nx\n### Second\n## Story: Pay\n### Kept");
    expect([parsed.title, parsed.body, parsed.counter]).toEqual(["", "Intro\n", 6]);
    expect(parsed.stories.map((s) => [s.id, s.title, s.origin, s.rules.map((r) => [r.id, r.title, r.body])])).toEqual([
      [1, "", "", [[2, "Loose", "x\n"], [3, "Second", ""]]],
      [4, "Story: Pay", `${FILE}\0## Story: Pay`, [[5, "Kept", ""]]],
    ]);
  });

  it("keeps prose and code apart through every short sequence of items", () => {
    const alphabet: Item[] = [
      { quint: false, text: "One line." },
      { quint: false, text: "Before.\n\n```text\n### a sample\n```\n\nAfter." },
      { quint: true, text: "  val a = 1\n\n  val b = 2" },
      { quint: true, text: "// sample\n```\n## not a story\n````\n### not a rule" },
      { quint: true, text: " \n" },
    ];
    let sequences: Item[][] = [[]];
    for (let length = 0; length <= 3; length++) {
      for (const items of sequences) {
        const expected: Item[] = [];
        for (const item of items.filter((i) => i.text.trim())) {
          const previous = expected.at(-1);
          if (previous && !previous.quint && !item.quint) previous.text += `\n\n${item.text}`;
          else expected.push({ ...item });
        }
        const body = bodyOf(items);
        const at = JSON.stringify(items);
        expect(itemsOf(body), at).toEqual(expected);
        const { stories } = outlineOf(FILE, `# Shop\n\n## Story: Pay\n\n### Bound\n${body}## Story: Next\n`);
        expect(stories.map((s) => [s.title, s.rules.map((r) => r.body)]), at).toEqual([["Story: Pay", [body]], ["Story: Next", []]]);
      }
      sequences = sequences.flatMap((items) => alphabet.map((item) => [...items, item]));
    }
  });

  it("leaves an empty document empty and terminates a nonempty edited body once", () => {
    expect(textOf(outlineOf(FILE, ""), true)).toBe("");
    for (const ending of ["", "\n", "\n\n", "\n\n\n"]) {
      const text = "First line.  " + ending;
      const parsed = outlineOf(FILE, text);
      expect(textOf(parsed)).toBe(text);
      expect(textOf(parsed, true)).toBe("First line.  \n");
    }
  });

  // spec/outline.md, "Story: Shape the outline"
  it('separates headings once however stories are reordered (spec/outline.md, "Story: Shape the outline")', () => {
    const tidied = ["## Story: A\na", "## Story: B\nb\n\n### Bound\nlimit", "## Story: C\nc"];
    const parsed = outlineOf(FILE, "# Shop\nIntro\n## Story: A\na\n\n## Story: B\nb\n### Bound\nlimit\n## Story: C\nc");
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const text = textOf({ ...parsed, stories: order.map((i) => parsed.stories[i]) }, true);
      expect(text, order.join()).toBe(`${["# Shop\nIntro", ...order.map((i) => tidied[i])].join("\n\n")}\n`);
      expect(textOf(outlineOf(FILE, text), true), order.join()).toBe(text);
    }
  });
});
