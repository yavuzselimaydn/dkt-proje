"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Answer, AppState, OutgoingAnswer, SessionDetail } from "../lib/contracts";
import { api, CardTitle, displayDate, Feedback, Hero, Icon, Loading, message, Modal, statusText, Stimulus, tasks, useResource } from "./ui";

export function SetupView({ state, stateError, retry, onStart, onOpen }: {
  state?: AppState;
  stateError?: string;
  retry: () => void;
  onStart: (session: SessionDetail) => void;
  onOpen: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      const session = await api<SessionDetail>("/api/sessions", {
        method: "POST",
        body: JSON.stringify({
          code: String(data.get("code") ?? "").trim(),
          age: Number(data.get("age")),
          clinicianCode: String(data.get("clinicianCode") ?? "").trim(),
          parentConsent: data.has("parentConsent"),
          childAssent: data.has("childAssent"),
        }),
      });
      onStart(session);
    } catch (problem) {
      setError(message(problem));
      setBusy(false);
    }
  }

  return <>
    <Hero eyebrow="Dil örneklemi" title="Oturum hazırlığı" illustration>
      Katılımcı bilgilerini girerek dil örnekleme oturumunu başlatın.
    </Hero>
    <Feedback error={stateError} />
    {stateError && <button className="before-grid" type="button" onClick={retry}>Yeniden yükle</button>}
    {state?.mode === "study" && !state.rubricVersion && <p className="notice" role="status">
      Araştırma oturumu açmak için mevcut 11 soruluk puan anahtarı kurulmalıdır. Sentetik oturumlar deneme ortamında kullanılabilir.
    </p>}
    <div className="cols">
      <form className="card" onSubmit={submit}>
        <CardTitle icon="start">Katılımcı bilgileri</CardTitle>
        <div className="two">
          <label className="field">Katılımcı kodu
            <input name="code" required minLength={2} maxLength={48} pattern="[A-Za-z0-9_\-]{2,48}" autoComplete="off" spellCheck={false} placeholder="Örn. DD-001" />
          </label>
          <label className="field">Yaş (ay)
            <input name="age" type="number" min={60} max={72} step={1} required placeholder="60–72" />
          </label>
        </div>
        <label className="field">Uygulayıcı kodu
          <input name="clinicianCode" autoComplete="off" spellCheck={false} required minLength={2} maxLength={48} pattern="[A-Za-z0-9_\-]{2,48}" placeholder="Örn. U-01" />
        </label>
        <hr className="rule" />
        <h3>Katılım onayı</h3>
        <label className="check"><input name="parentConsent" type="checkbox" required />Ebeveynin veya yasal temsilcinin yazılı onamı alındı.</label>
        <label className="check"><input name="childAssent" type="checkbox" required />Çocuk, açıklamadan sonra katılmayı kabul etti.</label>
        <hr className="rule" />
        <Feedback error={error} />
        <button className="primary" type="submit" disabled={busy || !state?.rubricVersion}>
          {busy ? "Açılıyor…" : "Oturumu başlat"}<Icon name="arrow" />
        </button>
      </form>
      <div className="card tint">
        <CardTitle icon="leaf">Oturuma bakış</CardTitle>
        <div className="fact"><span>Yaş grubu</span><b>60–72 ay</b></div>
        <div className="fact"><span>Görev sayısı</span><b>11</b></div>
        <div className="fact"><span>Dil alanı</span><b>5</b></div>
        <div className="fact"><span>Uzman sayısı</span><b>3 DKT</b></div>
        <hr className="rule" />
        <h3>Kayıt ve gizlilik</h3>
        <p className="hint">Katılımcı için yalnızca çalışma kodu kullanın. Yanıtlar bu bilgisayarda kaydedilir.</p>
        {state?.mode === "demo" && <p className="hint">Deneme ortamında yalnızca sentetik katılımcı ve yanıt kullanın.</p>}
        <span className="pill">Ses kaydı kapalı</span>
      </div>
    </div>
    {state && state.drafts.length > 0 && <section className="card" id="taslaklar">
      <CardTitle icon="tasks">Devam eden oturumlar</CardTitle>
      {state.drafts.map((draft) => <div className="fact row-action" key={draft.id}>
        <div><b>{draft.code}</b><div className="hint">Görev {draft.currentIndex + 1} / {tasks.length} · {displayDate(draft.createdAt)}</div></div>
        <button type="button" onClick={() => onOpen(draft.id)}>Devam et<Icon name="arrow" /></button>
      </div>)}
    </section>}
  </>;
}

type SaveDraft = () => Promise<boolean>;

