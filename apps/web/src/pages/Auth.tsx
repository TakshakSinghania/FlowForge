import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Logo } from "@/components/layout/Logo";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { StatusDot, TONE_TEXT, statusInfo } from "@/components/ui/status";
import { ApiError, errorMessage, post } from "@/lib/api";

function PasswordInput({ id, value, onChange, autoComplete, invalid }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; invalid?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} required aria-invalid={invalid} className="pr-9" />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-muted hover:text-fg">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

function AuthLayout({ title, subtitle, children }: { title: string; subtitle: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_minmax(0,560px)]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Logo />
        <div className="m-auto w-full max-w-sm py-12">
          <h1 className="text-[22px] font-semibold tracking-[-0.015em]">{title}</h1>
          <p className="mt-1.5 text-[13.5px] text-muted">{subtitle}</p>
          <div className="mt-8">{children}</div>
        </div>
      </div>
      <aside className="hidden border-l border-line bg-surface lg:flex lg:flex-col lg:justify-center lg:px-14">
        <p className="eyebrow">Job lifecycle</p>
        <p className="mt-2 max-w-sm text-[13.5px] text-fg-2">Every job is durable from the moment it is accepted, and has exactly one owner while it runs.</p>
        <ol className="relative mt-8 space-y-5 before:absolute before:top-2 before:bottom-2 before:left-[3px] before:w-px before:bg-line">
          {[
            ["CREATED", "Persisted with its outbox event, atomically"],
            ["QUEUED", "Dispatched to Redis by the outbox relay"],
            ["RUNNING", "Claimed under a fenced lease"],
            ["RETRYING", "Backoff after a transient failure"],
            ["COMPLETED", "Result recorded once, by the lease holder"],
          ].map(([s, d]) => (
            <li key={s} className="relative flex gap-4 pl-0">
              <StatusDot status={s!} className="mt-[7px]" />
              <div>
                <p className={`font-mono text-[12px] font-medium ${TONE_TEXT[statusInfo(s!).tone]}`}>{s}</p>
                <p className="text-[13px] text-muted">{d}</p>
              </div>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await post("/auth/login", { email, password });
      qc.clear();
      navigate((location.state as { from?: string } | null)?.from ?? "/app", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }
  return (
    <AuthLayout title="Log in to FlowForge" subtitle={<>New here? <Link to="/register" className="text-accent-text hover:underline">Create an account</Link></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus />
        </Field>
        <Field label="Password" htmlFor="password">
          <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" invalid={!!error} />
        </Field>
        {error && (
          <p role="alert" className="rounded-md border border-err/30 bg-err/[0.06] px-3 py-2 text-[13px] text-err">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" loading={loading} className="h-9 w-full" disabled={!email || !password}>
          Log in
        </Button>
      </form>
    </AuthLayout>
  );
}

export function Register() {
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  function validate() {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = "Enter your name";
    if (!/^\S+@\S+\.\S+$/.test(form.email)) e.email = "Enter a valid email";
    if (form.password.length < 10) e.password = "Use at least 10 characters";
    setErrors(e);
    return !Object.keys(e).length;
  }
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!validate()) return;
    setLoading(true);
    try {
      await post("/auth/register", form);
      qc.clear();
      navigate("/app/projects/new", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && Array.isArray(err.details))
        setErrors(Object.fromEntries((err.details as { path: string; message: string }[]).map((d) => [d.path, d.message])));
      else setErrors({ form: errorMessage(err) });
    } finally {
      setLoading(false);
    }
  }
  return (
    <AuthLayout title="Create your account" subtitle={<>Already have one? <Link to="/login" className="text-accent-text hover:underline">Log in</Link></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Name" htmlFor="name" error={errors.name}>
          <Input id="name" value={form.name} onChange={(e) => set("name")(e.target.value)} autoComplete="name" autoFocus aria-invalid={!!errors.name} />
        </Field>
        <Field label="Work email" htmlFor="email" error={errors.email}>
          <Input id="email" type="email" value={form.email} onChange={(e) => set("email")(e.target.value)} autoComplete="email" aria-invalid={!!errors.email} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password} hint="At least 10 characters.">
          <PasswordInput id="password" value={form.password} onChange={set("password")} autoComplete="new-password" invalid={!!errors.password} />
        </Field>
        {errors.form && (
          <p role="alert" className="rounded-md border border-err/30 bg-err/[0.06] px-3 py-2 text-[13px] text-err">
            {errors.form}
          </p>
        )}
        <Button type="submit" variant="primary" loading={loading} className="h-9 w-full">
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
