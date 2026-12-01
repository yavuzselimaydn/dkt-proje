"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Answer, ExpertDetail, ExpertProfile, ExpertSession, ResultDetail, ResultSummary, RubricItem, ScoreMap } from "../lib/contracts";
import { aiStatusText, api, CardTitle, displayDate, displayScore, Feedback, Hero, Icon, Loading, message, statusText, Stimulus, tasks, useResource } from "./ui";

export function ExpertsView({ experts, onChoose }: { experts: ExpertProfile[]; onChoose: (id: number) => void }) {
  return <>
    <Hero eyebrow="Bağımsız puanlama" title="Uzman değerlendirmesi">
      Değerlendirmeyi yapacak DKT profilini seçin.
    </Hero>
    <section className="card">
      <CardTitle icon="review">Değerlendiriciler</CardTitle>
      {experts.map((expert) => <div key={expert.id} className="fact row-action">
        <b>{expert.name}</b>
        <button type="button" aria-label={`${expert.name} değerlendirmesi`} onClick={() => onChoose(expert.id)}>Değerlendirmeyi aç<Icon name="arrow" /></button>
      </div>)}
    </section>
  </>;
}

export function ExpertList({ id, name, onOpen, onBack }: { id: number; name: string; onOpen: (id: string) => void; onBack: () => void }) {
  const resource = useResource<ExpertSession[]>(`/api/experts/${id}`);
  return <>
    <Hero eyebrow="Uzman değerlendirmesi" title={name}>Puanlanacak kapatılmış bir oturum seçin.</Hero>
    <button className="back-link" type="button" onClick={onBack}><Icon name="back" />Uzmanlara dön</button>
    {resource.data ? <section className="card">
      <CardTitle icon="start">Katılımcılar</CardTitle>
      {resource.data.length === 0 && <p className="hint">Henüz kapatılmış oturum yok.</p>}
      {resource.data.map((session) => <div key={session.id} className="fact row-action">
        <div>
          <button className="link participant-link" type="button" onClick={() => onOpen(session.id)}>{session.code}</button>
          <div className="hint">{displayDate(session.finishedAt)}</div>
        </div>
        <span className={`pill${session.submitted ? "" : " pill-neutral"}`}>{session.submitted ? "Kaydedildi" : "Puanlama bekliyor"}</span>
      </div>)}
    </section> : <Loading error={resource.error} retry={resource.refresh} />}
  </>;
}

export function ExpertRating({ id, sessionId, name, onBack }: { id: number; sessionId: string; name: string; onBack: () => void }) {
  const endpoint = `/api/experts/${id}/${encodeURIComponent(sessionId)}`;
  const resource = useResource<ExpertDetail>(endpoint);
  return <>
    <Hero eyebrow="Bağımsız puanlama" title={name}>
      {resource.data ? `Katılımcı ${resource.data.session.code} · Puan anahtarı ${resource.data.session.rubricVersion}` : "Soru bazlı uzman değerlendirmesi"}
    </Hero>
    <button className="back-link" type="button" onClick={onBack}><Icon name="back" />Katılımcı listesine dön</button>
    {resource.data ? <RatingForm endpoint={endpoint} initial={resource.data} onSaved={onBack} /> : <Loading error={resource.error} retry={resource.refresh} />}
  </>;
}