export function TaskView({ id, initial, state, registerSave, onFinish, onSetup }: {
  id: string;
  initial?: SessionDetail;
  state?: AppState;
  registerSave: (flush: SaveDraft | null) => void;
  onFinish: () => void;
  onSetup: () => void;
}) {
  return initial ? <TaskEditor initial={initial} state={state} registerSave={registerSave} onFinish={onFinish} onSetup={onSetup} />
    : <RemoteTaskView id={id} state={state} registerSave={registerSave} onFinish={onFinish} onSetup={onSetup} />;
}

function RemoteTaskView({ id, ...props }: Omit<Parameters<typeof TaskView>[0], "initial">) {
  const resource = useResource<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`);
  return resource.data ? <TaskEditor initial={resource.data} {...props} /> : <Loading error={resource.error} retry={resource.refresh} />;
}

type Draft = { currentIndex: number; answers: Answer[] };

function useDraft(initial: SessionDetail, registerSave: (flush: SaveDraft | null) => void) {
  const [draft, setDraft] = useState<Draft>(() => ({ currentIndex: initial.currentIndex, answers: initial.answers }));
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "failed">("saved");
  const [error, setError] = useState<string>();
  const saved = useRef(draft);
  const latest = useRef(draft);
  const revision = useRef(initial.revision);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const endpoint = `/api/sessions/${encodeURIComponent(initial.id)}`;

  const flush = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    if (saved.current === latest.current) return Promise.resolve(true);

    const operation = (async () => {
      setSaveState("saving");
      setError(undefined);
      try {
        while (saved.current !== latest.current) {
          const snapshot = latest.current;
          const body = JSON.stringify({ ...snapshot, revision: revision.current });
          const response = await api<{ saved: true; revision: number }>(endpoint, {
            method: "PATCH",
            body,
            keepalive: new TextEncoder().encode(body).byteLength < 60_000,
          });
          revision.current = response.revision;
          saved.current = snapshot;
        }
        setSaveState("saved");
        return true;
      } catch (problem) {
        setError(message(problem));
        setSaveState("failed");
        return false;
      }
    })();
    inFlight.current = operation;
    void operation.finally(() => { inFlight.current = null; });
    return operation;
  }, [endpoint]);

  useEffect(() => {
    registerSave(flush);
    return () => registerSave(null);
  }, [flush, registerSave]);

  useEffect(() => {
    if (draft === saved.current) return;
    const timer = window.setTimeout(() => { void flush(); }, 240);
    return () => window.clearTimeout(timer);
  }, [draft, flush]);

  useEffect(() => {
    function guard(event: BeforeUnloadEvent) {
      if (saved.current === latest.current) return;
      void flush();
      event.preventDefault();
    }
    function saveOnPageHide() {
      if (saved.current === latest.current || inFlight.current) return;
      void fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...latest.current, revision: revision.current }),
        keepalive: true,
      }).catch(() => {});
    }
    window.addEventListener("beforeunload", guard);
    window.addEventListener("pagehide", saveOnPageHide);
    return () => {
      window.removeEventListener("beforeunload", guard);
      window.removeEventListener("pagehide", saveOnPageHide);
    };
  }, [flush, endpoint]);

  function update(change: (current: Draft) => Draft) {
    const next = change(latest.current);
    latest.current = next;
    setDraft(next);
    setSaveState("dirty");
  }

  return { draft, update, flush, revision, saveState, error };
}

const saveLabels = { saved: "Yerelde kaydedildi", dirty: "Kaydedilecek", saving: "Kaydediliyor…", failed: "Kayıt bekliyor" };
const symbols = { pending: "·", answered: "✓", no_response: "0", skipped: "↷", missing: "—" };

function TaskEditor({ initial, state, registerSave, onFinish, onSetup }: Omit<Parameters<typeof TaskView>[0], "id" | "initial"> & { initial: SessionDetail }) {
  const { draft, update, flush, revision, saveState, error } = useDraft(initial, registerSave);
  const [overlay, setOverlay] = useState<"child" | "pause" | "finish" | null>(null);
  const [taskError, setTaskError] = useState<string>();
  const [finishing, setFinishing] = useState(false);
  const task = tasks[draft.currentIndex];
  const answer = draft.answers[draft.currentIndex];
  const rubricItem = initial.rubric?.tasks[task.id];
  const inlineEvidence = rubricItem?.requiresPhonetic || rubricItem?.requiresTarget;
  const obsoleteDemoInstructions = initial.rubricVersion === "sentetik-demo-v1" && inlineEvidence;
  const answered = draft.answers.filter(({ status }) => status === "answered" || status === "no_response").length;
  const missing = draft.answers.filter(({ status }) => status === "skipped" || status === "missing").length;

  function changeAnswer(change: Partial<Answer>) {
    setTaskError(undefined);
    update((current) => ({
      ...current,
      answers: current.answers.map((entry) => entry.taskId === answer.taskId ? { ...entry, ...change } : entry),
    }));
  }

  function goTo(index: number) {
    if (index !== draft.currentIndex) {
      update((current) => ({ ...current, currentIndex: index }));
      window.scrollTo({ top: 0 });
    }
  }

  async function prepareFinish() {
    for (const [index, entry] of draft.answers.entries()) {
      const title = tasks[index].title;
      let reason = "";
      if (entry.status === "pending") reason = "görev durumunu seçin.";
      if (entry.status === "answered" && !entry.text.trim()) reason = "çocuğun yanıtını girin.";
      if (reason) {
        goTo(index);
        setTaskError(`${entry.taskId} · ${title} — ${reason}`);
        return;
      }
    }
    setTaskError(undefined);
    if (await flush()) setOverlay("finish");
  }

  async function finish(outgoing: OutgoingAnswer[]) {
    setFinishing(true);
    setTaskError(undefined);
    try {
      const saved = await flush();
      if (!saved) return;
      await api(`/api/sessions/${encodeURIComponent(initial.id)}/finish`, {
        method: "POST",
        body: JSON.stringify({ outgoing, reviewed: true, revision: revision.current }),
      });
      onFinish();
    } catch (problem) {
      setTaskError(message(problem));
    } finally {
      setFinishing(false);
    }
  }

  return <>
    <div className="actions between task-context">
      <p className="eyebrow">Katılımcı {initial.code} · Görev {draft.currentIndex + 1} / {tasks.length}</p>
      <span className="hint" role="status">{saveLabels[saveState]}</span>
    </div>
    <h1>{task.title}</h1>
    <Feedback error={taskError && overlay !== "finish" ? taskError : undefined} />
    {error && <div className="save-error"><Feedback error={error} /><button type="button" onClick={() => void flush()}>Kaydı yeniden dene</button></div>}
    <div className="cols task-columns">
      <section className="card task-card" aria-label="Görev yanıtı">
        <div className="actions between">
          <span className="pill">{task.label}</span>
          <button className="primary" type="button" onClick={() => setOverlay("child")}><Icon name="eye" />Görseli çocuğa göster</button>
        </div>
        <Stimulus task={task} />
        <p className="eyebrow">Okunacak yönerge</p>
        <p className="prompt">{task.prompt}</p>
        {rubricItem?.instructions && !obsoleteDemoInstructions && <p className="notice pre-wrap">{rubricItem.instructions}</p>}
        <label className="field">Çocuğun yanıtı
          <textarea value={answer.text} maxLength={8000} onChange={(event) => changeAnswer({
            text: event.target.value,
            status: answer.status === "pending" && event.target.value.trim() ? "answered" : answer.status,
          })} placeholder="Sözcükleri ve ekleri çocuğun söylediği biçimde yazın." />
        </label>
        {inlineEvidence && !obsoleteDemoInstructions && <p className="hint">
          Puanlama için gereken bağlamı yanıt kutusuna yazabilir veya görev durumunda “Gözlem eksik” seçebilirsiniz.
        </p>}
        <label className="field">Uygulayıcı notu <span className="field-detail">· yalnızca yerel</span>
          <textarea value={answer.note} maxLength={4000} onChange={(event) => changeAnswer({ note: event.target.value })} placeholder="Örn. nötr ek soru, tekrar veya gözlem koşulu" />
        </label>
        <label className="field">Görev durumu
          <select value={answer.status} onChange={(event) => changeAnswer({ status: event.target.value as Answer["status"] })}>
            {Object.entries(statusText).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <div className="actions between">
          <button type="button" className="link" onClick={() => changeAnswer({ status: answer.status === "skipped" ? "pending" : "skipped" })}>{answer.status === "skipped" ? "Atlamayı geri al" : "Görevi atla"}</button>
          {draft.currentIndex === tasks.length - 1
            ? <button type="button" className="primary" onClick={() => void prepareFinish()}>Oturumu Bitir</button>
            : <button type="button" className="primary" onClick={() => goTo(draft.currentIndex + 1)}>Sonraki görev<Icon name="arrow" /></button>}
        </div>
      </section>
      <div>
        <section className="card tint">
          <h2>Oturum akışı</h2>
          <div className="progress" aria-hidden="true"><i style={{ width: `${answered * 100 / tasks.length}%` }} /><b style={{ width: `${missing * 100 / tasks.length}%` }} /></div>
          <p className="hint">{answered} uygulandı · {missing} eksik · {tasks.length - answered - missing} bekliyor</p>
          <div className="tasklist">
            {tasks.map((entry, index) => <button type="button" className={index === draft.currentIndex ? "active" : undefined} aria-current={index === draft.currentIndex ? "step" : undefined} key={entry.id} onClick={() => goTo(index)}>
              <span className="num">{entry.id}</span>{entry.title}<span aria-label={statusText[draft.answers[index].status]}>{symbols[draft.answers[index].status]}</span>
            </button>)}
          </div>
        </section>
        <div className="actions">
          <button type="button" onClick={() => setOverlay("pause")}>Ara ver</button>
          {draft.currentIndex !== tasks.length - 1 && <button type="button" className="link" onClick={() => void prepareFinish()}>Oturumu Bitir</button>}
        </div>
      </div>
    </div>
    {overlay === "child" && <Modal className="child" label="Soru görseli" onClose={() => setOverlay(null)}>
      <Stimulus task={task} full />
      <footer><button type="button" onClick={() => setOverlay(null)}>Uygulayıcıya dön</button></footer>
    </Modal>}
    {overlay === "pause" && <Modal className="pause" label="Oturuma ara verildi" onClose={() => setOverlay(null)}>
      <span className="mark"><Icon name="frog" /></span><h1>Oturuma ara verildi</h1>
      <div className="actions">
        <button type="button" className="primary" onClick={() => setOverlay(null)}>Göreve dön</button>
        <button type="button" onClick={() => { setOverlay(null); onSetup(); }}>Hazırlığa dön</button>
      </div>
    </Modal>}
    {overlay === "finish" && <FinishReview initial={initial} answers={draft.answers} state={state} pending={finishing} error={taskError ?? error}
      onClose={() => { if (!finishing) setOverlay(null); }} onFinish={finish} />}
  </>;
}

function FinishReview({ initial, answers, state, pending, error, onClose, onFinish }: {
  initial: SessionDetail;
  answers: Answer[];
  state?: AppState;
  pending: boolean;
  error?: string;
  onClose: () => void;
  onFinish: (outgoing: OutgoingAnswer[]) => Promise<void>;
}) {
  const [reviewed, setReviewed] = useState(false);
  const [outgoing, setOutgoing] = useState<OutgoingAnswer[]>(() => answers.map(({ taskId, status, text }) => ({
    taskId,
    text: status === "answered" ? text : "",
  })));

  function change(taskId: string, text: string) {
    setOutgoing((items) => items.map((entry) => entry.taskId === taskId ? { ...entry, text } : entry));
    setReviewed(false);
  }

  return <Modal className="finish-review" label="Oturumu bitirme onayı" onClose={onClose}>
    <form onSubmit={(event) => { event.preventDefault(); if (!pending && reviewed) void onFinish(outgoing); }}>
      <h2>Oturumu bitir</h2>
      <p><b>{initial.code}</b> · 11 soru görseli ve aşağıdaki yanıt kopyası AI puanlamasında kullanılır. Bu ekrandaki düzenlemeler özgün yerel yanıtları etkilemez.</p>
      {state?.aiMode === "mock" && <p className="notice" role="status">Deneme oturumu yerel simülasyonla puanlanacak.</p>}
      {state?.mode === "demo" && state.aiMode === "openai" && <p className="notice" role="status">Bu ortamda OpenAI’ye yalnızca sentetik yanıt gönderin.</p>}
      {state?.aiMode === "blocked" && <p className="notice" role="status">AI gönderim için bekleyecek. {state.aiReason}</p>}
      <p className="hint">Gönderilecek metinlerdeki adları ve kişiyi tanıtabilecek ayrıntıları temizleyin. Yaş, onam ve uygulayıcı notları yerelde saklanır.</p>
      <div className="review-items">
        {outgoing.map((entry, index) => <section key={entry.taskId} className="finish-item">
          <h3><span className="num">{entry.taskId}</span> {tasks[index].title}</h3>
          {answers[index].status === "answered" ?
            <label className="field">Gönderilecek yanıt
              <textarea disabled={pending} value={entry.text} maxLength={8000} onChange={(event) => change(entry.taskId, event.target.value)} />
            </label>
            : <p className="hint">{statusText[answers[index].status]}{answers[index].status === "no_response" ? " · 0 puan" : " · Puan boş"}</p>}
        </section>)}
      </div>
      <Feedback error={error} />
      <label className="check"><input type="checkbox" checked={reviewed} required disabled={pending} onChange={(event) => setReviewed(event.target.checked)} />Gönderilecek yanıtları kontrol ettim ve katılımcı kodu dışındaki kimlik bilgilerini çıkardım.</label>
      <div className="actions between">
        <button type="button" onClick={onClose} disabled={pending}>Vazgeç</button>
        <button type="submit" className="primary" disabled={pending || !reviewed}>{pending ? "Oturum kaydediliyor…" : "Oturumu kaydet ve bitir"}</button>
      </div>
    </form>
  </Modal>;
}
