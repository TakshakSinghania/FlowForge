import { lazy, Suspense, useEffect } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { Spinner, Toaster } from "./components/ui/feedback";
import { ConfirmHost } from "./components/ui/dialog";
import { ApiError } from "./lib/api";
import { useMe, useProjects } from "./lib/queries";
import { useUi } from "./store/ui";
import { Landing } from "./pages/Landing";
import { Login, Register } from "./pages/Auth";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Jobs = lazy(() => import("./pages/Jobs"));
const JobDetail = lazy(() => import("./pages/JobDetail"));
const Workflows = lazy(() => import("./pages/Workflows"));
const WorkflowDetail = lazy(() => import("./pages/WorkflowDetail"));
const WorkflowBuilder = lazy(() => import("./pages/WorkflowBuilder"));
const Schedules = lazy(() => import("./pages/Schedules"));
const DeadLetter = lazy(() => import("./pages/DeadLetter"));
const Workers = lazy(() => import("./pages/Workers"));
const Queues = lazy(() => import("./pages/Queues"));
const WorkerDetail = lazy(() => import("./pages/WorkerDetail"));
const Settings = lazy(() => import("./pages/Settings"));
const NewProject = lazy(() => import("./pages/NewProject"));
const Docs = lazy(() => import("./pages/Docs"));

const Loading = () => (
  <div className="grid min-h-[50vh] place-items-center">
    <Spinner />
  </div>
);

/** Requires a session; picks a valid current project (or sends the user to create one). */
function RequireAuth() {
  const me = useMe();
  const projects = useProjects();
  const { projectId, setProject } = useUi();
  const location = useLocation();
  useEffect(() => {
    if (!projects.data) return;
    if (!projects.data.some((p) => p.id === projectId)) setProject(projects.data[0]?.id ?? null);
  }, [projects.data, projectId, setProject]);

  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (me.isLoading || projects.isLoading) return <Loading />;
  if (me.error || projects.error) return <Navigate to="/login" replace />;
  if (projects.data?.length === 0 && location.pathname !== "/app/projects/new") return <Navigate to="/app/projects/new" replace />;
  if (projects.data?.length && !projects.data.some((p) => p.id === projectId)) return <Loading />;
  return <Outlet />;
}

export function App() {
  return (
    <>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/docs" element={<Docs />} />
          <Route element={<RequireAuth />}>
            <Route path="/app/projects/new" element={<NewProject />} />
            <Route path="/app" element={<AppShell />}>
              <Route index element={<Dashboard />} />
              <Route path="jobs" element={<Jobs />} />
              <Route path="jobs/:id" element={<JobDetail />} />
              <Route path="workflows" element={<Workflows />} />
              <Route path="workflows/new" element={<WorkflowBuilder />} />
              <Route path="workflows/:id" element={<WorkflowDetail />} />
              <Route path="schedules" element={<Schedules />} />
              <Route path="dead-letter" element={<DeadLetter />} />
              <Route path="queues" element={<Queues />} />
              <Route path="workers" element={<Workers />} />
              <Route path="workers/:id" element={<WorkerDetail />} />
              <Route path="settings" element={<Settings />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <Toaster />
      <ConfirmHost />
    </>
  );
}

function NotFound() {
  return (
    <div className="grid min-h-screen place-items-center px-6 text-center">
      <div>
        <p className="font-mono text-[13px] text-muted">404</p>
        <h1 className="mt-2 text-xl font-semibold">This page doesn’t exist</h1>
        <a href="/" className="mt-4 inline-block text-[13px] text-accent-text hover:underline">
          Back to FlowForge
        </a>
      </div>
    </div>
  );
}
