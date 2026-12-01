import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ExcelJS, { type Buffer as ExcelBuffer } from "exceljs";
import {
  claimAiJob, closeDatabase, createSession, failAiJob, finishAiJob, finishSession,
  getDraft, getExpertDetail, getResult, listDrafts, listExpertSessions,
  readResults, retryResult, saveDraft, saveExpertDetail, taskIds,
} from "../src/lib/db";
import { buildWorkbook } from "../src/lib/export";
import { loadCurrentRubric } from "../src/lib/rubric";
import { scoreMock } from "../src/lib/scoring";
import type { SessionDetail } from "../src/lib/contracts";

function useDatabase(t: { after: (callback: () => void) => void }) {
  const path = mkdtempSync(join(tmpdir(), "dil-dedektifi-"));
  const state = { ...process.env };
  process.env.DKT_MODE = "demo";
  process.env.DKT_DB_PATH = join(path, "demo.sqlite");
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_ZDR_CONFIRMED;
  delete process.env.STUDY_RUBRIC_FILE;
  t.after(() => {
    closeDatabase();
    for (const key of ["DKT_MODE", "DKT_DB_PATH", "OPENAI_API_KEY", "OPENAI_ZDR_CONFIRMED", "STUDY_RUBRIC_FILE"]) {
      const value = state[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(path, { recursive: true, force: true });
  });
  return path;
}

function participant(code: string) {
  return createSession({ code, age: 66, clinicianCode: "U-01", parentConsent: true, childAssent: true });
}

function completed(session: SessionDetail, missing = false) {
  const answers = session.answers.map((answer, index) => ({
    ...answer,
    status: index === 0 ? "no_response" as const
      : missing && index === 1 ? "skipped" as const
      : missing && index === 2 ? "missing" as const : "answered" as const,
    text: index ? "=DEMO-2 Bir şey gördüm.\nİkinci satır çığ, ş, ğ, ü." : "",
    phonetic: "ə",
    target: "sol",
    note: "YALNIZ YEREL NOT",
  }));
  const saved = saveDraft(session.id, { revision: session.revision, currentIndex: 10, answers });
  const outgoing = answers.map(({ taskId, text, phonetic, target }) => ({
    taskId, text: text.replace("Bir şey gördüm.", "Gönderim kopyası."), phonetic, target,
  }));
  return finishSession(session.id, { reviewed: true, revision: saved.revision, outgoing });
}

function rate(id: string, expert: number) {
  const { session } = getExpertDetail(expert, id);
  const scores = Object.fromEntries(session.answers.map(({ taskId, status }) =>
    [taskId, status === "answered" ? expert - 1 : status === "no_response" ? 0 : null]));
  return saveExpertDetail(expert, id, { scores });
}

test("oturum yenilenir, eşzamanlı taslak korunur ve DKT puanları ayrı toplulaşır", (t) => {
  useDatabase(t);
  assert.throws(() => createSession({ code: "T01", age: 66, clinicianCode: "U-1", childAssent: true }), /onamı/);
  const session = participant("dd-01");
  assert.throws(() => participant("DD-01"), /daha önce/);
  assert.throws(() => finishSession(session.id, {
    reviewed: true, revision: 0, outgoing: session.answers,
  }), /durumu henüz/);
  const answers = session.answers.map((answer, index) => index === 1
    ? { ...answer, status: "answered", text: "Özgün yanıt" } : answer);
  assert.equal(saveDraft(session.id, { currentIndex: 1, answers, revision: 0 }).revision, 1);
  assert.throws(() => saveDraft(session.id, { currentIndex: 0, answers, revision: 0 }), /güncellendi/);
  closeDatabase();
  const reopened = getDraft(session.id);
  assert.equal(reopened.currentIndex, 1);
  assert.equal(reopened.answers[1].text, "Özgün yanıt");
  assert.equal(listDrafts().length, 1);
  completed(reopened);
  assert.deepEqual(finishSession(session.id, null), { id: session.id });
  assert.equal(listDrafts().length, 0);
  assert.equal(listExpertSessions(2)[0].submitted, false);
  rate(session.id, 1);
  rate(session.id, 2);
  const third = getExpertDetail(3, session.id);
  assert.equal(third.scores["01"], 0);
  assert.equal(third.scores["02"], null);
  assert.equal(getResult(session.id).expertMean, null);
  rate(session.id, 3);
  rate(session.id, 3);
  const result = getResult(session.id);
  assert.deepEqual(result.expertTotals, [0, 10, 20]);
  assert.equal(result.expertCount, 3);
  assert.equal(result.expertMean, 10);
  assert.equal(result.scoreRows[1].expertMean, 1);
});

test("puanlama kuyruğu kiralama, yeniden başlatma, hata ve tekrar işlemlerinde tek sonuç saklar", (t) => {
  useDatabase(t);
  const id = completed(participant("DD-02"), true).id;
  const first = claimAiJob()!;
  assert.equal(claimAiJob(), null);
  assert.equal(first.responses[0].text, "");
  assert.deepEqual(first.responses[1], { taskId: "02", status: "skipped", text: "" });
  assert.doesNotMatch(JSON.stringify(first), /YALNIZ YEREL|Bir şey gördüm/);
  const raw = new DatabaseSync(process.env.DKT_DB_PATH!);
  raw.prepare("UPDATE ai_jobs SET lease_until=? WHERE id=?").run("2000-01-01T00:00:00.000Z", id);
  raw.close();
  closeDatabase();
  const reclaimed = claimAiJob()!;
  assert.notEqual(reclaimed.lockToken, first.lockToken);
  assert.equal(reclaimed.attempts, 2);
  const scores = scoreMock(reclaimed);
  finishAiJob(first, { scores, source: "mock", model: "stale" });
  assert.equal(getResult(id).aiStatus, "processing");
  failAiJob(reclaimed, { message: "Test hatası" });
  assert.equal(getResult(id).aiStatus, "failed");
  retryResult(id);
  const retry = claimAiJob()!;
  assert.equal(retry.attempts, 1);
  assert.throws(() => finishAiJob(retry, { scores: { ...scores, "03": 0 }, source: "mock", model: "test" }), /uyumlu değil/);
  finishAiJob(retry, { scores, source: "mock", model: "test" });
  const result = getResult(id);
  assert.equal(result.aiStatus, "completed");
  assert.equal(result.aiTotal, null);
  assert.equal(result.aiScored, 9);
  assert.equal(result.scoreRows[0].aiScore, 0);
  assert.equal(result.scoreRows[1].aiScore, null);
  assert.equal(result.scoreRows[2].aiScore, null);
  assert.equal(claimAiJob(), null);
});

test("50 sentetik oturumdan tipleri doğru Excel çıkar, canlı yedek ayrı dosyaya geri yüklenir", async (t) => {
  const directory = useDatabase(t);
  for (let index = 1; index <= 50; index++) {
    completed(participant(`DD-${String(index).padStart(3, "0")}`), true);
  }
  let job;
  while ((job = claimAiJob())) {
    for (const expert of [1, 2, 3]) rate(job.id, expert);
    finishAiJob(job, { scores: scoreMock(job), source: "mock", model: "test" });
  }
  const bytes = await buildWorkbook(readResults());
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes.buffer as unknown as ExcelBuffer);
  const people = book.getWorksheet("Katılımcılar")!;
  const questions = book.getWorksheet("Soru Yanıtları")!;
  assert.equal(people.actualRowCount, 51);
  assert.equal(questions.actualRowCount, 551);
  assert.equal(people.getCell("L2").value, null);
  assert.equal(people.getCell("P2").value, "Simülasyon");
  assert.equal(questions.getCell("K2").value, 0);
  assert.equal(questions.getCell("K3").value, null);
  assert.equal(questions.getCell("O4").value, null);
  assert.equal(questions.getCell("G5").value, "=DEMO-2 Bir şey gördüm.\nİkinci satır çığ, ş, ğ, ü.");
  const backup = join(directory, "backup.sqlite");
  const restore = join(directory, "restored.sqlite");
  execFileSync(process.execPath, ["scripts/database.mjs", "backup", "demo", backup]);
  execFileSync(process.execPath, ["scripts/database.mjs", "restore", backup, restore]);
  assert.throws(() => execFileSync(process.execPath, ["scripts/database.mjs", "restore", backup, restore], { stdio: "ignore" }));
  process.env.DKT_DB_PATH = restore;
  assert.equal(readResults().length, 50);
  assert.deepEqual(readResults()[0].answers.map(({ taskId }) => taskId), taskIds);
});

test("eski puan anahtarlı taslak metinle kapanır ve geçmiş alanlar Excel'de kalır", async (t) => {
  useDatabase(t);
  const session = participant("DD-LEGACY");
  const rubric = session.rubric!;
  const legacy = {
    version: "sentetik-demo-v1",
    tasks: {
      ...rubric.tasks,
      "02": { ...rubric.tasks["02"], requiresTarget: true },
      "03": { ...rubric.tasks["03"], requiresTarget: true },
      "04": { ...rubric.tasks["04"], requiresPhonetic: true },
      "05": { ...rubric.tasks["05"], requiresTarget: true },
      "06": { ...rubric.tasks["06"], requiresTarget: true },
    },
  };
  const sqlite = new DatabaseSync(process.env.DKT_DB_PATH!);
  sqlite.prepare("INSERT INTO rubrics (version,payload) VALUES (?,?)").run(legacy.version, JSON.stringify(legacy));
  sqlite.prepare("UPDATE sessions SET rubric_version=? WHERE id=?").run(legacy.version, session.id);
  sqlite.prepare("UPDATE answers SET target=?,note=? WHERE session_id=? AND task_id='02'")
    .run("eski hedef", "eski not", session.id);
  sqlite.prepare("UPDATE answers SET phonetic=? WHERE session_id=? AND task_id='04'")
    .run("eski fonetik", session.id);
  sqlite.close();

  const text = "Çocuğun metin yanıtı";
  const answers = taskIds.map((taskId) => ({
    taskId, status: "answered", text,
    ...(taskId === "03" ? { note: "yeni yerel not" } : {}),
  }));
  const { revision } = saveDraft(session.id, { currentIndex: 10, revision: 0, answers });
  finishSession(session.id, {
    reviewed: true, revision, outgoing: answers.map(({ taskId }) => ({
      taskId, text, target: "gizli hedef", phonetic: "gizli fonetik", note: "gizli not",
    })),
  });
  const job = claimAiJob()!;
  assert.deepEqual(job.responses, taskIds.map((taskId) => ({ taskId, status: "answered", text })));
  assert.equal(job.rubric.version, legacy.version);
  const result = getResult(session.id);
  assert.equal(result.answers[1].target, "eski hedef");
  assert.equal(result.answers[1].note, "eski not");
  assert.equal(result.answers[2].note, "yeni yerel not");
  assert.equal(result.answers[3].phonetic, "eski fonetik");
  const workbook = new ExcelJS.Workbook();
  const bytes = await buildWorkbook([result]);
  await workbook.xlsx.load(bytes.buffer as unknown as ExcelBuffer);
  const sheet = workbook.getWorksheet("Soru Yanıtları")!;
  assert.equal(sheet.getCell("I3").value, "eski hedef");
  assert.equal(sheet.getCell("J3").value, "eski not");
  assert.equal(sheet.getCell("J4").value, "yeni yerel not");
  assert.equal(sheet.getCell("H5").value, "eski fonetik");
});

test("çalışma veritabanı anahtar olmadan başlatılmaz ve ZDR yokken çocuk verisi bekler", (t) => {
  const directory = useDatabase(t);
  const fixture = loadCurrentRubric("demo")!;
  process.env.DKT_MODE = "study";
  process.env.DKT_DB_PATH = join(directory, "study.sqlite");
  assert.throws(() => participant("DD-STUDY"), /puan anahtarı/);
  const path = join(directory, "study-test-rubric.json");
  writeFileSync(path, JSON.stringify({ ...fixture, version: "integration-test-v1" }));
  process.env.STUDY_RUBRIC_FILE = path;
  process.env.OPENAI_API_KEY = "not-a-real-key";
  const id = completed(participant("DD-STUDY")).id;
  assert.equal(getResult(id).aiStatus, "blocked");
  assert.match(getResult(id).aiMessage!, /Zero Data Retention/);
  assert.equal(claimAiJob(), null);
  process.env.DKT_MODE = "demo";
  assert.throws(() => readResults(), /farklı bir çalışma moduna ait/);
});
