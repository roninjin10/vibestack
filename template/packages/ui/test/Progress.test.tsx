// @vitest-environment happy-dom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test } from "vitest";
import { Progress, type ProgressProps } from "../src/components/Progress.tsx";

function mountProgress() {
  const host = document.createElement("div");
  const root = createRoot(host);
  onTestFinished(() => root.unmount());

  return (props: ProgressProps) => {
    flushSync(() => root.render(<Progress aria-label="Upload" {...props} />));
    const bar = host.querySelector('[role="progressbar"][aria-label="Upload"]');
    const indicator = bar?.firstElementChild;
    if (!bar || !(indicator instanceof HTMLElement)) throw new Error("Missing upload progress indicator");
    return {
      min: bar.getAttribute("aria-valuemin"),
      max: bar.getAttribute("aria-valuemax"),
      now: bar.getAttribute("aria-valuenow"),
      text: bar.getAttribute("aria-valuetext"),
      transform: indicator.style.transform,
      pulsing: indicator.classList.contains("animate-pulse"),
    };
  };
}

test("the announced value and visible fill count the same completed quarter units", () => {
  const render = mountProgress();
  for (let capacity = 1; capacity <= 16; capacity++) {
    const units = Array.from({ length: capacity }, (_, index) => index + 1);
    for (let requested = -4; requested <= 20; requested++) {
      const completed = units.filter((unit) => unit <= requested).length;
      const props = { max: capacity / 4, value: requested / 4 };
      expect(render(props), JSON.stringify(props)).toEqual({
        min: "0",
        max: String(capacity / 4),
        now: String(completed / 4),
        text: `${Math.round((100 * completed) / capacity)}%`,
        transform: `scaleX(${completed / capacity})`,
        pulsing: false,
      });
    }
  }
});

test("unknown work clears the previous fill and announcement until a finite value returns", () => {
  const render = mountProgress();
  for (const props of [{}, { value: null }, { value: NaN }, { value: Infinity }, { value: -Infinity }]) {
    expect(render({ value: 25 })).toMatchObject({
      max: "100",
      now: "25",
      text: "25%",
      transform: "scaleX(0.25)",
      pulsing: false,
    });
    expect(render(props), String(props.value)).toMatchObject({ now: null, text: null, transform: "", pulsing: true });
  }
  expect(render({ value: -1, max: 3, getValueLabel: (value, max) => `${value} of ${max}` })).toMatchObject({
    max: "3",
    now: "0",
    text: "0 of 3",
    transform: "scaleX(0)",
    pulsing: false,
  });
});

test("an unusable maximum resets known work to zero but leaves unknown work indeterminate", () => {
  const render = mountProgress();
  for (const max of [0, -1, NaN, Infinity, -Infinity]) {
    expect(render({ max, value: 42 }), String(max)).toMatchObject({
      max: "100",
      now: "0",
      text: "0%",
      transform: "scaleX(0)",
      pulsing: false,
    });
    expect(render({ max, value: null }), String(max)).toMatchObject({
      max: "100",
      now: null,
      text: null,
      transform: "",
      pulsing: true,
    });
  }
});
