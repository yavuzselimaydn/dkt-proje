import { loadCurrentRubric } from "../src/lib/rubric.ts";

try {
  const path = process.argv[2];
  if (!path) throw new Error("Kullanım: npm run verify:rubric -- veri-dosyası.json");
  process.env.STUDY_RUBRIC_FILE = path;
  const rubric = loadCurrentRubric("study");
  console.log(`Puan anahtarı geçerli. Sürüm ${rubric.version}, görev sayısı ${Object.keys(rubric.tasks).length}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Puan anahtarı doğrulanamadı.");
  process.exitCode = 1;
}
