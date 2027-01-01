import { expect, it } from "vitest";
import type { SpecModelGraph } from "../src/graph.ts";
import { formatAppCommand, markComponentsUnavailable, shouldFetchComponents } from "../src/page/projectView.ts";
import type { Snapshot } from "../src/project.ts";

function graph(file: string, components: SpecModelGraph["components"]): SpecModelGraph {
  return {
    file,
    module: file,
    components,
    projectionKind: "library",
    projectionLabel: "",
    stateFields: [],
    roles: [],
    nodes: [],
    edges: [],
    globalInvariants: [],
    stepRules: [],
    goals: [],
    stories: {},
    rules: {},
    imports: [],
  };
}

function snapshot(id: string, script?: string, graphs: Snapshot["graphs"] = {}): Snapshot {
  return {
    project: { id, name: "shop", root: `/projects/${id}` },
    specDir: "spec",
    session: { unpublished: false, waiting: 0, job: "Idle", verdict: "Unknown", previewing: false },
    heard: true,
    specs: [],
    graphs,
    review: [],
    signOff: false,
    prompt: "",
    jobs: {},
    agents: [],
    app: { script, log: [], buildable: true },
  };
}

// spec/components.md, "Story: Inspect a component and its stories"
it("remembers a missing catalog only until that project's graphs show a component", () => {
  const empty = graph("spec/index.md", []);
  const linked = graph("spec/cart.md", [{ id: "cart", name: "Cart", file: "src/Cart.tsx" }]);
  const linkedLast = { [empty.file]: empty, [linked.file]: linked };
  const linkedFirst = { [linked.file]: linked, [empty.file]: empty };
  const projects = ["shop-a", "shop-b"];
  const events = projects.flatMap((project) => ["404", "linked"].map((result) => ({ project, result })));
  let histories: (typeof events)[] = [[]];
  let cases = 0;
  for (let length = 0; length <= 4; length++) {
    for (const history of histories) {
      const trace = history.map(({ project, result }) => `${project}:${result}`).join(", ");
      for (const { project, result } of history) {
        if (result === "404") markComponentsUnavailable(project);
        else expect(shouldFetchComponents(snapshot(project, "cargo run", linkedLast)), trace).toBe(true);
      }
      for (const project of projects) {
        const last = history.findLast((event) => event.project === project);
        const refresh = snapshot(project, "dev", { [empty.file]: empty });
        const context = `${trace} → ${project}`;
        expect(shouldFetchComponents(refresh), context).toBe(last?.result !== "404");
        expect(shouldFetchComponents(snapshot(project)), context).toBe(last?.result !== "404");
      }
      for (const project of projects) {
        expect(shouldFetchComponents(snapshot(project, "cargo run", linkedFirst)), trace).toBe(true);
        expect(shouldFetchComponents(snapshot(project, "dev")), trace).toBe(true);
      }
      cases++;
    }
    if (length < 4) histories = histories.flatMap((history) => events.map((event) => [...history, event]));
  }
  expect(cases).toBe(341);
});

// spec/index.md, "Story: Preview the app"
it("recognizes complete tool names after environment assignments and preserves the displayed command", () => {
  for (const tool of ["cargo", "uv", "python", "python3", "forge", "anchor", "swift", "gradle", "./gradlew"]) {
    const command = `MODE=dev PATH_2=./bin ${tool} run`;
    const script = `  ${command}  `;
    expect(shouldFetchComponents(snapshot(tool, script)), tool).toBe(false);
    expect(formatAppCommand(script)).toBe(command);
    expect(shouldFetchComponents(snapshot(tool, `${tool}App run`)), tool).toBe(true);
  }
  expect(formatAppCommand("  dev:mobile  ")).toBe("pnpm dev:mobile");
  expect(formatAppCommand("  ./serve  ")).toBe("./serve");
});
