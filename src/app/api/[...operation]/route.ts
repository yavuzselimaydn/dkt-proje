import {
  createSession, experts, finishSession, getDraft, getExpertDetail, getMode, getResult, InputError,
  listDrafts, listExpertSessions, readResults, retryResult, saveDraft, saveExpertDetail,
} from "../../../lib/db";
import { buildWorkbook } from "../../../lib/export";
import { loadCurrentRubric } from "../../../lib/rubric";
import { scoringConfig } from "../../../lib/scoring";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ operation: string[] }> };
const noCache = { "Cache-Control": "no-store" };

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: noCache });
}

function requireLocalRequest(request: Request) {
  const host = request.headers.get("host") ?? "";
  const origin = request.headers.get("origin");
  if (!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host) ||
    (origin && origin !== `http://${host}`) ||
    request.headers.get("sec-fetch-site") === "cross-site") {
    throw new InputError("Yalnızca yerel uygulamadan gelen istekler kullanılabilir.", 403);
  }
}

function toExpertId(value: string) {
  if (!/^[123]$/.test(value)) throw new InputError("Uzman bulunamadı.", 404);
  return Number(value);
}

async function input(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new InputError("JSON bekleniyor.", 415);
  }
  try {
    return await request.json();
  } catch {
    throw new InputError("Gönderilen veri okunamadı.");
  }
}

async function handle(request: Request, context: Context) {
  try {
    requireLocalRequest(request);
    const path = (await context.params).operation;
    const [area, first, second] = path;
    const method = request.method;
    if (area === "state" && path.length === 1 && method === "GET") {
      const mode = getMode();
      return json({
        mode, ...scoringConfig(mode), rubricVersion: loadCurrentRubric(mode)?.version ?? null,
        drafts: listDrafts(), experts,
      });
    }
    if (area === "sessions") {
      if (path.length === 1 && method === "POST") return json(createSession(await input(request)), 201);
      if (path.length === 2 && method === "GET") return json(getDraft(first));
      if (path.length === 2 && method === "PATCH") return json(saveDraft(first, await input(request)));
      if (path.length === 3 && second === "finish" && method === "POST") {
        return json(finishSession(first, await input(request)));
      }
    }
    if (area === "experts") {
      if (path.length === 2 && method === "GET") return json(listExpertSessions(toExpertId(first)));
      if (path.length === 3 && method === "GET") return json(getExpertDetail(toExpertId(first), second));
      if (path.length === 3 && method === "PUT") {
        return json(saveExpertDetail(toExpertId(first), second, await input(request)));
      }
    }
    if (area === "results") {
      if (path.length === 1 && method === "GET") {
        return json(readResults().map(({ answers: _answers, scoreRows: _scores, ...summary }) => summary));
      }
      if (path.length === 2 && method === "GET") return json(getResult(first));
      if (path.length === 3 && second === "retry" && method === "POST") return json(retryResult(first));
    }
    if (area === "export.xlsx" && path.length === 1 && method === "GET") {
      const workbook = await buildWorkbook(readResults());
      return new Response(workbook, {
        headers: {
          ...noCache,
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="DilDedektifi-sonuclar.xlsx"',
        },
      });
    }
    throw new InputError("Bu işlem bulunamadı.", 404);
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status);
    console.error("Yerel DilDedektifi işlemi tamamlanamadı.", error instanceof Error ? error.name : "Bilinmeyen hata");
    return json({ error: "Yerel işlem tamamlanamadı. Uygulama kurulumunu kontrol edin." }, 500);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT };
