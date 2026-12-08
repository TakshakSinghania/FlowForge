import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Logo } from "@/components/layout/Logo";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { errorMessage, post } from "@/lib/api";
import { useProjects } from "@/lib/queries";
import type { Project } from "@/lib/types";
import { toast, useUi } from "@/store/ui";

export default function NewProject() {
  const [name, setName] = useState("");
  const navigate = useNavigate();
  const qc = useQueryClient();
  const setProject = useUi((s) => s.setProject);
  const { data: projects } = useProjects();
  const create = useMutation({
    mutationFn: () => post<Project>("/projects", { name: name.trim() }),
    onSuccess: async (p) => {
      setProject(p.id);
      await qc.invalidateQueries({ queryKey: ["projects"] });
      toast.success("Project created", "Next: create an API key in Settings to submit jobs.");
      navigate("/app");
    },
  });
  return (
    <div className="flex min-h-screen flex-col px-6 py-8">
      <Logo />
      <div className="m-auto w-full max-w-md py-12">
        <p className="font-mono text-[12px] text-muted">{projects?.length ? "new project" : "step 1 of 2"}</p>
        <h1 className="mt-2 text-[22px] font-semibold tracking-tight">{projects?.length ? "Create a project" : "Create your first project"}</h1>
        <p className="mt-1.5 text-[13.5px] text-muted">
          A project isolates jobs, workflows, schedules and API keys. Use one per application or environment.
        </p>
        <form
          className="mt-8 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <Field label="Project name" htmlFor="pname" error={create.error ? errorMessage(create.error) : null}>
            <Input id="pname" value={name} onChange={(e) => setName(e.target.value)} placeholder="acme-production" maxLength={80} autoFocus />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" loading={create.isPending} disabled={!name.trim()}>
              Create project
            </Button>
            {!!projects?.length && (
              <Button type="button" variant="ghost" onClick={() => navigate(-1)}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
