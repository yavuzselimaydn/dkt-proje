export type DataMode = "demo" | "study";
export type AnswerStatus = "pending" | "answered" | "no_response" | "skipped" | "missing";
export type AiMode = "mock" | "openai" | "blocked";
export type AiSource = "mock" | "openai";
export type AiStatus = "queued" | "processing" | "completed" | "failed" | "blocked";
export type ScoreMap = Record<string, number | null>;

export interface OutgoingAnswer {
  taskId: string;
  text: string;
}

export interface Answer extends OutgoingAnswer {
  status: AnswerStatus;
  note: string;
  phonetic: string;
  target: string;
}

export interface RubricItem {
  criteria: Record<"0" | "1" | "2", string>;
  instructions?: string;
  requiresPhonetic?: boolean;
  requiresTarget?: boolean;
  examples?: string[];
}

export interface Rubric {
  version: string;
  tasks: Record<string, RubricItem>;
}

export interface SessionSummary {
  id: string;
  code: string;
  age: number;
  clinicianCode: string;
  parentConsent: boolean;
  childAssent: boolean;
  currentIndex: number;
  createdAt: string;
  finishedAt: string | null;
  rubricVersion: string;
  revision: number;
}

export interface SessionDetail extends SessionSummary {
  answers: Answer[];
  rubric: Rubric | null;
}

export interface ExpertProfile {
  id: number;
  name: string;
}

export interface AppState {
  mode: DataMode;
  aiMode: AiMode;
  aiReason: string | null;
  rubricVersion: string | null;
  drafts: SessionSummary[];
  experts: ExpertProfile[];
}

export interface ExpertSession extends SessionSummary {
  submitted: boolean;
}

export interface ExpertDetail {
  session: SessionDetail;
  scores: ScoreMap;
  submitted: boolean;
}

export interface ResultSummary extends SessionSummary {
  expertCount: number;
  expertTotals: (number | null)[];
  expertMean: number | null;
  aiTotal: number | null;
  aiScored: number;
  aiStatus: AiStatus;
  aiSource: AiSource | null;
  aiMessage: string | null;
}

export interface ScoreRow {
  taskId: string;
  expertScores: (number | null)[];
  expertMean: number | null;
  aiScore: number | null;
}

export interface ResultDetail extends ResultSummary {
  answers: Answer[];
  scoreRows: ScoreRow[];
  aiModel: string | null;
  stimulusVersion: string;
}

export interface AiJob {
  id: string;
  lockToken: string;
  attempts: number;
  code: string;
  rubric: Rubric;
  responses: Array<OutgoingAnswer & { status: AnswerStatus }>;
}

export const answerLabels: Record<AnswerStatus, string> = {
  pending: "Bekliyor",
  answered: "Yanıtlandı",
  no_response: "Yeterli fırsat verildi, yanıt yok",
  skipped: "Atlandı",
  missing: "Gözlem eksik",
};

export const aiStatusLabels: Record<AiStatus, string> = {
  queued: "Bekliyor",
  processing: "Puanlanıyor",
  completed: "Tamamlandı",
  failed: "Hata",
  blocked: "Yapılandırma bekliyor",
};
