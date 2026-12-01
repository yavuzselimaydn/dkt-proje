import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  answerLabels, type AiJob, type AiSource, type AiStatus, type Answer,
  type AnswerStatus, type DataMode, type ExpertDetail, type ExpertSession,
  type OutgoingAnswer, type ResultDetail, type Rubric, type ScoreMap,
  type SessionDetail, type SessionSummary,
} from "./contracts";
import { loadCurrentRubric } from "./rubric";
import { scoringConfig } from "./scoring";
import stimuli from "./stimuli.json";

export class InputError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

export const taskIds = stimuli.tasks.map((task) => task.id);
export const experts = [1, 2, 3].map((id) => ({ id, name: `DKT ${id}` }));
const codePattern = /^[a-z0-9_-]{2,48}$/i;
let connection: { path: string; mode: DataMode; db: DatabaseSync } | undefined;

export function getMode(): DataMode {
  return process.env.DKT_MODE === "study" ? "study" : "demo";
}

function atomic<T>(db: DatabaseSync, run: () => T, readOnly = false): T {
  db.exec(readOnly ? "BEGIN" : "BEGIN IMMEDIATE");
  try {
    const value = run();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function database(): DatabaseSync {
  const mode = getMode();
  const path = resolve(process.env.DKT_DB_PATH || `data/${mode}.sqlite`);
  if (connection?.path === path && connection.mode === mode) return connection.db;
  closeDatabase();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path, { timeout: 5_000 });
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
    const version = db.prepare("PRAGMA user_version").get()?.user_version;
    if (version === 0) {
      atomic(db, () => {
        db.exec(`
        CREATE TABLE IF NOT EXISTS app_settings (
          name TEXT PRIMARY KEY, value TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS rubrics (
          version TEXT PRIMARY KEY, payload TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, age INTEGER NOT NULL CHECK(age BETWEEN 60 AND 72),
          clinician_code TEXT NOT NULL, parent_consent INTEGER NOT NULL CHECK(parent_consent=1),
          child_assent INTEGER NOT NULL CHECK(child_assent=1),
          current_index INTEGER NOT NULL DEFAULT 0 CHECK(current_index BETWEEN 0 AND 10),
          revision INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL, finished_at TEXT,
          rubric_version TEXT NOT NULL REFERENCES rubrics(version), stimulus_version TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS answers (
          session_id TEXT NOT NULL REFERENCES sessions(id),
          task_id TEXT NOT NULL CHECK(task_id IN ('01','02','03','04','05','06','07','08','09','10','11')),
          status TEXT NOT NULL CHECK(status IN ('pending','answered','no_response','skipped','missing')),
          text TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
          phonetic TEXT NOT NULL DEFAULT '', target TEXT NOT NULL DEFAULT '',
          PRIMARY KEY(session_id, task_id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS assessments (
          session_id TEXT NOT NULL REFERENCES sessions(id),
          expert_id INTEGER NOT NULL CHECK(expert_id BETWEEN 1 AND 3),
          scores_json TEXT NOT NULL, submitted_at TEXT NOT NULL,
          PRIMARY KEY(session_id, expert_id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS ai_jobs (
          id TEXT PRIMARY KEY REFERENCES sessions(id), outgoing_json TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('queued','processing','completed','failed','blocked')),
          message TEXT, available_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
          lock_token TEXT, lease_until TEXT,
          scores_json TEXT, source TEXT CHECK(source IN ('mock','openai')), model TEXT,
          completed_at TEXT
        ) STRICT;
        CREATE INDEX IF NOT EXISTS ai_jobs_runnable ON ai_jobs(status, available_at, lease_until);
        PRAGMA user_version=1;
        `);
        db.prepare("INSERT OR IGNORE INTO app_settings (name,value) VALUES ('mode',?)").run(mode);
      });
    } else if (version !== 1) {
      throw new Error("Veritabanı sürümü desteklenmiyor.");
    }
    if (db.prepare("SELECT value FROM app_settings WHERE name='mode'").get()?.value !== mode) {
      throw new Error("Veritabanı farklı bir çalışma moduna ait.");
    }
  } catch (error) {
    db.close();
    throw error;
  }
  connection = { path, mode, db };
  return db;
}

