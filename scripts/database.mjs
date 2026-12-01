import { closeSync, existsSync, mkdirSync, openSync, unlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

process.umask(0o077);

async function copyDatabase(from, to, expectedMode) {
  if (!existsSync(from)) throw new Error(`Kaynak veritabanı bulunamadı: ${from}`);
  if (from === to) throw new Error("Kaynak ve hedef farklı konumlarda olmalı.");
  const source = new DatabaseSync(from, { readOnly: true, timeout: 5_000 });
  try {
    const validSchema = source.prepare("PRAGMA user_version").get()?.user_version === 1;
    const validData = source.prepare("PRAGMA quick_check").get()?.quick_check === "ok";
    if (!validSchema || !validData) throw new Error("Kaynak geçerli bir DilDedektifi veritabanı değil.");
    const mode = source.prepare("SELECT value FROM app_settings WHERE name='mode'").get()?.value;
    if (!["demo", "study"].includes(mode) || (expectedMode && mode !== expectedMode)) {
      throw new Error("Kaynak veritabanının çalışma modu eşleşmiyor.");
    }
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    closeSync(openSync(to, "wx", 0o600));
    try {
      await backup(source, to);
    } catch (error) {
      unlinkSync(to);
      throw error;
    }
  } finally {
    source.close();
  }
  console.log(to);
}

try {
  const [action, first, second] = process.argv.slice(2);
  if (action === "backup" && ["demo", "study"].includes(first)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const from = resolve(process.env.DKT_DB_PATH || `data/${first}.sqlite`);
    await copyDatabase(from, resolve(second || `backups/${first}-${stamp}.sqlite`), first);
  } else if (action === "restore" && first && second) {
    await copyDatabase(resolve(first), resolve(second));
  } else {
    throw new Error("Kullanım: npm run backup -- demo|study [hedef] veya npm run restore -- kaynak hedef");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Veritabanı kopyalanamadı.");
  process.exitCode = 1;
}
