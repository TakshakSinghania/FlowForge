import { confirmAction } from "@/store/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, KeyRound, Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { CodeBlock, CopyButton, Mono } from "@/components/ui/code";
import { Dialog } from "@/components/ui/dialog";
import { Card, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Segmented } from "@/components/ui/form";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { del, errorMessage, patch, post } from "@/lib/api";
import { dateTime, timeAgo } from "@/lib/format";
import { useApiKeys, useAuditLog, useMe, useProject } from "@/lib/queries";
import type { ApiKey, Project } from "@/lib/types";
import { toast, useUi } from "@/store/ui";

type Tab = "project" | "keys" | "account" | "audit";

export default function Settings() {
  const [tab, setTab] = useState<Tab>("keys");
  const projectId = useUi((s) => s.projectId);
  const project = useProject(projectId);
  const canManage = project.data ? project.data.role !== "MEMBER" : false;

  return (
    <>
      <PageHeader
        title="Settings"
        actions={
          <Segmented
            label="Settings section"
            value={tab}
            onChange={setTab}
            options={[
              { value: "keys", label: "API keys" },
              { value: "project", label: "Project" },
              { value: "account", label: "Account" },
              { value: "audit", label: "Audit log" },
            ]}
          />
        }
      />
      <div className="max-w-4xl space-y-4">
        {tab === "keys" && <ApiKeys projectId={projectId} canManage={canManage} />}
        {tab === "project" && (project.data ? <ProjectSettings project={project.data} canManage={canManage} /> : <Skeleton className="h-40" />)}
        {tab === "account" && <Account />}
        {tab === "audit" && <AuditLog projectId={projectId} />}
      </div>
    </>
  );
}

