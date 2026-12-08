import type { MemberRole } from "@flowforge/db";

export type Action = "project.read" | "project.write" | "project.delete" | "keys.manage" | "jobs.write";

const RULES: Record<Action, MemberRole[]> = {
  "project.read": ["OWNER", "ADMIN", "MEMBER"],
  "jobs.write": ["OWNER", "ADMIN", "MEMBER"],
  "project.write": ["OWNER", "ADMIN"],
  "keys.manage": ["OWNER", "ADMIN"],
  "project.delete": ["OWNER"],
};

export type Principal = { kind: "user"; userId: string; role: MemberRole } | { kind: "api_key"; keyId: string };

/** Authorization rules. API keys may read and submit/manage jobs in their own project only. */
export function can(principal: Principal, action: Action): boolean {
  if (principal.kind === "api_key") return action === "project.read" || action === "jobs.write";
  return RULES[action].includes(principal.role);
}
