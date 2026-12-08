import { defineConfig } from "tsup";

// Production bundle for apps/api, apps/worker, apps/scheduler (run from the app's directory).
// Workspace packages ship TypeScript source, so they are inlined; npm dependencies stay external.
export default defineConfig({
  entry: ["src/main.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  clean: true,
  sourcemap: true,
  noExternal: [/^@flowforge\//],
  // every npm package stays external (incl. transitive deps of workspace packages, e.g. pg); node_modules ships alongside
  skipNodeModulesBundle: true,
});