export function closeDatabase() {
  connection?.db.close();
  connection = undefined;
}

type SessionRow = {
  id: string; code: string; age: number; clinician_code: string;
  parent_consent: number; child_assent: number; current_index: number;
  created_at: string; finished_at: string | null; rubric_version: string;
  stimulus_version: string; revision: number;
};
type JobRow = {
  id: string; status: AiStatus; message: string | null; attempts: number;
  outgoing_json: string; scores_json: string | null; source: AiSource | null;
  model: string | null;
};

function summarize(row: SessionRow): SessionSummary {
  return {
    id: row.id, code: row.code, age: row.age, clinicianCode: row.clinician_code,
    parentConsent: row.parent_consent === 1, childAssent: row.child_assent === 1,
    currentIndex: row.current_index, createdAt: row.created_at, finishedAt: row.finished_at,
    rubricVersion: row.rubric_version, revision: row.revision,
  };
}

function sessionRow(db: DatabaseSync, id: string): SessionRow {
  const row = db.prepare("SELECT * FROM sessions WHERE id=?").get(id);
  if (!row) throw new InputError("Oturum bulunamadı.", 404);
  return row as unknown as SessionRow;
}

function rubricFor(db: DatabaseSync, version: string): Rubric {
  const row = db.prepare("SELECT payload FROM rubrics WHERE version=?").get(version);
  if (!row) throw new Error("Oturumun puan anahtarı bulunamadı.");
  return JSON.parse(row.payload as string) as Rubric;
}

function answersFor(db: DatabaseSync, id: string): Answer[] {
  return db.prepare(`
    SELECT task_id AS taskId, status, text, note, phonetic, target
    FROM answers WHERE session_id=? ORDER BY task_id
  `).all(id) as unknown as Answer[];
}

function detail(db: DatabaseSync, row: SessionRow): SessionDetail {
  return { ...summarize(row), answers: answersFor(db, row.id), rubric: rubricFor(db, row.rubric_version) };
}

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new InputError("Gönderilen veri okunamadı.");
  }
  return input as Record<string, unknown>;
}

function field(value: unknown, length: number, label: string): string {
  if (typeof value !== "string" || value.length > length || value.includes("\0")) {
    throw new InputError(`${label} alanı geçersiz veya çok uzun.`);
  }
  return value;
}

function studyCode(value: unknown, label: string): string {
  const code = field(value, 48, label).trim();
  if (!codePattern.test(code)) {
    throw new InputError(`${label} 2–48 karakter olmalı. Harf, rakam, tire veya alt çizgi kullanın.`);
  }
  return code.toUpperCase();
}

function taskObjects(value: unknown): Map<string, Record<string, unknown>> {
  if (!Array.isArray(value) || value.length !== taskIds.length) {
    throw new InputError("11 görev için ayrı kayıt gerekli.");
  }
  const entries = new Map<string, Record<string, unknown>>();
  for (const entry of value) {
    const item = object(entry);
    const id = item.taskId;
    if (typeof id !== "string" || !taskIds.includes(id) || entries.has(id)) {
      throw new InputError("Görev eşleşmeleri geçersiz.");
    }
    entries.set(id, item);
  }
  return entries;
}

function verifyRevision(value: unknown, row: SessionRow) {
  if (value !== row.revision) {
    throw new InputError("Oturum başka bir ekranda güncellendi. Güncel kaydı yeniden açın.", 409);
  }
}

export function listDrafts(): SessionSummary[] {
  const rows = database().prepare("SELECT * FROM sessions WHERE finished_at IS NULL ORDER BY created_at DESC").all();
  return (rows as unknown as SessionRow[]).map(summarize);
}

