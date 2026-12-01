import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import stimuli from "../src/lib/stimuli.json";

const originalAnswer = "DEMO-2\nGökkuşağı, çiçek ve üzüm.";
const incompleteStatuses: Record<string, string> = { "06": "no_response", "07": "skipped", "08": "missing" };
const additionalNotes: Record<string, string> = {
  "02": "İkinci görev için yerel not.",
  "03": "Üçüncü görev için yerel not.",
  "05": "Beşinci görev için yerel not.",
};

async function expectTaskFields(page: Page) {
  const taskCard = page.locator(".task-card");
  await expect(taskCard.locator("input:not([type=hidden]), textarea, select")).toHaveCount(3);
  await expect(taskCard.getByRole("textbox", { name: "Çocuğun yanıtı", exact: true })).toBeVisible();
  await expect(taskCard.getByRole("textbox", { name: /Uygulayıcı notu/ })).toBeVisible();
  await expect(taskCard.getByRole("combobox", { name: "Görev durumu", exact: true })).toBeVisible();
  await expect(taskCard.getByLabel(/Fonetik yanıt|İşaret edilen panel veya nesne/)).toHaveCount(0);
}

async function startSession(page: Page, code: string) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Oturum hazırlığı" })).toBeVisible();
  await page.getByLabel("Katılımcı kodu").fill(code);
  await page.getByLabel("Yaş (ay)").fill("66");
  await page.getByLabel("Uygulayıcı kodu").fill("U-DEMO");
  await page.getByLabel(/Ebeveynin veya yasal temsilcinin/).check();
  await page.getByLabel(/Çocuk, açıklamadan sonra/).check();
  await page.getByRole("button", { name: "Oturumu başlat" }).click();
  await expect(page.getByRole("heading", { name: stimuli.tasks[0].title })).toBeVisible();
}

async function showChildImage(page: Page, question: typeof stimuli.tasks[number]) {
  await page.getByRole("button", { name: "Görseli çocuğa göster" }).click();
  const stage = page.getByRole("dialog", { name: "Soru görseli" });
  await expect(stage).toBeVisible();
  const image = stage.getByRole("img");
  await expect(image).toHaveAttribute("src", `/stimuli/${question.id}.jpg`);
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(question.width);
  const geometry = await image.evaluate((element: HTMLImageElement) => {
    const imageBox = element.getBoundingClientRect();
    const dialogBox = element.closest("dialog")!.getBoundingClientRect();
    const controlBox = element.closest("dialog")!.querySelector("button")!.getBoundingClientRect();
    return {
      fit: getComputedStyle(element).objectFit,
      coversViewport: dialogBox.width >= innerWidth - 1 && dialogBox.height >= innerHeight - 1,
      fitsAboveControl: imageBox.width > 0 && imageBox.height > 0 && imageBox.left >= 0 && imageBox.top >= 0 &&
        imageBox.right <= innerWidth && imageBox.bottom <= controlBox.top && controlBox.bottom <= innerHeight,
    };
  });
  expect(geometry).toEqual({ fit: "contain", coversViewport: true, fitsAboveControl: true });
  await expect(stage.getByRole("textbox")).toHaveCount(0);
  return stage;
}

