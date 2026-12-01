import { setTimeout as wait } from "node:timers/promises";
import { claimAiJob, failAiJob, finishAiJob, getMode, unblockAiJobs } from "./db";
import { scoreMock, scoreOpenAI, ScoringError, scoringConfig } from "./scoring";

const maxAttempts = 3;
const shutdown = new AbortController();

async function run() {
  const mode = getMode();
  const config = scoringConfig(mode);
  if (config.aiMode !== "blocked") unblockAiJobs();

  while (!shutdown.signal.aborted) {
    const job = claimAiJob();
    if (!job) {
      await wait(1000, undefined, { signal: shutdown.signal });
      continue;
    }
    if (config.aiMode === "blocked") {
      failAiJob(job, {
        message: config.aiReason ?? "OpenAI bağlantısı etkin değil.",
        blocked: true,
      });
      continue;
    }
    if (job.attempts > maxAttempts) {
      failAiJob(job, { message: "Puanlama deneme sınırına ulaştı. Sonuçlardan yeniden başlatabilirsiniz." });
      continue;
    }

    let result: Parameters<typeof finishAiJob>[1];
    try {
      result = config.aiMode === "mock"
        ? { scores: scoreMock(job), model: "deterministic-demo-v1", source: "mock" }
        : { ...await scoreOpenAI(job, mode, { signal: shutdown.signal }), source: "openai" };
    } catch (error) {
      const failure = error instanceof ScoringError ? error : new ScoringError("AI puanlaması tamamlanamadı.");
      const retry = failure.retryable && job.attempts < maxAttempts;
      const retryDelay = Math.max(failure.retryAfterMs, job.attempts <= 1 ? 5000 : 30000);
      const retryAt = retry ? new Date(Date.now() + retryDelay).toISOString() : undefined;
      failAiJob(job, shutdown.signal.aborted && job.attempts < maxAttempts
        ? { message: "Uygulama durduruldu. Puanlama açılışta devam edecek.", retryAt: new Date().toISOString() }
        : { message: failure.message, retryAt });
      continue;
    }
    finishAiJob(job, result);
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => shutdown.abort());
}

run().catch((error: unknown) => {
  if (shutdown.signal.aborted && error instanceof Error && error.name === "AbortError") return;
  console.error("AI işçisi durdu. Yerel puanlama kuyruğunu kontrol edin ve uygulamayı yeniden başlatın.");
  process.exitCode = 1;
});