export function createSession(input: unknown): SessionDetail {
  const { code, age, clinicianCode, parentConsent, childAssent } = object(input);
  const normalizedCode = studyCode(code, "Katılımcı kodu");
  const normalizedClinician = studyCode(clinicianCode, "Uygulayıcı kodu");
  if (typeof age !== "number" || !Number.isInteger(age) || age < 60 || age > 72) {
    throw new InputError("Yaşı 60–72 arasında tam ay olarak girin.");
  }
  if (parentConsent !== true || childAssent !== true) {
    throw new InputError("Ebeveyn onamı ve çocuğun katılım kabulü gerekli.");
  }
  const rubric = loadCurrentRubric(getMode());
  if (!rubric) throw new InputError("Araştırma puan anahtarı henüz kurulmadı.", 409);
  const db = database();
  return atomic(db, () => {
    if (db.prepare("SELECT id FROM sessions WHERE code=?").get(normalizedCode)) {
      throw new InputError("Bu katılımcı kodu daha önce kullanılmış.", 409);
    }
    const payload = JSON.stringify(rubric);
    const stored = db.prepare("SELECT payload FROM rubrics WHERE version=?").get(rubric.version);
    if (stored && stored.payload !== payload) {
      throw new InputError("Puan anahtarı değişti. Yeni içerik için yeni bir sürüm adı kullanın.", 409);
    }
    db.prepare("INSERT OR IGNORE INTO rubrics (version,payload) VALUES (?,?)").run(rubric.version, payload);
    const id = randomUUID();
    db.prepare(`
      INSERT INTO sessions (id,code,age,clinician_code,parent_consent,child_assent,created_at,rubric_version,stimulus_version)
      VALUES (?,?,?,?,1,1,?,?,?)
    `).run(id, normalizedCode, age, normalizedClinician, new Date().toISOString(), rubric.version, stimuli.version);
    const insert = db.prepare("INSERT INTO answers (session_id,task_id,status) VALUES (?,?, 'pending')");
    for (const taskId of taskIds) insert.run(id, taskId);
    return detail(db, sessionRow(db, id));
  });
}

export function getDraft(id: string): SessionDetail {
  const db = database();
  return atomic(db, () => {
    const row = sessionRow(db, id);
    if (row.finished_at) throw new InputError("Bu oturum kapatılmış.", 409);
    return detail(db, row);
  }, true);
}

export function saveDraft(id: string, input: unknown): { saved: true; revision: number } {
  const { currentIndex, answers, revision } = object(input);
  if (typeof currentIndex !== "number" || !Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex >= taskIds.length) {
    throw new InputError("Açık görev numarası geçersiz.");
  }
  const entries = taskObjects(answers);
  const rows = taskIds.map((taskId) => {
    const item = entries.get(taskId)!;
    const status = item.status;
    if (typeof status !== "string" || !Object.hasOwn(answerLabels, status)) {
      throw new InputError("Görev durumu geçersiz.");
    }
    return {
      taskId,
      status,
      text: field(item.text, 8000, "Yanıt"),
      note: item.note === undefined ? null : field(item.note, 4000, "Uygulayıcı notu"),
    };
  });
  const db = database();
  return atomic(db, () => {
    const row = sessionRow(db, id);
    if (row.finished_at) throw new InputError("Bu oturum kapatılmış.", 409);
    verifyRevision(revision, row);
    db.prepare("UPDATE sessions SET current_index=?, revision=revision+1 WHERE id=?").run(currentIndex, id);
    const update = db.prepare(`
      UPDATE answers SET status=?,text=?,note=COALESCE(?,note)
      WHERE session_id=? AND task_id=?
    `);
    for (const item of rows) {
      update.run(item.status, item.text, item.note, id, item.taskId);
    }
    return { saved: true, revision: row.revision + 1 };
  });
}

export function finishSession(id: string, input: unknown): { id: string } {
  const db = database();
  return atomic(db, () => {
    const row = sessionRow(db, id);
    if (row.finished_at) return { id };
    const { outgoing, reviewed, revision } = object(input);
    verifyRevision(revision, row);
    if (reviewed !== true) throw new InputError("Gönderilecek yanıt kopyasını inceleyip onaylayın.");
    const entries = taskObjects(outgoing);
    const responses = answersFor(db, id).map((answer): OutgoingAnswer & { status: AnswerStatus } => {
      const { taskId, status } = answer;
      if (status === "pending") throw new InputError(`${taskId}. görevin durumu henüz girilmemiş.`);
      if (status !== "answered") return { taskId, status, text: "" };
      const copy = entries.get(taskId)!;
      const text = field(copy.text, 8000, "Yanıt");
      if (!answer.text.trim() || !text.trim()) {
        throw new InputError(`${taskId}. görevin özgün yanıtını ve gönderim kopyasını girin.`);
      }
      return { taskId, status, text };
    });
    const stamp = new Date().toISOString();
    const config = scoringConfig(getMode());
    db.prepare("UPDATE sessions SET finished_at=?, revision=revision+1 WHERE id=?").run(stamp, id);
    db.prepare("INSERT INTO ai_jobs (id,outgoing_json,status,message,available_at) VALUES (?,?,?,?,?)")
      .run(id, JSON.stringify(responses), config.aiMode === "blocked" ? "blocked" : "queued", config.aiReason, stamp);
    return { id };
  });
}

