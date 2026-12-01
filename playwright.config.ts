import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const port = "34067";
const baseURL = `http://127.0.0.1:${port}`;
const testDatabase = join(tmpdir(), `dil-dedektifi-browser-${randomUUID()}.sqlite`);

process.once("exit", () => {
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(`${testDatabase}${suffix}`, { force: true });
  }
});

export default defineConfig({
  testDir: "./tests",
  testMatch: "browser.spec.ts",
  timeout: 90_000,
  workers: 1,
  use: { baseURL, trace: "retain-on-failure" },
  webServer: {
    command: "npm start",
    url: baseURL,
    timeout: 90_000,
    reuseExistingServer: false,
    env: {
      DKT_PORT: port,
      DKT_DB_PATH: testDatabase,
      OPENAI_API_KEY: "",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
