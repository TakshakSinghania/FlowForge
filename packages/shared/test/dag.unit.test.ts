import { describe, expect, it } from "vitest";
import { validateDag } from "../src/index.js";

describe("workflow DAG validation", () => {
  it("returns topological levels; independent steps share a level", () => {
    const r = validateDag([
      { key: "download", dependsOn: [] },
      { key: "resize", dependsOn: ["download"] },
      { key: "thumb", dependsOn: ["download"] },
      { key: "upload", dependsOn: ["resize", "thumb"] },
    ]);
    expect(r).toEqual({ ok: true, order: ["download", "resize", "thumb", "upload"], levels: [["download"], ["resize", "thumb"], ["upload"]] });
  });
  it("rejects cycles", () => {
    const r = validateDag([
      { key: "a", dependsOn: ["c"] },
      { key: "b", dependsOn: ["a"] },
      { key: "c", dependsOn: ["b"] },
      { key: "root", dependsOn: [] },
    ]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/Circular dependency between steps: a, b, c/);
  });
  it("rejects self, unknown and duplicate keys", () => {
    expect(validateDag([{ key: "a", dependsOn: ["a"] }])).toMatchObject({ ok: false, error: expect.stringMatching(/itself/) });
    expect(validateDag([{ key: "a", dependsOn: ["zzz"] }])).toMatchObject({ ok: false, error: expect.stringMatching(/unknown/) });
    expect(validateDag([{ key: "a", dependsOn: [] }, { key: "a", dependsOn: [] }])).toMatchObject({ ok: false, error: expect.stringMatching(/Duplicate/) });
  });
  it("treats duplicate dependency entries as one edge", () => {
    expect(validateDag([{ key: "a", dependsOn: [] }, { key: "b", dependsOn: ["a", "a"] }]).ok).toBe(true);
  });
});