function closedRow(db: DatabaseSync, id: string): SessionRow {
  const row = sessionRow(db, id);
  if (!row.finished_at) throw new InputError("Bu oturum henüz kapatılmadı.", 404);
  return row;
}

function closedRows(db: DatabaseSync): SessionRow[] {
  return db.prepare("SELECT * FROM sessions WHERE finished_at IS NOT NULL ORDER BY finished_at DESC, code")
    .all() as unknown as SessionRow[];
}

function assessment(db: DatabaseSync, expertId: number, sessionId: string): ScoreMap | undefined {
  const row = db.prepare("SELECT scores_json FROM assessments WHERE session_id=? AND expert_id=?").get(sessionId, expertId);
  return row ? JSON.parse(row.scores_json as string) as ScoreMap : undefined;
}

export function listExpertSessions(expertId: number): ExpertSession[] {
  const db = database();
  return atomic(db, () =>
    closedRows(db).map((row) => ({ ...summarize(row), submitted: Boolean(assessment(db, expertId, row.id)) })), true);
}

function expertDetail(db: DatabaseSync, expertId: number, id: string): ExpertDetail {
  const session = detail(db, closedRow(db, id));
  const scores = assessment(db, expertId, id);
  const empty = Object.fromEntries(session.answers.map((answer) => [answer.taskId, answer.status === "no_response" ? 0 : null]));
  return { session, scores: scores ?? empty, submitted: Boolean(scores) };
}

export function getExpertDetail(expertId: number, id: string): ExpertDetail {
  const db = database();
  return atomic(db, () => expertDetail(db, expertId, id), true);
}

function validateScores(input: unknown, responses: Array<{ taskId: string; status: AnswerStatus }>): ScoreMap {
  const scores = object(input);
  if (Object.keys(scores).length !== taskIds.length) throw new InputError("11 görev puanı gerekli.");
  const result: ScoreMap = {};
  for (const { taskId, status } of responses) {
    const value = scores[taskId];
    const valid = status === "answered" ? value === 0 || value === 1 || value === 2 :
      status === "no_response" ? value === 0 : value === null;
    if (!valid) throw new InputError(`${taskId}. görevin puanı durumuyla uyumlu değil.`);
    result[taskId] = value as number | null;
  }
  return result;
}

export function saveExpertDetail(expertId: number, id: string, input: unknown): ExpertDetail {
  const { scores } = object(input);
  const db = database();
  return atomic(db, () => {
    closedRow(db, id);
    const checked = validateScores(scores, answersFor(db, id));
    db.prepare(`
      INSERT INTO assessments (session_id,expert_id,scores_json,submitted_at) VALUES (?,?,?,?)
      ON CONFLICT(session_id,expert_id) DO UPDATE SET scores_json=excluded.scores_json, submitted_at=excluded.submitted_at
    `).run(id, expertId, JSON.stringify(checked), new Date().toISOString());
    return expertDetail(db, expertId, id);
  });
}

function mean(scores: (number | null)[]): number | null {
  if (scores.some((value) => value === null)) return null;
  return (scores as number[]).reduce((sum, value) => sum + value, 0) / scores.length;
}

function total(scores?: ScoreMap): number | null {
  if (!scores) return null;
  const values = taskIds.map((id) => scores[id] ?? null);
  if (values.some((value) => value === null)) return null;
  return (values as number[]).reduce((sum, value) => sum + value, 0);
}

