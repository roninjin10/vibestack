import { expect, test } from "vitest";
import { cnFor } from "../src/lib/cn.ts";

const merge = cnFor({
  text: { body: "1rem" }, weight: { strong: "650" }, leading: { prose: "1.7" }, tracking: { caps: "0.08em" }, z: { overlay: "40" },
  rounded: { pill: "9999px" }, shadow: { card: "0 1px 2px" }, blur: { glass: "12px" }, animate: { blink: "blink 1s infinite" },
});
const cases: [string[], string][] = [
  [["font-bold", "font-strong"], "font-strong"],
  [["z-10", "z-overlay"], "z-overlay"],
  [["leading-6", "leading-prose"], "leading-prose"],
  [["tracking-tight", "tracking-caps"], "tracking-caps"],
  [["rounded-md", "rounded-pill"], "rounded-pill"],
  [["blur-sm", "blur-glass"], "blur-glass"],
  [["animate-spin", "animate-blink"], "animate-blink"],
  [["text-sm", "text-body"], "text-body"],
  [["text-body", "text-primary"], "text-body text-primary"],
  [["shadow-card", "shadow-primary"], "shadow-card shadow-primary"],
];

test("a token of a scale replaces Tailwind's own class of that scale, and a size never replaces a color", () => {
  for (const [inputs, merged] of cases) expect(merge(...inputs), inputs.join(" ")).toBe(merged);
});

test("default shadow names keep the fast twMerge path and resolve conflicts", () => {
  const fast = cnFor({ shadow: { sm: "0 1px 2px", md: "0 4px 12px", lg: "0 12px 32px" } });
  expect(fast("shadow-sm", "shadow-lg")).toBe("shadow-lg");
  expect(fast("shadow-md", "shadow-primary")).toBe("shadow-md shadow-primary");
});

test.each([
  { text: false, shadow: false },
  { text: true, shadow: false },
  { text: false, shadow: true },
  { text: true, shadow: true },
])("last utility wins per property and scope with text=$text and shadow=$shadow", ({ text, shadow }) => {
  const themed = cnFor({
    text: text ? { body: "1rem" } : {},
    shadow: shadow ? { card: "0 1px 2px" } : {},
  });
  const properties = {
    "text-xs": "fontSize",
    "text-body": text ? "fontSize" : "textColor",
    "text-primary": "textColor",
    "shadow-lg": "shadowSize",
    "shadow-card": shadow ? "shadowSize" : "shadowColor",
    "shadow-primary": "shadowColor",
  };
  const utilities = Object.entries(properties).flatMap(([name, property]) => [
    { slot: property, name },
    { slot: `hover:${property}`, name: `hover:${name}` },
    { slot: `hover:${property}!`, name: `hover:${name}!` },
  ]);

  for (const first of utilities) {
    for (const second of utilities) {
      for (const third of utilities) {
        const inputs = [first, second, third];
        const winners = inputs.filter(
          (item, index) => inputs.findLastIndex((other) => other.slot === item.slot) === index,
        );
        const names = inputs.map((item) => item.name);
        expect(themed(...names), names.join(" ")).toBe(winners.map((item) => item.name).join(" "));
      }
    }
  }
});

test.each([
  ["weight", "font", "semibold"],
  ["leading", "leading", "tight"],
  ["tracking", "tracking", "wide"],
  ["rounded", "rounded", "lg"],
  ["blur", "blur", "md"],
  ["animate", "animate", "pulse"],
  ["z", "z", "20"],
])("a theme extending only %s allows a scoped override back to a built-in value", (group, prefix, standard) => {
  const themed = cnFor({ [group]: { custom: "var(--custom)" } });
  const token = `${prefix}-custom`;
  const override = `focus:${prefix}-${standard}`;
  expect(themed(`focus:${token}`, token, override)).toBe(`${token} ${override}`);
});

test("conditional overrides merge across nested class lists and equivalent variant orders", () => {
  const base = ["text-body", "sm:hover:text-xs", "sm:hover:text-primary"];
  const overrides = (active: boolean) =>
    merge(base, [null, false, { "hover:sm:text-body": active, "hover:sm:text-muted": !active }]);
  expect(overrides(true)).toBe("text-body sm:hover:text-primary hover:sm:text-body");
  expect(overrides(false)).toBe("text-body sm:hover:text-xs hover:sm:text-muted");
});