function ApiKeys({ projectId, canManage }: { projectId: string | null; canManage: boolean }) {
  const keys = useApiKeys(projectId);
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => post<ApiKey & { secret: string }>(`/projects/${projectId}/keys`, { name }),
    onSuccess: (k) => {
      setSecret(k.secret);
      setName("");
      void qc.invalidateQueries({ queryKey: ["keys", projectId] });
    },
    onError: (e) => toast.error("Could not create key", errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => del(`/projects/${projectId}/keys/${id}`),
    onSuccess: () => {
      toast.success("Key revoked", "Requests using it are rejected from now on.");
      void qc.invalidateQueries({ queryKey: ["keys", projectId] });
    },
    onError: (e) => toast.error("Could not revoke key", errorMessage(e)),
  });
  const close = () => {
    setCreating(false);
    setSecret(null);
  };

  return (
    <Card
      title="API keys"
      padded={false}
      actions={
        canManage && (
          <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setCreating(true)}>
            Create key
          </Button>
        )
      }
    >
      <p className="px-5 pb-4 text-[15px] text-fg-2">
        Keys authenticate the SDK and REST API for this project only. Send as <Mono>Authorization: Bearer ff_live_…</Mono>. Only a hash is stored, so the secret is shown once.
      </p>
      {keys.error ? (
        <ErrorState error={keys.error} retry={() => keys.refetch()} />
      ) : !keys.data ? (
        <Skeleton className="m-4 h-20" />
      ) : keys.data.length === 0 ? (
        <EmptyState icon={<KeyRound className="size-4" />} title="No API keys" description={canManage ? "Create one to submit jobs from your code." : "Ask a project admin to create one."} />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Key</Th>
              <Th>Created</Th>
              <Th>Last used</Th>
              <Th className="text-right" />
            </tr>
          </thead>
          <tbody>
            {keys.data.map((k) => (
              <Tr key={k.id} className={k.revokedAt ? "opacity-55" : undefined}>
                <Td className="font-medium">
                  {k.name}
                  {k.revokedAt && <span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-[12px] font-normal text-muted">revoked</span>}
                </Td>
                <Td>
                  <Mono className="text-fg-2">{k.prefix}…</Mono>
                </Td>
                <Td className="text-fg-2">
                  {timeAgo(k.createdAt)}
                  {k.createdBy && <span className="text-muted"> by {k.createdBy}</span>}
                </Td>
                <Td className="text-fg-2">{k.lastUsedAt ? timeAgo(k.lastUsedAt) : "never"}</Td>
                <Td className="text-right">
                  {canManage && !k.revokedAt && (
                    <Button size="sm" variant="danger" loading={revoke.isPending && revoke.variables === k.id} onClick={async () => (await confirmAction({ title: `Revoke "${k.name}"?`, description: "Anything using this key will stop working immediately. This cannot be undone.", confirmLabel: "Revoke key", tone: "danger" })) && revoke.mutate(k.id)}>
                      Revoke
                    </Button>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}

      <Dialog
        open={creating}
        onClose={close}
        title={secret ? "Copy your API key" : "Create API key"}
        footer={
          secret ? (
            <Button variant="primary" onClick={close}>
              I’ve stored it
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button variant="primary" loading={create.isPending} disabled={!name.trim()} onClick={() => create.mutate()}>
                Create
              </Button>
            </>
          )
        }
      >
        {secret ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-md border border-warn/30 bg-warn/5 p-3 text-[13.5px]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" />
              This is the only time the full key is shown. Store it in a secret manager or your <Mono>.env</Mono>.
            </div>
            <div className="flex items-center gap-2 rounded-md border border-line bg-surface-2 p-2.5">
              <code className="min-w-0 flex-1 font-mono text-[13.5px] break-all">{secret}</code>
              <CopyButton value={secret} label="Copy API key" />
            </div>
            <CodeBlock lang="shell" code={`export FLOWFORGE_API_KEY=${secret}`} />
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) create.mutate();
            }}
          >
            <Field label="Name" htmlFor="key-name" hint="Where it will be used, e.g. “billing-service production”.">
              <Input id="key-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            </Field>
          </form>
        )}
      </Dialog>
    </Card>
  );
}

function ProjectSettings({ project, canManage }: { project: Project & { stats: { totalJobs: number } }; canManage: boolean }) {
  const [name, setName] = useState(project.name);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const setProject = useUi((s) => s.setProject);
  const rename = useMutation({
    mutationFn: () => patch<Project>(`/projects/${project.id}`, { name }),
    onSuccess: () => {
      toast.success("Project renamed");
      void qc.invalidateQueries({ queryKey: ["projects"] });
      void qc.invalidateQueries({ queryKey: ["project", project.id] });
    },
    onError: (e) => toast.error("Rename failed", errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => del(`/projects/${project.id}`),
    onSuccess: async () => {
      toast.success("Project deleted");
      setProject(null);
      await qc.invalidateQueries({ queryKey: ["projects"] });
      navigate("/app");
    },
    onError: (e) => toast.error("Delete failed", errorMessage(e)),
  });
  const [confirmText, setConfirmText] = useState("");

  return (
    <>
      <Card title="General">
        <form
          className="flex max-w-md items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            rename.mutate();
          }}
        >
          <div className="flex-1">
            <Field label="Project name" htmlFor="proj-name">
              <Input id="proj-name" value={name} disabled={!canManage} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" disabled={!canManage || !name.trim() || name === project.name} loading={rename.isPending}>
            Save
          </Button>
        </form>
        <dl className="mt-4 grid max-w-md grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13.5px]">
          <dt className="text-muted">Project ID</dt>
          <dd className="flex items-center gap-1 font-mono">
            {project.id} <CopyButton value={project.id} label="Copy project ID" />
          </dd>
          <dt className="text-muted">Your role</dt>
          <dd>{project.role.toLowerCase()}</dd>
          <dt className="text-muted">Created</dt>
          <dd>{dateTime(project.createdAt)}</dd>
        </dl>
      </Card>
      {project.role === "OWNER" && (
        <Card title={<span className="text-err">Danger zone</span>} className="border-err/30">
          <p className="text-[14px] text-fg-2">
            Deleting <strong>{project.name}</strong> removes its {project.stats.totalJobs.toLocaleString()} jobs, workflows, schedules and API keys. This cannot be undone.
          </p>
          <div className="mt-3 flex max-w-md items-end gap-2">
            <div className="flex-1">
              <Field label={`Type “${project.name}” to confirm`} htmlFor="proj-del">
                <Input id="proj-del" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
              </Field>
            </div>
            <Button variant="danger" disabled={confirmText !== project.name} loading={remove.isPending} onClick={() => remove.mutate()}>
              Delete project
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}

function Account() {
  const me = useMe();
  const { theme, setTheme } = useUi();
  const qc = useQueryClient();
  const [name, setName] = useState(me.data?.name ?? "");
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const saveName = useMutation({
    mutationFn: () => patch("/auth/me", { name }),
    onSuccess: () => {
      toast.success("Name updated");
      void qc.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (e) => toast.error("Update failed", errorMessage(e)),
  });
  const changePw = useMutation({
    mutationFn: () => post("/auth/password", pw),
    onSuccess: () => {
      toast.success("Password changed", "Your other sessions were signed out.");
      setPw({ currentPassword: "", newPassword: "" });
    },
    onError: (e) => toast.error("Could not change password", errorMessage(e)),
  });

  return (
    <>
      <Card title="Profile">
        <form
          className="flex max-w-md items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            saveName.mutate();
          }}
        >
          <div className="flex-1">
            <Field label="Name" htmlFor="acc-name" hint={me.data?.email}>
              <Input id="acc-name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" disabled={!name.trim() || name === me.data?.name} loading={saveName.isPending}>
            Save
          </Button>
        </form>
      </Card>
      <Card title="Password">
        <form
          className="grid max-w-md gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            changePw.mutate();
          }}
        >
          <Field label="Current password" htmlFor="pw-cur">
            <Input id="pw-cur" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
          </Field>
          <Field label="New password" htmlFor="pw-new" hint="At least 10 characters." error={pw.newPassword && pw.newPassword.length < 10 ? "Too short" : null}>
            <Input id="pw-new" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
          </Field>
          <div>
            <Button type="submit" disabled={!pw.currentPassword || pw.newPassword.length < 10} loading={changePw.isPending}>
              Change password
            </Button>
          </div>
        </form>
      </Card>
      <Card title="Light and dark">
        <p className="max-w-[60ch] text-[15px] text-fg-2">Pull the cord on the lamp in the side panel. Lamp on is dark mode, lamp off is light mode.</p>
        <label className="mt-3 flex items-center gap-2.5 text-[15px] font-semibold">
          <input type="checkbox" className="size-[17px]!" checked={theme === "system"} onChange={(e) => setTheme(e.target.checked ? "system" : document.documentElement.classList.contains("dark") ? "dark" : "light")} />
          Follow my computer’s setting instead
        </label>
      </Card>
    </>
  );
}

