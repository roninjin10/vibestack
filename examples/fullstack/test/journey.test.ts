import { Effect, ManagedRuntime } from "effect";
import { HttpServer } from "effect/http/HttpServer";
import { chromium, type Locator, type Page } from "playwright";
import { expect, it } from "vitest";
import { Served } from "./served.vibe";

const edit = 'spec/client.md, "Story: Edit the list in the browser"';
const hear = 'spec/client.md, "Story: Hear back from the server"';
const list = 'spec/todo.md, "Story: Keep a shared list of things to do"';

async function binding(control: Locator, story: string, action: string) {
  await control.waitFor({ state: "visible" });
  expect(await control.getAttribute("data-story")).toBe(story);
  expect(await control.getAttribute("data-quint")).toBe(action);
}

// spec/client.md, "Story: Edit the list in the browser"; spec/client.md, "Story: Hear back from the server"
// spec/todo.md, "Story: Keep a shared list of things to do"; spec/system.md, "Story: Edit together, online or not"
it("queues edits offline, announces a refused rename, and converges with another browser", async () => {
  const app = ManagedRuntime.make(Served);
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const { address } = await app.runPromise(Effect.service(HttpServer));
    if (!("port" in address)) throw new Error("Expected an HTTP listener");
    const url = `http://127.0.0.1:${address.port}`;
    const a = await browser.newPage();
    const b = await browser.newPage();
    await Promise.all([a.goto(url), b.goto(url)]);
    const online = a.getByRole("button", { name: "Online" });
    const setOnline = async (next: boolean) => {
      await binding(online, edit, next ? "goOnline" : "goOffline");
      await online.click();
      await expect.poll(() => online.getAttribute("aria-pressed")).toBe(String(next));
    };
    const title = a.getByRole("textbox", { name: "New to-do" });
    const add = a.getByRole("button", { name: "Add" });
    await binding(add, edit, "queue");
    await title.fill("   ");
    expect(await add.isDisabled()).toBe(true);
    await setOnline(false);
    await title.fill("Buy apples");
    await add.click();
    const todos = a.getByRole("list");
    const row = todos.getByRole("listitem");
    await binding(todos, edit, "visible");
    await binding(row, hear, "receiveAck");
    expect(await row.innerText()).toContain("Buy apples");
    expect(await row.getAttribute("aria-busy")).toBe("true");
    const snapshot = async () => (await a.request.get(url + "/api/snapshot")).json() as Promise<unknown>;
    expect(await snapshot()).toMatchObject({ version: 0, todos: [] });

    await setOnline(true);
    await expect.poll(() => row.getAttribute("aria-busy")).toBe("false");
    const tick = b.getByRole("checkbox", { name: "Mark Buy apples done" });
    await binding(tick, list, "edit");
    await tick.click();
    await a.getByRole("checkbox", { name: "Mark Buy apples not done", checked: true }).waitFor();
    const renameField = (page: Page, name: string) => page.getByRole("textbox", { name: `New title of ${name}` });
    const openRename = async (page: Page, from: string) => {
      const button = page.getByRole("button", { name: `Rename ${from}` });
      await binding(button, list, "edit");
      await button.click();
      const input = renameField(page, from);
      await binding(input, list, "edit");
      return input;
    };
    const rename = async (page: Page, from: string, to: string) => {
      const input = await openRename(page, from);
      await input.fill(to);
      await input.press("Enter");
      await page.getByRole("button", { name: `Rename ${to}` }).waitFor();
    };
    for (const [from, to, finish, version] of [
      ["Buy apples", "Buy oranges", "blur", 3],
      ["Buy oranges", "Buy grapes", "Enter", 4],
    ] as const) {
      await openRename(a, from);
      await rename(b, from, to);
      const untouched = renameField(a, to);
      await binding(untouched, list, "edit");
      expect(await untouched.inputValue()).toBe(from);
      if (finish === "blur") await untouched.blur();
      else await untouched.press("Enter");
      await row.getByRole("button", { name: /^Rename / }).waitFor();
      await expect.poll(() => row.getAttribute("aria-busy")).toBe("false");
      expect(await row.innerText()).toContain(to);
      expect(await snapshot()).toMatchObject({ version, todos: [{ title: to }] });
    }

    const draft = await openRename(a, "Buy grapes");
    await draft.fill("Buy pears");
    await rename(b, "Buy grapes", "Buy cherries");
    const edited = renameField(a, "Buy cherries");
    await binding(edited, list, "edit");
    expect(await edited.inputValue()).toBe("Buy pears");
    await edited.press("Enter");
    await a.getByRole("button", { name: "Rename Buy pears" }).waitFor();
    const remove = b.getByRole("button", { name: "Remove Buy pears" });
    await binding(remove, list, "edit");
    await expect.poll(() => row.getAttribute("aria-busy")).toBe("false");
    expect(await snapshot()).toMatchObject({ version: 6, todos: [{ title: "Buy pears" }] });

    // spec/client.md, "A client can catch up after editing, and can be told of a refusal"
    await setOnline(false);
    await rename(a, "Buy pears", "Buy plums");
    expect(await row.getAttribute("aria-busy")).toBe("true");
    await remove.click();
    await expect.poll(snapshot).toMatchObject({ version: 7, todos: [{ title: "Buy pears", done: true, deleted: true }] });
    expect(await row.innerText()).toContain("Buy plums");
    await setOnline(true);
    const refusal = a.getByRole("status", { name: "1 edit refused" });
    await binding(refusal, hear, "receiveRefusal");
    expect(await refusal.innerText()).toContain("1");
    expect(await row.count()).toBe(0);
    expect(await b.getByRole("listitem").count()).toBe(0);
    expect(await snapshot()).toMatchObject({ version: 7, todos: [{ title: "Buy pears", done: true, deleted: true }] });
  } finally {
    await browser.close();
    await app.dispose();
  }
});
