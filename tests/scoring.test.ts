import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { AiJob } from "../src/lib/contracts";
import { loadCurrentRubric, parseRubric } from "../src/lib/rubric";
import {
  buildOpenAIRequest,
  DEFAULT_MODEL,
  parseScores,
  scoreMock,
  scoreOpenAI,
  scoringConfig,
  ScoringError,
} from "../src/lib/scoring";
import stimuli from "../src/lib/stimuli.json";

function fixture(): AiJob {
  const rubric = loadCurrentRubric("demo");
  assert.ok(rubric);
  return {
    id: "private-session-id",
    lockToken: "private-owner-token",
    attempts: 1,
    code: "DEMO-CASE",
    rubric,
    responses: stimuli.tasks.map(({ id }, index) => ({
      taskId: id,
      status: index === 1 ? "no_response" : index === 2 ? "skipped" : index === 3 ? "missing" : "answered",
      text: index === 0 ? "Güvenli DEMO-2" : index < 4 ? "private-non-answer-text" : "Türkçe demo",
      phonetic: index === 0 ? "ɟyvenli" : "",
      target: index === 0 ? "sol panel" : "",
    })),
  };
}

async function withProviderSettings(run: () => Promise<void>) {
  const keys = ["OPENAI_API_KEY", "OPENAI_ZDR_CONFIRMED", "OPENAI_MODEL"];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_MODEL;
  delete process.env.OPENAI_ZDR_CONFIRMED;
  try {
    await run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("rubric requires explicit version, all 11 tasks and the three score criteria", () => {
  const { rubric } = fixture();
  assert.equal(parseRubric(rubric).version, "sentetik-demo-v2");
  assert.equal(rubric.tasks["04"].requiresPhonetic, undefined);
  for (const id of ["02", "03", "05"]) {
    assert.equal(rubric.tasks[id].requiresTarget, undefined);
  }
  const missing = { ...rubric.tasks };
  delete missing["11"];
  assert.throws(() => parseRubric({ ...rubric, tasks: missing }), /11 görev/);
  const emptyCriterion = { ...rubric.tasks, "01": { criteria: { "0": "", "1": "a", "2": "b" } } };
  assert.throws(() => parseRubric({ ...rubric, tasks: emptyCriterion }), /01.*0, 1 ve 2/);
});

test("the provider sees the study code, approved copies and exact paired images", () => {
  const jobWithLocalData = {
    ...fixture(),
    age: "private-age-marker",
    parentConsent: "private-consent-marker",
    responses: fixture().responses.reverse().map((answer) => ({
      ...answer, note: "private-note-marker", originalTranscript: "private-transcript-marker",
      ...(answer.taskId === "05" ? { target: "removed-separate-target" } : {}),
    })),
  };
  const payload = buildOpenAIRequest(jobWithLocalData);
  const all = JSON.stringify(payload);
  for (const privatePart of [
    "private-age-marker", "private-consent-marker", "private-note-marker", "private-transcript-marker",
    "private-non-answer-text", "private-session-id", "private-owner-token", "ɟyvenli", "removed-separate-target", "sol panel",
  ]) {
    assert.equal(all.includes(privatePart), false);
  }
  assert.equal(payload.store, false);
  assert.equal(payload.model, DEFAULT_MODEL);

  const content = payload.input[0].content;
  assert.equal(content.length, 23);
  const participant = content[0];
  assert.ok(participant.type === "input_text");
  assert.deepEqual(JSON.parse(participant.text), { participantCode: "DEMO-CASE" });
  for (const [index, task] of stimuli.tasks.entries()) {
    const answer = content[2 * index + 1];
    const image = content[2 * index + 2];
    assert.ok(answer.type === "input_text");
    assert.ok(image.type === "input_image");
    const data = image.image_url.slice("data:image/jpeg;base64,".length);
    const pair = JSON.parse(answer.text);
    assert.equal(pair.taskId, task.id);
    if (task.id === "05") assert.deepEqual(pair.answer, { text: "Türkçe demo" });
    assert.equal(createHash("sha256").update(Buffer.from(data, "base64")).digest("hex"), task.sha256);
  }
  const firstAnswer = content[1];
  assert.ok(firstAnswer.type === "input_text");
  assert.deepEqual(JSON.parse(firstAnswer.text), {
    taskId: "01", status: "answered", answer: { text: "Güvenli DEMO-2" },
  });
});

test("the mock is deterministic and validates true zero separately from missing scores", () => {
  const job = fixture();
  const scores = scoreMock(job);
  assert.deepEqual(scoreMock(job), scores);
  assert.equal(scores["01"], 2);
  assert.equal(scores["02"], 0);
  assert.equal(scores["03"], null);
  assert.equal(scores["04"], null);
  assert.deepEqual(parseScores({ scores }, job), scores);
  assert.throws(() => parseScores({ scores, extra: true }, job), ScoringError);
  assert.throws(() => parseScores({ scores: { ...scores, "03": 0 } }, job), ScoringError);
  assert.throws(() => parseScores({ scores: { ...scores, "01": "2" } }, job), ScoringError);
  const missing = { ...scores };
  delete missing["11"];
  assert.throws(() => parseScores({ scores: missing }, job), ScoringError);
});

test("provider mode, ZDR gate, REST decoding and sanitized failures work without a live call", async () => {
  await withProviderSettings(async () => {
    const job = fixture();
    assert.equal(scoringConfig("demo").aiMode, "mock");
    assert.equal(scoringConfig("study").aiMode, "blocked");
    process.env.OPENAI_API_KEY = "fake-test-key";
    assert.equal(scoringConfig("demo").aiMode, "openai");
    assert.equal(scoringConfig("study").aiMode, "blocked");
    let calls = 0;
    const scores = scoreMock(job);
    const request: typeof fetch = async (input, init) => {
      calls++;
      assert.equal(input, "https://api.openai.com/v1/responses");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fake-test-key");
      return Response.json({
        model: DEFAULT_MODEL, status: "completed", output: [
          { type: "message", content: [{ type: "output_text", text: JSON.stringify({ scores }) }] },
        ],
      });
    };
    await assert.rejects(scoreOpenAI(job, "study", { request }), /Zero Data Retention/);
    assert.equal(calls, 0);
    process.env.OPENAI_ZDR_CONFIRMED = "true";
    assert.deepEqual(await scoreOpenAI(job, "study", { request }), { scores, model: DEFAULT_MODEL });
    assert.equal(calls, 1);

    const unauthorized: typeof fetch = async () => new Response("private-provider-payload", { status: 401 });
    await assert.rejects(scoreOpenAI(job, "study", { request: unauthorized }), {
      message: "OpenAI isteği başarısız oldu (HTTP 401).", retryable: false,
    });
    const rateLimited: typeof fetch = async () => new Response(null, { status: 429, headers: { "Retry-After": "15" } });
    await assert.rejects(scoreOpenAI(job, "study", { request: rateLimited }), { retryable: true, retryAfterMs: 15000 });
    const disconnected: typeof fetch = async () => { throw new Error("private-network-message"); };
    await assert.rejects(scoreOpenAI(job, "study", { request: disconnected }), {
      message: "OpenAI bağlantısı kurulamadı.", retryable: true,
    });
    const invalid: typeof fetch = async () => Response.json({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "invalid-json" }] }],
    });
    await assert.rejects(scoreOpenAI(job, "study", { request: invalid }), {
      message: "OpenAI geçerli bir puanlama dosyası döndürmedi.", retryable: false,
    });
  });
});
