export interface DagNode {
  key: string;
  dependsOn: string[];
}

export type DagResult = { ok: true; order: string[]; levels: string[][] } | { ok: false; error: string };

/** Kahn's algorithm: validates keys and dependencies, rejects cycles, returns topological levels. */
export function validateDag(nodes: DagNode[]): DagResult {
  const keys = new Set<string>();
  for (const n of nodes) {
    if (keys.has(n.key)) return { ok: false, error: `Duplicate step key "${n.key}"` };
    keys.add(n.key);
  }
  const indegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const n of nodes) {
    indegree.set(n.key, new Set(n.dependsOn).size);
    for (const d of new Set(n.dependsOn)) {
      if (d === n.key) return { ok: false, error: `Step "${n.key}" depends on itself` };
      if (!keys.has(d)) return { ok: false, error: `Step "${n.key}" depends on unknown step "${d}"` };
      children.set(d, [...(children.get(d) ?? []), n.key]);
    }
  }
  const order: string[] = [];
  const levels: string[][] = [];
  let frontier = nodes.filter((n) => indegree.get(n.key) === 0).map((n) => n.key);
  while (frontier.length) {
    levels.push(frontier);
    order.push(...frontier);
    const next: string[] = [];
    for (const k of frontier)
      for (const c of children.get(k) ?? []) {
        const left = indegree.get(c)! - 1;
        indegree.set(c, left);
        if (left === 0) next.push(c);
      }
    frontier = next;
  }
  if (order.length !== nodes.length) {
    const stuck = nodes.filter((n) => !order.includes(n.key)).map((n) => n.key);
    return { ok: false, error: `Circular dependency between steps: ${stuck.join(", ")}` };
  }
  return { ok: true, order, levels };
}
