import { describe, expect, it } from "vitest";
import { parseGitStatus } from "../src/lib/studio";
import { buildTree } from "../src/app/studio/lib";

describe("parseGitStatus", () => {
  it("parses NUL separated porcelain output", () => {
    const raw = " M src/a.ts\0?? new file.txt\0A  b.ts\0 D gone.ts\0UU conflict.ts\0?? .forgeai-dev.log\0";
    const files = parseGitStatus(raw);
    expect(files.map((f) => [f.path, f.status])).toEqual([["src/a.ts", "modified"], ["new file.txt", "untracked"], ["b.ts", "added"], ["gone.ts", "deleted"], ["conflict.ts", "conflict"]]);
  });
  it("ignores empty input", () => { expect(parseGitStatus("")).toEqual([]); });
});

describe("buildTree", () => {
  it("nests folders first, sorted", () => {
    const tree = buildTree(["b.txt", "src/z.ts", "src/lib/a.ts", "a.txt"]);
    expect(tree.map((n) => n.name)).toEqual(["src", "a.txt", "b.txt"]);
    expect(tree[0].children.map((n) => n.name)).toEqual(["lib", "z.ts"]);
    expect(tree[0].children[0].children[0].path).toBe("src/lib/a.ts");
  });
});
