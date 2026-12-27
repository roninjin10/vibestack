import fs from "node:fs";
import path from "node:path";
import { workspacePackagePrefix, type ScaffoldPlan } from "../plan.ts";
import {
  json,
  stripPackageJsonEntries,
  stripTurboReferences,
  stripWorkspaceCatalogKeys,
  updateTextFile,
} from "../skeletons/shared.ts";

const DESIGN_SYSTEM_CATALOG_KEYS = [
  "@radix-ui/react-checkbox",
  "@radix-ui/react-dialog",
  "@radix-ui/react-label",
  "@radix-ui/react-progress",
  "@radix-ui/react-slot",
  "@storybook/addon-a11y",
  "@storybook/addon-vitest",
  "@storybook/react-vite",
  "class-variance-authority",
  "clsx",
  "storybook",
  "tailwind-merge",
] as const;

function stripDesignSystemFromPackageJson(pkgPath: string): void {
  stripPackageJsonEntries(pkgPath, ["@repo/design-system", "@repo/ui"]);
}

function withDesignWorkspace(text: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.trimEnd().split(/\r?\n/);
  const key = lines.findIndex((line) => /^(["']?)packages\1\s*:/.test(line));
  if (key === -1) return `${text.trimEnd()}${text ? eol : ""}packages:${eol}  - packages/*${eol}`;
  const glob = "packages/*";
  const includesGlob = (entry: string) => entry.trim().replace(/^['"]|['"]$/g, "") === glob;
  const inline = /^([^:]*:\s*\[)(.*)(\]\s*(?:#.*)?)$/.exec(lines[key]);
  if (inline) {
    if (inline[2].split(",").some(includesGlob)) return text;
    const entries = inline[2].trimEnd().replace(/,$/, "");
    lines[key] = inline[1] + (entries ? entries + ", " : "") + glob + inline[3];
  } else {
    let last = key;
    let indent = "  ";
    for (let i = key + 1; i < lines.length; i++) {
      const line = lines[i].replace(/#.*$/, "");
      if (!line.trim()) continue;
      const entry = /^(\s*)-\s+(.+)$/.exec(line);
      if (!entry) break;
      if (includesGlob(entry[2])) return text;
      last = i;
      indent = entry[1];
    }
    lines.splice(last + 1, 0, `${indent}- ${glob}`);
  }
  return lines.join(eol) + eol;
}

export function applyDesignSystemModule(targetDir: string, plan: ScaffoldPlan, template: () => string): void {
  if (plan.withoutModules.includes("design-system")) {
    fs.rmSync(path.join(targetDir, "packages", "design-system"), { recursive: true, force: true });
    fs.rmSync(path.join(targetDir, "packages", "ui"), { recursive: true, force: true });
    stripDesignSystemFromPackageJson(path.join(targetDir, "package.json"));
    stripDesignSystemFromPackageJson(path.join(targetDir, "apps", "app", "package.json"));
    stripWorkspaceCatalogKeys(path.join(targetDir, "pnpm-workspace.yaml"), DESIGN_SYSTEM_CATALOG_KEYS);
    stripTurboReferences(path.join(targetDir, "turbo.json"), {
      removeTasks: ["@repo/ui#gen", "@repo/ui#typecheck", "@repo/design-system#build", "@repo/design-system#check"],
      removeDependsOn: ["@repo/design-system#build"],
      removeInputs: ["$TURBO_ROOT$/packages/design-system/tokens.json", "$TURBO_ROOT$/packages/design-system/design.md"],
    });
    updateTextFile(
      path.join(targetDir, ".github", "workflows", "check.yml"),
      (content) =>
        content
          .replace(/^\s*-\s*run:\s*pnpm exec spec tasks @repo\/design-system#check\r?\n(?: +if: hashFiles\('packages\/design-system\/package\.json'\) != ''\r?\n)?/gm, "")
          .replace(/,\s*'packages\/design-system\/tokens\.json'/g, ""),
    );
    updateTextFile(
      path.join(targetDir, "eslint.config.js"),
      (content) => content.replace(/^\s*design:\s*"packages\/design-system",\r?\n/gm, ""),
    );
    return;
  }

  if (!plan.modules.includes("design-system") || plan.usesDefaultOmakase) return;

  const dsDir = path.join(targetDir, "packages", "design-system");
  if (!fs.existsSync(dsDir)) {
    fs.mkdirSync(dsDir, { recursive: true });
    fs.writeFileSync(
      path.join(dsDir, "package.json"),
      json({
        name: `${workspacePackagePrefix(plan)}design-system`,
        version: "0.1.0",
        private: true,
        type: "module",
        scripts: {
          build: "vibestack tokens build",
        },
        devDependencies: {
          vibestack: plan.vibestackVersion,
        },
      }),
    );
    const source = path.join(template(), "packages", "design-system");
    for (const name of ["tokens.json", "design.md"]) fs.copyFileSync(path.join(source, name), path.join(dsDir, name));
  }

  const wsPath = path.join(targetDir, "pnpm-workspace.yaml");
  const current = fs.existsSync(wsPath) ? fs.readFileSync(wsPath, "utf8") : "";
  const updated = withDesignWorkspace(current);
  if (updated !== current) fs.writeFileSync(wsPath, updated);
}