function resultDetail(db: DatabaseSync, row: SessionRow): ResultDetail {
  const reviews = experts.map((expert) => assessment(db, expert.id, row.id));
  const job = db.prepare("SELECT * FROM ai_jobs WHERE id=?").get(row.id) as unknown as JobRow;
  const aiScores = job.scores_json ? JSON.parse(job.scores_json) as ScoreMap : undefined;
  const totals = reviews.map(total);
  return {
    ...summarize(row), expertCount: reviews.filter(Boolean).length, expertTotals: totals,
    expertMean: mean(totals), aiTotal: total(aiScores),
    aiScored: aiScores ? taskIds.filter((id) => aiScores[id] != null).length : 0,
    aiStatus: job.status, aiSource: job.source, aiMessage: job.message, aiModel: job.model,
    stimulusVersion: row.stimulus_version, answers: answersFor(db, row.id),
    scoreRows: taskIds.map((taskId) => {
      const expertScores = reviews.map((scores) => scores?.[taskId] ?? null);
      return { taskId, expertScores, expertMean: mean(expertScores), aiScore: aiScores?.[taskId] ?? null };
    }),
  };
}

export function readResults(): ResultDetail[] {
  const db = database();
  return atomic(db, () => closedRows(db).map((row) => resultDetail(db, row)), true);
}

export function getResult(id: string): ResultDetail {
  const db = database();
  return atomic(db, () => resultDetail(db, closedRow(db, id)), true);
}

export function retryResult(id: string) {
  const db = database();
  const config = scoringConfig(getMode());
  if (config.aiMode === "blocked") throw new InputError(config.aiReason ?? "AI yapılandırması eksik.", 409);
  const result = db.prepare(`
    UPDATE ai_jobs SET status='queued',message=NULL,attempts=0,available_at=?
    WHERE id=? AND status='failed'
  `).run(new Date().toISOString(), id);
  if (result.changes !== 1) throw new InputError("Yalnızca hata alan puanlama yeniden başlatılabilir.", 409);
  return { id };
}

export function unblockAiJobs() {
  database().prepare("UPDATE ai_jobs SET status='queued',message=NULL,available_at=? WHERE status='blocked'")
    .run(new Date().toISOString());
}

export function claimAiJob(): AiJob | null {
  const db = database();
  return atomic(db, () => {
    const now = new Date();
    const stamp = now.toISOString();
    const row = db.prepare(`
      SELECT * FROM ai_jobs WHERE (status='queued' AND available_at<=?)
        OR (status='processing' AND lease_until<=?)
      ORDER BY available_at, id LIMIT 1
    `).get(stamp, stamp) as unknown as JobRow | undefined;
    if (!row) return null;
    const lockToken = randomUUID();
    db.prepare(`
      UPDATE ai_jobs SET status='processing', attempts=attempts+1, lock_token=?, lease_until=?, message=NULL WHERE id=?
    `).run(lockToken, new Date(now.getTime() + 5 * 60_000).toISOString(), row.id);
    const session = sessionRow(db, row.id);
    return {
      id: row.id, lockToken, attempts: row.attempts + 1, code: session.code,
      rubric: rubricFor(db, session.rubric_version), responses: JSON.parse(row.outgoing_json) as AiJob["responses"],
    };
  });
}

export function finishAiJob(job: AiJob, result: { scores: ScoreMap; source: AiSource; model: string }): void {
  const checked = validateScores(result.scores, job.responses);
  database().prepare(`
    UPDATE ai_jobs SET status='completed',message=NULL,scores_json=?,source=?,model=?,completed_at=?,
      lock_token=NULL,lease_until=NULL WHERE id=? AND status='processing' AND lock_token=?
  `).run(JSON.stringify(checked), result.source, result.model, new Date().toISOString(), job.id, job.lockToken);
}

export function failAiJob(job: AiJob, options: {message: string; retryAt?: string; blocked?: boolean}): void {
  const { message, retryAt, blocked } = options;
  database().prepare(`
    UPDATE ai_jobs SET status=?,message=?,available_at=?,lock_token=NULL,lease_until=NULL
    WHERE id=? AND status='processing' AND lock_token=?
  `).run(blocked ? "blocked" : retryAt ? "queued" : "failed", message, retryAt ?? new Date().toISOString(), job.id, job.lockToken);
}
