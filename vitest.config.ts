import { defineConfig } from "vitest/config";

const testEnv = {
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? `postgresql://${process.env.USER}@localhost:5432/flowforge_test`,
  REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/3",
  REDIS_PREFIX: "fft:",
  WEB_ORIGINS: "http://localhost:5173",
};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["packages/*/test/**/*.unit.test.ts", "apps/{api,worker,scheduler}/test/**/*.unit.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "integration",
          include: ["packages/*/test/**/*.int.test.ts", "apps/{api,worker,scheduler}/test/**/*.int.test.ts", "tests/**/*.int.test.ts"],
          environment: "node",
          env: testEnv,
          // one shared test database: run files serially, tests inside a file serially
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      "apps/web/vitest.config.ts",
    ],
  },
});
