import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
process.umask(0o077);

const [mode, dev] = process.argv.slice(2);
if (!["demo", "study"].includes(mode) || (dev && dev !== "--dev")) {
  throw new Error("Çalıştırma modu demo veya study olmalı.");
}
const [major, minor] = process.versions.node.split(".").map(Number);
if (major !== 24 || minor < 15) {
  throw new Error("Node.js 24 LTS (24.15 veya sonrası) gerekli. Kurulum için README.md dosyasına bakın.");
}
if (existsSync(".env")) process.loadEnvFile(".env");
if (!dev && !existsSync(".next/BUILD_ID")) throw new Error("İlk çalıştırmada npm run build komutunu kullanın.");
const port = Number(process.env.DKT_PORT || "3000");
if (!Number.isInteger(port) || port < 1024 || port > 65_535) throw new Error("DKT_PORT geçersiz.");

const env = {
  ...process.env,
  DKT_MODE: mode,
  DKT_DB_PATH: resolve(process.env.DKT_DB_PATH || `data/${mode}.sqlite`),
  NEXT_TELEMETRY_DISABLED: "1",
};
const web = spawn(process.execPath, [
  "node_modules/next/dist/bin/next", dev ? "dev" : "start", "--hostname", "127.0.0.1", "--port", String(port),
], { env, stdio: "inherit" });
const worker = spawn(process.execPath, ["--import", "tsx", "src/lib/worker.ts"], { env, stdio: "inherit" });

const children = [web, worker];
let stopping = false;
function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
  const timer = setTimeout(() => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }, 5_000);
  timer.unref();
}

for (const child of children) {
  child.once("error", () => stop(1));
  child.once("exit", (code) => stop(code || 1));
}
process.once("SIGINT", () => stop(0));
process.once("SIGTERM", () => stop(0));