test("desktop: preserves images, resumes a draft, scores separately and exports the original answers", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await Promise.all(stimuli.tasks.map(async ({ id, sha256 }) => {
    const response = await request.get(`/stimuli/${id}.jpg`);
    expect(response.ok()).toBe(true);
    expect(createHash("sha256").update(await response.body()).digest("hex")).toBe(sha256);
  }));

  const code = `DD-${randomUUID().slice(0, 8).toUpperCase()}`;
  await startSession(page, code);
  await expectTaskFields(page);
  const childView = await showChildImage(page, stimuli.tasks[0]);
  await page.keyboard.press("Escape");
  await expect(childView).toHaveCount(0);
  await page.getByLabel("Çocuğun yanıtı").fill(originalAnswer);
  await page.getByLabel(/Uygulayıcı notu/).fill("Yalnız yerel deneme notu.");
  await page.getByRole("button", { name: /Sonraki görev/ }).click();
  await expect(page.getByRole("heading", { name: stimuli.tasks[1].title })).toBeVisible();
  await expect(page.getByText("Yerelde kaydedildi", { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: stimuli.tasks[1].title })).toBeVisible();
  await page.getByRole("button", { name: "Oturumu Bitir", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "görev durumunu seçin" })).toBeVisible();
  await page.locator(".tasklist").getByRole("button", { name: /Görsel adlandırma/ }).click();
  await expect(page.getByLabel("Çocuğun yanıtı")).toHaveValue(originalAnswer);
  await expect(page.getByLabel(/Uygulayıcı notu/)).toHaveValue("Yalnız yerel deneme notu.");
  await page.getByRole("button", { name: /Sonraki görev/ }).click();

  for (const [index, task] of stimuli.tasks.entries()) {
    if (index === 0) continue;
    await expect(page.getByRole("heading", { name: task.title, exact: true })).toBeVisible();
    await expect(page.locator(".task-card img")).toHaveAttribute("src", `/stimuli/${task.id}.jpg`);
    await expect(page.getByText(task.prompt, { exact: true })).toBeVisible();
    await expectTaskFields(page);
    const status = incompleteStatuses[task.id];
    if (status) {
      await page.getByLabel("Görev durumu").selectOption(status);
    } else {
      await page.getByLabel("Çocuğun yanıtı").fill("DEMO-2");
    }
    const note = additionalNotes[task.id];
    if (note) {
      await page.getByLabel(/Uygulayıcı notu/).fill(note);
      await expect(page.getByText("Yerelde kaydedildi", { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("heading", { name: task.title, exact: true })).toBeVisible();
      await expect(page.getByLabel(/Uygulayıcı notu/)).toHaveValue(note);
    }
    if (index < stimuli.tasks.length - 1) await page.getByRole("button", { name: /Sonraki görev/ }).click();
  }

  await page.getByRole("button", { name: "Oturumu Bitir", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Oturumu bitirme onayı" });
  await expect(review).toBeVisible();
  await expect(review.getByLabel(/fonetik yanıt|Yanıtlanan panel veya nesne|uygulayıcı notu/i)).toHaveCount(0);
  await expect(review.getByRole("textbox")).toHaveCount(stimuli.tasks.length - Object.keys(incompleteStatuses).length);
  const firstOutgoing = review.getByRole("textbox", { name: "Gönderilecek yanıt", exact: true }).first();
  await expect(firstOutgoing).toHaveValue(originalAnswer);
  await firstOutgoing.fill("DEMO-2\nKimliksiz kopya.");
  const confirm = review.getByRole("button", { name: "Oturumu kaydet ve bitir" });
  await expect(confirm).toBeDisabled();
  await review.getByLabel(/Gönderilecek yanıtları kontrol ettim/).check();
  const finishEvent = page.waitForRequest((sent) => sent.method() === "POST" && sent.url().endsWith("/finish"));
  await confirm.click();
  await expect(page.getByRole("heading", { name: "Oturum hazırlığı" })).toBeVisible();
  const sent = await finishEvent;
  const finishBody = sent.postDataJSON();
  for (const answer of finishBody.outgoing) {
    expect(answer).not.toHaveProperty("phonetic");
    expect(answer).not.toHaveProperty("target");
    expect(answer).not.toHaveProperty("note");
  }
  const replay = await request.post(sent.url(), { data: finishBody });
  expect(replay.ok()).toBe(true);

  await rateSession(page, code, 1, "0", { verifyCriteriaAndRetry: true });
  await rateSession(page, code, 2, "1");
  await openResults(page, code);
  await expect(page.getByText(/2\s*\/\s*3/).first()).toBeVisible();
  await page.getByRole("button", { name: code, exact: true }).click();
  const firstQuestionMean = page.getByRole("table", { name: "01. soru puanları" })
    .getByRole("row", { name: /Üç DKT ortalaması/ }).getByRole("cell");
  await expect(firstQuestionMean).toHaveText("—");
  await rateSession(page, code, 3, "2");

  await openResults(page, code);
  await expect(page.getByText(/3\s*\/\s*3/).first()).toBeVisible();
  await expect(page.getByText(/Simülasyon/).first()).toBeVisible();
  const downloadEvent = page.waitForEvent("download");
  await page.getByText("Excel’i indir", { exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(downloadPath!);
  verifyWorkbook(workbook, code);

  await page.getByRole("button", { name: code, exact: true }).click();
  await expect(page.getByText(originalAnswer, { exact: true })).toBeVisible();
  await expect(page.getByText("Gözlem eksik", { exact: true })).toBeVisible();
  await expect(firstQuestionMean).toHaveText("1 / 2");
});

test("narrow screen: the child sees the unchanged four-panel image and can return", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startSession(page, `MOB-${randomUUID().slice(0, 8).toUpperCase()}`);
  const menu = page.locator("#app > aside");
  await expect(menu).toHaveCSS("position", "static");
  await expect(menu.getByRole("navigation")).toHaveCSS("display", "flex");
  await page.locator(".tasklist").getByRole("button", { name: /Olayları sıralama/ }).click();
  await expect(page.getByRole("heading", { name: stimuli.tasks[7].title, exact: true })).toBeVisible();
  const stage = await showChildImage(page, stimuli.tasks[7]);
  await stage.getByRole("button", { name: "Uygulayıcıya dön" }).click();
  await expect(stage).toHaveCount(0);
  await expect(page.getByRole("heading", { name: stimuli.tasks[7].title, exact: true })).toBeVisible();
});

async function rateSession(page: Page, code: string, expert: number, score: string, { verifyCriteriaAndRetry = false } = {}) {
  await page.getByRole("navigation").getByText("Uzmanlar", { exact: true }).click();
  await page.getByRole("button", { name: `DKT ${expert} değerlendirmesi` }).click();
  await page.getByRole("button", { name: code, exact: true }).click();
  await expect(page.getByRole("combobox", { name: "01 puanı", exact: true })).toHaveValue("");
  if (verifyCriteriaAndRetry) {
    await expect(page.getByRole("heading", { name: "Puan Ölçütleri", exact: true })).toHaveCount(stimuli.tasks.length);
    const firstCard = page.locator(".evaluation-card").first();
    for (const description of ["Hedef yanıt gözlenmedi", "Kısmi doğru veya ipucuyla yanıt gözlendi", "Doğru yanıt gözlendi"]) {
      await expect(firstCard.getByText(description, { exact: true })).toBeVisible();
    }
    const itemRubric = firstCard.locator("details").filter({ hasText: "Soruya özgü puan anahtarı" });
    await expect(itemRubric).toHaveJSProperty("open", false);
    await itemRubric.locator(":scope > summary").click();
    await expect(itemRubric).toHaveJSProperty("open", true);
    await expect(itemRubric.getByText(/Sentetik yanıt DEMO-0/)).toBeVisible();

    const menu = page.locator("#app > aside");
    const initialTop = await menu.evaluate((element) => element.getBoundingClientRect().top);
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
    await expect.poll(() => menu.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(initialTop, 0);
    await expect(menu.getByRole("navigation")).toBeInViewport();
    await page.setViewportSize({ width: 1440, height: 220 });
    await expect(menu).toHaveCSS("overflow-y", "auto");
    expect(await menu.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return element.scrollTop;
    })).toBeGreaterThan(0);
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  for (const { id } of stimuli.tasks) {
    if (id in incompleteStatuses) continue;
    await page.getByRole("combobox", { name: `${id} puanı`, exact: true }).selectOption(score);
  }
  const save = page.getByRole("button", { name: "Değerlendirmeyi Kaydet", exact: true });
  if (verifyCriteriaAndRetry) {
    await page.route(`**/api/experts/${expert}/*`, (route) => route.fulfill({
      status: 500, json: { error: "Deneme kayıt hatası." },
    }), { times: 1 });
    await save.click();
    await expect(page.getByRole("alert").filter({ hasText: "Deneme kayıt hatası." })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "01 puanı", exact: true })).toHaveValue(score);
    await expect(save).toBeEnabled();
  }
  await save.click();
  await expect(page).toHaveURL(new RegExp(`/#uzmanlar/${expert}$`));
  await expect(page.getByRole("heading", { name: "Katılımcılar", exact: true })).toBeVisible();
  const savedRow = page.locator(".row-action").filter({ has: page.getByRole("button", { name: code, exact: true }) });
  await expect(savedRow.getByText("Kaydedildi", { exact: true })).toBeVisible();
}

async function openResults(page: Page, code: string) {
  await page.getByRole("navigation").getByText("Sonuçlar", { exact: true }).click();
  await expect(page.getByRole("button", { name: code, exact: true })).toBeVisible();
}

function verifyWorkbook(workbook: ExcelJS.Workbook, code: string) {
  const participantSheet = workbook.getWorksheet("Katılımcılar");
  const questionSheet = workbook.getWorksheet("Soru Yanıtları");
  if (!participantSheet || !questionSheet) throw new Error("Excel sayfaları eksik.");
  const byParticipant = (row: ExcelJS.Row) => row.getCell("A").value === code;
  const participants = participantSheet.getRows(2, participantSheet.rowCount - 1)!.filter(byParticipant);
  expect(participants).toHaveLength(1);
  expect(participants[0].getCell("L").value).toBeNull();
  expect(participants[0].getCell("M").value).toBeNull();
  const questions = questionSheet.getRows(2, questionSheet.rowCount - 1)!.filter(byParticipant);
  expect(questions).toHaveLength(11);
  expect(questions[0].getCell("G").value).toBe(originalAnswer);
  expect(questions[0].getCell("J").value).toBe("Yalnız yerel deneme notu.");
  for (const [id, note] of Object.entries(additionalNotes)) {
    expect(questions[Number(id) - 1].getCell("J").value).toBe(note);
  }
  expect(questions[0].getCell("N").value).toBe(1);
  expect(questions[0].getCell("O").value).toBe(2);
  expect(questions[0].getCell("Q").value).toBe("Simülasyon");
  expect(questions[5].getCell("F").value).toBe("Yeterli fırsat verildi, yanıt yok");
  expect(questions[6].getCell("F").value).toBe("Atlandı");
  expect(questions[7].getCell("F").value).toBe("Gözlem eksik");
  for (const column of ["K", "L", "M", "N", "O"]) {
    expect(questions[5].getCell(column).value).toBe(0);
    expect(questions[6].getCell(column).value).toBeNull();
    expect(questions[7].getCell(column).value).toBeNull();
  }
}