function AuditLog({ projectId }: { projectId: string | null }) {
  const log = useAuditLog(projectId, true);
  return (
    <Card title="Audit log" padded={false} actions={<span className="text-[13px] text-muted">last 100 events</span>}>
      {log.error ? (
        <ErrorState error={log.error} retry={() => log.refetch()} />
      ) : !log.data ? (
        <Skeleton className="m-4 h-32" />
      ) : log.data.length === 0 ? (
        <p className="px-4 py-8 text-center text-[14px] text-muted">No events yet.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>Action</Th>
              <Th>Actor</Th>
              <Th>Target</Th>
            </tr>
          </thead>
          <tbody>
            {log.data.map((e) => (
              <Tr key={e.id}>
                <Td className="text-fg-2" title={dateTime(e.createdAt)}>
                  {timeAgo(e.createdAt)}
                </Td>
                <Td>
                  <Mono>{e.action}</Mono>
                </Td>
                <Td className="text-[13.5px] text-fg-2">{e.actorType.toLowerCase().replace("_", " ")}</Td>
                <Td className="max-w-[280px] truncate font-mono text-[13px] text-muted">
                  {e.targetType ? `${e.targetType}:${e.targetId?.slice(0, 8)}` : "—"}
                  {e.metadata && ` ${JSON.stringify(e.metadata)}`}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
