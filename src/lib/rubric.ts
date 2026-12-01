import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Rubric } from "./contracts";
import stimuli from "./stimuli.json";

const demoVersions = new Set(["sentetik-demo-v1", "sentetik-demo-v2"]);
const taskIds = stimuli.tasks.map(({ id }) => id);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function parseRubric(value: unknown): Rubric {
  const rubric = record(value);
  const version = rubric?.version;
  if (typeof version !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(version)) {
    throw new Error("Puan anahtarında geçerli bir version değeri gerekli.");
  }

  const inputTasks = record(rubric?.tasks);
  if (!inputTasks || Object.keys(inputTasks).length !== taskIds.length) {
    throw new Error("Puan anahtarında 01–11 numaralı 11 görev gerekli.");
  }

  const tasks: Rubric["tasks"] = {};
  for (const id of taskIds) {
    const item = record(inputTasks[id]);
    const criteria = record(item?.criteria);
    if (!item || !criteria || Object.keys(criteria).length !== 3 ||
        !nonemptyString(criteria["0"]) || !nonemptyString(criteria["1"]) ||
        !nonemptyString(criteria["2"])) {
      throw new Error(`Puan anahtarında ${id}. görevin 0, 1 ve 2 ölçütleri gerekli.`);
    }
    const { instructions, requiresTarget, requiresPhonetic, examples } = item;
    if ((instructions !== undefined && !nonemptyString(instructions)) ||
        (requiresTarget !== undefined && typeof requiresTarget !== "boolean") ||
        (requiresPhonetic !== undefined && typeof requiresPhonetic !== "boolean") ||
        (examples !== undefined && (!Array.isArray(examples) || !examples.every(nonemptyString)))) {
      throw new Error(`Puan anahtarında ${id}. görevin yönerge, kanıt veya örnek alanları geçersiz.`);
    }
    tasks[id] = {
      criteria: { "0": criteria["0"], "1": criteria["1"], "2": criteria["2"] },
      instructions,
      requiresTarget,
      requiresPhonetic,
      examples,
    };
  }
  return { version, tasks };
}

export function loadCurrentRubric(mode: "demo" | "study"): Rubric | null {
  const configuredPath = process.env.STUDY_RUBRIC_FILE?.trim();
  const path = resolve(mode === "demo" ? "config/rubrics/demo.json" : configuredPath || "config/rubrics/study.json");
  if (mode === "study" && !configuredPath && !existsSync(path)) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`Puan anahtarı okunamadı ya da geçerli JSON içermiyor (${path}).`);
  }
  const rubric = parseRubric(raw);
  if (mode === "study" && demoVersions.has(rubric.version)) {
    throw new Error("Sentetik deneme anahtarı araştırma oturumlarında kullanılamaz.");
  }
  return rubric;
}
