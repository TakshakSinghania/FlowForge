import { validateDag } from "@flowforge/shared/src/dag";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Play, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { DagGraph } from "@/components/DagGraph";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { errorMessage, post } from "@/lib/api";
import { useCatalog } from "@/lib/queries";
import type { CatalogEntry } from "@/lib/types";
import type { Workflow } from "@/lib/types";
import { toast, useUi } from "@/store/ui";

interface Step {
  key: string;
  name: string;
  payload: string;
  dependsOn: string[];
  priority: string;
  maxAttempts: number;
}

type Template = { label: string; name: string; steps: { key: string; name: string; dependsOn: string[]; payload?: Record<string, unknown> }[] };
const TEMPLATES: Template[] = [
  {
    label: "Image pipeline",
    name: "Process product photo",
    steps: [
      { key: "download", name: "image.download", dependsOn: [] },
      { key: "resize", name: "image.resize", dependsOn: ["download"] },
      { key: "thumbnail", name: "image.thumbnail", dependsOn: ["download"] },
      { key: "upload", name: "image.upload", dependsOn: ["resize", "thumbnail"] },
      { key: "notify", name: "notification.deliver", dependsOn: ["upload"] },
    ],
  },
  {
    label: "Nightly report",
    name: "Nightly sales report",
    steps: [
      { key: "sync-orders", name: "data.sync", dependsOn: [] },
      { key: "sync-customers", name: "data.sync", dependsOn: [] },
      { key: "report", name: "report.generate", dependsOn: ["sync-orders", "sync-customers"] },
      { key: "email", name: "email.send", dependsOn: ["report"] },
    ],
  },
  {
    label: "Blank",
    name: "Untitled workflow",
    steps: [{ key: "step-1", name: "email.send", dependsOn: [] }],
  },
];

const fromTemplate = (t: Template, catalog: CatalogEntry[]): Step[] =>
  t.steps.map((s) => ({ ...s, payload: JSON.stringify(s.payload ?? catalog.find((c) => c.name === s.name)?.example ?? {}, null, 2), priority: "NORMAL", maxAttempts: 3 }));

function parseObject(text: string): string | null {
  try {
    const v = JSON.parse(text);
    return typeof v === "object" && v && !Array.isArray(v) ? null : "must be a JSON object";
  } catch (e) {
    return (e as Error).message;
  }
}

export default function WorkflowBuilder() {
  const catalog = useCatalog();
  if (!catalog.data) return <Card>Loading handlers…</Card>;
  return <Builder catalog={catalog.data} />;
}