function RatingForm({ endpoint, initial, onSaved }: { endpoint: string; initial: ExpertDetail; onSaved: () => void }) {
  const [scores, setScores] = useState<ScoreMap>(() => Object.fromEntries(initial.session.answers.map((answer) => [answer.taskId,
    answer.status === "no_response" ? 0 : initial.scores[answer.taskId] ?? null,
  ])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const saveRequest = useRef<AbortController | null>(null);

  useEffect(() => () => saveRequest.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveRequest.current) return;
    const request = new AbortController();
    saveRequest.current = request;
    setSaving(true);
    setError(undefined);
    try {
      await api(endpoint, { method: "PUT", body: JSON.stringify({ scores }), signal: request.signal });
      if (!request.signal.aborted) onSaved();
    } catch (problem) {
      if (!request.signal.aborted) setError(message(problem));
    } finally {
      saveRequest.current = null;
      if (!request.signal.aborted) setSaving(false);
    }
  }

  function setScore(taskId: string, value: string) {
    setScores((previous) => ({ ...previous, [taskId]: value === "" ? null : Number(value) }));
  }

  return <form onSubmit={submit}>
    {tasks.map((task, index) => {
      const answer = initial.session.answers[index];
      const rubric = initial.session.rubric?.tasks[task.id];
      return <section key={task.id} className="card evaluation-card">
        <div className="actions between"><h2><span className="num">{task.id}</span> {task.title}</h2><span className="pill">{task.label}</span></div>
        <div className="review">
          <div><Stimulus task={task} /><p className="prompt">{task.prompt}</p><AnswerSummary answer={answer} /></div>
          <div className="assessment">
            <Criteria rubric={rubric} />
            {answer.status === "answered" ? <label className="field">{task.id} puanı
              <select required value={scores[task.id] ?? ""} onChange={(event) => setScore(task.id, event.target.value)} disabled={saving}>
                <option value="">Puan seçin</option><option value="0">0</option><option value="1">1</option><option value="2">2</option>
              </select>
            </label> : <p className="notice">{answer.status === "no_response" ? "Puan 0 · Yeterli fırsat verildi, yanıt yok." : `Puan boş · ${statusText[answer.status]}`}</p>}
          </div>
        </div>
      </section>;
    })}
    <Feedback error={error} />
    <div className="actions evaluation-actions">
      <button type="submit" className="primary" disabled={saving || !initial.session.rubric}>{saving ? "Kaydediliyor…" : "Değerlendirmeyi Kaydet"}</button>
    </div>
  </form>;
}

const scoreDescriptions = [
  ["0", "Hedef yanıt gözlenmedi"],
  ["1", "Kısmi doğru veya ipucuyla yanıt gözlendi"],
  ["2", "Doğru yanıt gözlendi"],
] as const;

function Criteria({ rubric }: { rubric?: RubricItem }) {
  return <div className="criteria">
    <h3>Puan Ölçütleri</h3>
    <dl>{scoreDescriptions.map(([score, description]) => <div key={score}><dt>{score}</dt><dd>{description}</dd></div>)}</dl>
    {rubric && <details>
      <summary>Soruya özgü puan anahtarı</summary>
      {rubric.instructions && <p className="hint pre-wrap">{rubric.instructions}</p>}
      <dl>{scoreDescriptions.map(([score]) => <div key={score}><dt>{score}</dt><dd>{rubric.criteria[score]}</dd></div>)}</dl>
      {rubric.examples && rubric.examples.length > 0 && <details className="hint"><summary>Örnekleri gör</summary><ul>{rubric.examples.map((example, index) => <li key={index}>{example}</li>)}</ul></details>}
    </details>}
  </div>;
}

function AnswerSummary({ answer }: { answer: Answer }) {
  return <div className="sample">
    <span className={`pill${answer.status === "skipped" || answer.status === "missing" ? " pill-neutral" : ""}`}>{statusText[answer.status]}</span>
    <h3>Çocuğun yanıtı</h3>
    <p>{answer.text || "—"}</p>
    {answer.target && <p className="hint"><b>İşaret edilen hedef</b> · {answer.target}</p>}
    {answer.phonetic && <p className="hint"><b>Fonetik yanıt</b> · {answer.phonetic}</p>}
    {answer.note && <p className="hint"><b>Uygulayıcı notu</b> · {answer.note}</p>}
  </div>;
}

function AiState({ result }: { result: ResultSummary }) {
  return <span className={`pill${result.aiStatus === "failed" ? " pill-error" : result.aiStatus === "completed" ? "" : " pill-neutral"}`}>
    {aiStatusText[result.aiStatus]}{result.aiSource === "mock" ? " · Simülasyon" : ""}
  </span>;
}

function ExpertTotal({ result }: { result: ResultSummary }) {
  return <><b>{displayScore(result.expertMean, 22)}</b>
    <small>{result.expertCount} / 3 uzman{result.expertCount === 3 && result.expertMean === null ? " · Eksik soru puanı" : ""}</small>
  </>;
}

function AiTotal({ result }: { result: ResultSummary }) {
  return <><b>{displayScore(result.aiTotal, 22)}</b>{result.aiStatus === "completed" && result.aiTotal === null && <small>{result.aiScored}/11 puanlandı</small>}</>;
}

export function ResultsView({ onOpen }: { onOpen: (id: string) => void }) {
  const resource = useResource<ResultSummary[]>("/api/results", 2400);
  return <>
    <Hero eyebrow="Oturum sonuçları" title="Sonuçlar">Kapatılmış oturumların uzman ve AI puanlarını karşılaştırın.</Hero>
    {resource.data ? <section className="card">
      <div className="actions between section-heading">
        <h2>Katılımcılar</h2>
        <a className="primary button-link" href="/api/export.xlsx" download><Icon name="download" />Excel’i indir</a>
      </div>
      <Feedback error={resource.error} />
      {resource.data.length === 0 ? <p className="hint">Henüz kapatılmış oturum yok.</p> : <div className="tablewrap">
        <table className="results-table">
          <thead><tr><th scope="col">Katılımcı</th><th scope="col">Üç DKT ortalaması</th><th scope="col">AI toplamı</th><th scope="col">AI durumu</th></tr></thead>
          <tbody>{resource.data.map((result) => <tr key={result.id}>
            <th scope="row"><button type="button" className="link participant-link" onClick={() => onOpen(result.id)}>{result.code}</button><small>{displayDate(result.finishedAt)}</small></th>
            <td><ExpertTotal result={result} /></td><td><AiTotal result={result} /></td><td><AiState result={result} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section> : <Loading error={resource.error} retry={resource.refresh} />}
  </>;
}

export function ResultView({ id, experts, onBack }: { id: string; experts: ExpertProfile[]; onBack: () => void }) {
  const endpoint = `/api/results/${encodeURIComponent(id)}`;
  const resource = useResource<ResultDetail>(endpoint, 2400);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string>();
  const result = resource.data;

  async function retry() {
    setRetrying(true);
    setError(undefined);
    try {
      await api(`${endpoint}/retry`, { method: "POST" });
      await resource.refresh();
    } catch (problem) {
      setError(message(problem));
    } finally {
      setRetrying(false);
    }
  }

  return <>
    <Hero eyebrow="Oturum sonuçları" title={result ? `Katılımcı ${result.code}` : "Oturum sonucu"}>
      {result ? `${result.age} ay · Uygulayıcı ${result.clinicianCode} · ${displayDate(result.finishedAt)}` : "Soru bazında puan karşılaştırması"}
    </Hero>
    <button className="back-link" type="button" onClick={onBack}><Icon name="back" />Sonuçlara dön</button>
    {result ? <>
      <section className="card">
        <div className="actions between section-heading"><h2>Oturum puanları</h2><AiState result={result} /></div>
        <div className="summary-pair"><div><h3>Üç DKT ortalaması</h3><ExpertTotal result={result} /></div><div><h3>AI toplamı</h3><AiTotal result={result} /></div></div>
        <div className="expert-totals">{experts.map((expert, index) => <span className="pill" key={expert.id}>{expert.name} · {displayScore(result.expertTotals[index], 22)}</span>)}</div>
        <p className="hint">Puan anahtarı {result.rubricVersion} · Görsel seti {result.stimulusVersion}{result.aiModel ? ` · ${result.aiModel}` : ""}</p>
        {result.aiMessage && <p className="notice">{result.aiMessage}</p>}
        <Feedback error={error ?? resource.error} />
        {result.aiStatus === "failed" && <button type="button" onClick={() => void retry()} disabled={retrying}>{retrying ? "Sıraya alınıyor…" : "AI puanlamasını yeniden dene"}</button>}
      </section>
      {tasks.map((task, index) => {
        const score = result.scoreRows[index];
        const answer = result.answers[index];
        return <section className="card evaluation-card" key={task.id}>
          <div className="actions between"><h2><span className="num">{task.id}</span> {task.title}</h2><span className="pill">{task.label}</span></div>
          <div className="review">
            <div><Stimulus task={task} /><p className="prompt">{task.prompt}</p><AnswerSummary answer={answer} /></div>
            <div className="tablewrap assessment">
              <table className="question-scores" aria-label={`${task.id}. soru puanları`}>
                <tbody>
                  {experts.map((expert, expertIndex) => <tr key={expert.id}><th scope="row">{expert.name}</th><td>{displayScore(score.expertScores[expertIndex])}</td></tr>)}
                  <tr><th scope="row">Üç DKT ortalaması</th><td>{displayScore(score.expertMean, 2)}</td></tr>
                  <tr><th scope="row">AI puanı</th><td>{displayScore(score.aiScore)}{result.aiSource === "mock" && score.aiScore !== null && <small>Simülasyon</small>}</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>;
      })}
    </> : <Loading error={resource.error} retry={resource.refresh} />}
  </>;
}
