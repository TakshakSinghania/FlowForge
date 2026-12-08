import { describe, expect, it } from "vitest";
import { DUMMY_HASH, hashPassword, newApiKey, sha256, verifyPassword } from "../src/auth/crypto.js";
import { can } from "../src/auth/policy.js";

describe("password hashing", () => {
  it("hashes with a random salt and verifies", async () => {
    const a = await hashPassword("correct horse");
    const b = await hashPassword("correct horse");
    expect(a).not.toEqual(b);
    expect(a).not.toContain("correct horse");
    expect(await verifyPassword("correct horse", a)).toBe(true);
    expect(await verifyPassword("wrong", a)).toBe(false);
  });
  it("the dummy hash never verifies", async () => {
    expect(await verifyPassword("", DUMMY_HASH)).toBe(false);
  });
});

describe("api keys", () => {
  it("are high-entropy, prefixed and stored only as a hash", () => {
    const k = newApiKey();
    expect(k.secret).toMatch(/^ff_live_[\w-]{32}$/);
    expect(k.prefix).toBe(k.secret.slice(0, 12));
    expect(k.hash).toBe(sha256(k.secret));
    expect(newApiKey().secret).not.toBe(k.secret);
  });
});

describe("authorization policy", () => {
  const user = (role: "OWNER" | "ADMIN" | "MEMBER") => ({ kind: "user" as const, userId: "u", role });
  it("members can work with jobs but not manage keys or delete projects", () => {
    expect(can(user("MEMBER"), "jobs.write")).toBe(true);
    expect(can(user("MEMBER"), "keys.manage")).toBe(false);
    expect(can(user("MEMBER"), "project.delete")).toBe(false);
  });
  it("only owners delete projects", () => {
    expect(can(user("ADMIN"), "project.delete")).toBe(false);
    expect(can(user("OWNER"), "project.delete")).toBe(true);
  });
  it("API keys can submit jobs but never manage the project", () => {
    const key = { kind: "api_key" as const, keyId: "k" };
    expect(can(key, "jobs.write")).toBe(true);
    expect(can(key, "keys.manage")).toBe(false);
    expect(can(key, "project.write")).toBe(false);
  });
});