function Builder({ catalog }: { catalog: CatalogEntry[] }) {
  const [name, setName] = useState(TEMPLATES[0]!.name);
  const [steps, setSteps] = useState<Step[]>(() => fromTemplate(TEMPLATES[0]!, catalog));
  const [selected, setSelected] = useState<string | null>(steps[0]?.key ?? null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const projectId = useUi((s) => s.projectId);

  const dag = validateDag(steps);
  const payloadErrors = steps.map((s) => parseObject(s.payload));
  const keyErrors = steps.map((s) => (/^[a-zA-Z0-9_-]{1,64}$/.test(s.key) ? null : "use 1–64 letters, digits, - or _"));
  const problems = [!dag.ok && dag.error, ...steps.flatMap((s, i) => [payloadErrors[i] && `${s.key}: payload ${payloadErrors[i]}`, keyErrors[i] && `${s.key || "(empty key)"}: ${keyErrors[i]}`])].filter(Boolean) as string[];
  const sel = steps.find((s) => s.key === selected);
  const selIdx = steps.findIndex((s) => s.key === selected);

  const update = (key: string, patch: Partial<Step>) =>
    setSteps((all) =>
      all.map((s) => {
        if (s.key === key) return { ...s, ...patch };
        // renaming a step keeps edges pointing at it
        if (patch.key && patch.key !== key) return { ...s, dependsOn: s.dependsOn.map((d) => (d === key ? patch.key! : d)) };
        return s;
      }),
    );

  const connect = (from: string, to: string) => {
    const target = steps.find((s) => s.key === to)!;
    if (target.dependsOn.includes(from)) return;
    const next = steps.map((s) => (s.key === to ? { ...s, dependsOn: [...s.dependsOn, from] } : s));
    const check = validateDag(next);
    if (!check.ok) return toast.error("That would create a cycle", `${to} already runs before ${from}.`);
    setSteps(next);
  };

  const addStep = () => {
    let n = steps.length + 1;
    while (steps.some((s) => s.key === `step-${n}`)) n++;
    const key = `step-${n}`;
    const handler = catalog[0]!;
    setSteps([...steps, { key, name: handler.name, payload: JSON.stringify(handler.example, null, 2), dependsOn: selected ? [selected] : [], priority: "NORMAL", maxAttempts: 3 }]);
    setSelected(key);
  };
  const removeStep = (key: string) => {
    setSteps((all) => all.filter((s) => s.key !== key).map((s) => ({ ...s, dependsOn: s.dependsOn.filter((d) => d !== key) })));
    setSelected(null);
  };

  const submit = useMutation({
    mutationFn: () =>
      post<Workflow>("/workflows", {
        name,
        steps: steps.map((s) => ({ key: s.key, name: s.name, payload: JSON.parse(s.payload), dependsOn: s.dependsOn, priority: s.priority, maxAttempts: s.maxAttempts })),
      }),
    onSuccess: (wf) => {
      toast.success("Workflow started");
      void qc.invalidateQueries({ queryKey: ["workflows", projectId] });
      navigate(`/app/workflows/${wf.id}`);
    },
    onError: (e) => toast.error("Could not start workflow", errorMessage(e)),
  });

  return (
    <>
      <Link to="/app/workflows" className="mb-3 inline-flex items-center gap-1 text-[13.5px] text-muted hover:text-fg">
        <ArrowLeft className="size-3.5" /> Workflows
      </Link>
      <PageHeader
        title="New workflow"
        description="Drag from a step’s right handle onto another step to add a dependency. Click an edge to remove it."
        actions={
          <Button variant="primary" icon={<Play className="size-3.5" />} disabled={problems.length > 0 || !name.trim()} loading={submit.isPending} onClick={() => submit.mutate()}>
            Run workflow
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm">
          <Field label="Name" htmlFor="wf-name">
            <Input id="wf-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13.5px] text-muted">Templates:</span>
          {TEMPLATES.map((t) => (
            <Button
              key={t.label}
              size="sm"
              variant="ghost"
              onClick={() => {
                const s = fromTemplate(t, catalog);
                setSteps(s);
                setName(t.name);
                setSelected(s[0]?.key ?? null);
              }}
            >
              {t.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_380px]">
        <Card
          title={`${steps.length} step${steps.length === 1 ? "" : "s"}${dag.ok ? ` · ${dag.levels.length} stage${dag.levels.length === 1 ? "" : "s"}` : ""}`}
          actions={
            <Button size="sm" icon={<Plus className="size-3.5" />} onClick={addStep} disabled={steps.length >= 100}>
              Add step
            </Button>
          }
        >
          <DagGraph
            nodes={steps.map((s) => ({ key: s.key, dependsOn: s.dependsOn, title: s.name }))}
            selected={selected}
            onSelect={setSelected}
            onConnect={connect}
            onRemoveEdge={(from, to) => update(to, { dependsOn: steps.find((s) => s.key === to)!.dependsOn.filter((d) => d !== from) })}
          />
          {problems.length > 0 && (
            <ul role="alert" className="mt-3 space-y-1 rounded-md border border-err/30 bg-err/5 p-3 text-[13.5px] text-err">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={sel ? "Step" : "No step selected"} actions={sel && <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => removeStep(sel.key)} disabled={steps.length === 1}>Remove</Button>}>
          {!sel ? (
            <p className="text-[14px] text-muted">Select a step in the graph to edit it.</p>
          ) : (
            <div key={selIdx} className="space-y-3">
              <Field label="Key" htmlFor="st-key" error={keyErrors[selIdx]} hint="Unique within the workflow; parents’ results are passed to children by key.">
                <Input
                  id="st-key"
                  defaultValue={sel.key}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v === sel.key) return;
                    if (steps.some((s) => s.key === v)) return toast.error("Duplicate key", `A step called "${v}" already exists.`);
                    update(sel.key, { key: v });
                    setSelected(v);
                  }}
                />
              </Field>
              <Field label="Handler" htmlFor="st-name">
                <Select
                  id="st-name"
                  value={sel.name}
                  onChange={(e) => update(sel.key, { name: e.target.value, payload: JSON.stringify(catalog.find((c) => c.name === e.target.value)?.example ?? {}, null, 2) })}
                >
                  {catalog.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Payload" htmlFor="st-payload" error={payloadErrors[selIdx]}>
                <Textarea id="st-payload" rows={7} value={sel.payload} spellCheck={false} aria-invalid={!!payloadErrors[selIdx]} onChange={(e) => update(sel.key, { payload: e.target.value })} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Priority" htmlFor="st-prio">
                  <Select id="st-prio" value={sel.priority} onChange={(e) => update(sel.key, { priority: e.target.value })}>
                    {["CRITICAL", "HIGH", "NORMAL", "LOW"].map((p) => (
                      <option key={p} value={p}>
                        {p.toLowerCase()}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Max attempts" htmlFor="st-att">
                  <Input id="st-att" type="number" min={1} max={25} value={sel.maxAttempts} onChange={(e) => update(sel.key, { maxAttempts: Number(e.target.value) })} />
                </Field>
              </div>
              <fieldset>
                <legend className="mb-1.5 text-[13.5px] font-medium text-fg-2">Depends on</legend>
                <div className="flex flex-wrap gap-1.5">
                  {steps
                    .filter((s) => s.key !== sel.key)
                    .map((s) => {
                      const on = sel.dependsOn.includes(s.key);
                      return (
                        <label key={s.key} className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line px-2 py-1 font-mono text-[13px] has-checked:border-accent/50 has-checked:bg-accent-soft">
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => (on ? update(sel.key, { dependsOn: sel.dependsOn.filter((d) => d !== s.key) }) : connect(s.key, sel.key))}
                          />
                          {s.key}
                        </label>
                      );
                    })}
                </div>
              </fieldset>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
