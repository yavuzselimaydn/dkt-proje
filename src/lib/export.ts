import ExcelJS from "exceljs";
import { aiStatusLabels, answerLabels, type ResultDetail } from "./contracts";
import stimuli from "./stimuli.json";

export async function buildWorkbook(results: ResultDetail[]) {
  const book = new ExcelJS.Workbook();
  book.creator = "DilDedektifi";
  const people = book.addWorksheet("Katılımcılar", { views: [{ state: "frozen", ySplit: 1 }] });
  const tasks = book.addWorksheet("Soru Yanıtları", { views: [{ state: "frozen", ySplit: 1 }] });

  people.columns = [
    { header: "Katılımcı kodu", width: 22 }, { header: "Yaş (ay)", width: 12 },
    { header: "Uygulayıcı kodu", width: 22 }, { header: "Ebeveyn onamı", width: 18 },
    { header: "Çocuk kabulü", width: 18 }, { header: "Başlama (UTC)", width: 26 },
    { header: "Bitirme (UTC)", width: 26 }, { header: "Kayıtlı uzman", width: 16 },
    { header: "DKT 1 toplamı (/22)", width: 22 }, { header: "DKT 2 toplamı (/22)", width: 22 },
    { header: "DKT 3 toplamı (/22)", width: 22 }, { header: "DKT ortalaması (/22)", width: 24 },
    { header: "AI toplamı (/22)", width: 19 }, { header: "AI puanlanan soru", width: 21 },
    { header: "AI durum", width: 24 }, { header: "AI kaynak", width: 19 }, { header: "AI model", width: 31 },
    { header: "Puan anahtarı sürümü", width: 25 }, { header: "Görsel seti", width: 29 },
  ];
  tasks.columns = [
    { header: "Katılımcı kodu", width: 22 }, { header: "Soru", width: 9 },
    { header: "Görev", width: 33 }, { header: "Dil alanı", width: 34 },
    { header: "Yönerge", width: 53 }, { header: "Görev durumu", width: 33 },
    { header: "Özgün yanıt", width: 47 }, { header: "Fonetik transkripsiyon", width: 31 },
    { header: "İşaret edilen hedef", width: 27 }, { header: "Uygulayıcı notu", width: 37 },
    { header: "DKT 1 (/2)", width: 13 }, { header: "DKT 2 (/2)", width: 13 },
    { header: "DKT 3 (/2)", width: 13 }, { header: "DKT ortalaması (/2)", width: 23 },
    { header: "AI puanı (/2)", width: 15 }, { header: "AI durum", width: 23 },
    { header: "AI kaynak", width: 19 }, { header: "AI model", width: 31 }, { header: "Puan anahtarı sürümü", width: 25 },
  ];

  for (const result of results) {
    const source = result.aiSource === "mock" ? "Simülasyon" : result.aiSource === "openai" ? "OpenAI" : null;
    const status = aiStatusLabels[result.aiStatus];
    people.addRow([
      result.code, result.age, result.clinicianCode, result.parentConsent ? "Var" : "Yok",
      result.childAssent ? "Var" : "Yok", result.createdAt, result.finishedAt, result.expertCount,
      ...result.expertTotals, result.expertMean, result.aiTotal, result.aiScored,
      status, source, result.aiModel, result.rubricVersion, result.stimulusVersion,
    ]);
    for (const [index, task] of stimuli.tasks.entries()) {
      const answer = result.answers[index];
      const score = result.scoreRows[index];
      tasks.addRow([
        result.code, Number(task.id), task.title, task.label, task.prompt, answerLabels[answer.status],
        answer.text, answer.phonetic, answer.target, answer.note, ...score.expertScores, score.expertMean,
        score.aiScore, status, source, result.aiModel, result.rubricVersion,
      ]);
    }
  }
  for (const sheet of [people, tasks]) {
    const header = sheet.getRow(1);
    header.height = 26;
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF193F37" } };
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
  }
  for (const column of [5, 7, 8, 9, 10]) {
    tasks.getColumn(column).alignment = { vertical: "top", wrapText: true };
  }
  people.getColumn(12).numFmt = "0.00";
  tasks.getColumn(14).numFmt = "0.00";
  return new Uint8Array(await book.xlsx.writeBuffer());
}
