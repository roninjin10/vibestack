// spec/counter/index.md, "The counter value is never negative"
import { always, eventually } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";
export * from "@antithesishq/bombadil/browser/defaults";

// spec/counter/index.md, "Story: Manage verified plugin counter"
const journeyBound = extract(({ document }) => {
  const root = document.getElementById("root");
  if (!root || root.childElementCount === 0) return true;
  const main = root.querySelector("main");
  return main?.getAttribute("data-story") === 'spec/counter/index.md, "Story: Manage verified plugin counter"' && main.getAttribute("data-quint") === "increment";
});

export const journeyMatchesTheModel = always(() => journeyBound.current);

const counterReading = extract(({ document }) => {
  const main = document.querySelector("#root main");
  const value = main?.querySelector('output[aria-label="Counter Value"]')?.textContent?.trim() ?? "";
  const totalUpdates = main?.querySelector('output[aria-label="Total Updates"]')?.textContent?.trim() ?? "";
  return { value, totalUpdates };
});

export const counterReadingsAppear = always(
  eventually(() => counterReading.current.value !== "" && counterReading.current.totalUpdates !== "").within(3, "seconds"),
);

function nonNegativeWhenPresent(text: string): boolean {
  if (text === "") return true;
  const value = Number(text);
  return Number.isInteger(value) && value >= 0;
}

export const counterIsNeverNegative = always(() => nonNegativeWhenPresent(counterReading.current.value));

// spec/counter/index.md, "Total updates are never negative and increase monotonically across every transition"
export const totalUpdatesIsNeverNegative = always(() => nonNegativeWhenPresent(counterReading.current.totalUpdates));
