"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, SessionDetail } from "../lib/contracts";
import { ExpertList, ExpertRating, ExpertsView, ResultsView, ResultView } from "./evaluation-view";
import { SetupView, TaskView } from "./sessions-view";
import { Icon, Loading, useResource } from "./ui";

type View = { kind: "setup" | "experts" | "results" }
  | { kind: "task" | "result"; id: string }
  | { kind: "expert-list"; expert: number }
  | { kind: "expert-rating"; expert: number; id: string };

const titles: Record<View["kind"], string> = {
  setup: "Oturum hazırlığı", task: "Görevler", experts: "Uzman değerlendirmesi",
  "expert-list": "Uzman değerlendirmesi", "expert-rating": "Uzman değerlendirmesi",
  results: "Sonuçlar", result: "Sonuç detayı",
};

function restoreView(hash: string): View {
  const [kind, first, second] = hash.slice(1).split("/");
  if (kind === "gorevler" && first) return { kind: "task", id: first };
  if (kind === "sonuclar") return first ? { kind: "result", id: first } : { kind: "results" };
  if (kind === "uzmanlar") {
    const expert = Number(first);
    if (Number.isInteger(expert) && expert >= 1 && expert <= 3) {
      return second ? { kind: "expert-rating", expert, id: second } : { kind: "expert-list", expert };
    }
    return { kind: "experts" };
  }
  return { kind: "setup" };
}

function hashFor(view: View) {
  switch (view.kind) {
    case "setup": return "#hazirlik";
    case "task": return `#gorevler/${view.id}`;
    case "experts": return "#uzmanlar";
    case "expert-list": return `#uzmanlar/${view.expert}`;
    case "expert-rating": return `#uzmanlar/${view.expert}/${view.id}`;
    case "results": return "#sonuclar";
    case "result": return `#sonuclar/${view.id}`;
  }
}

const sections = [
  { name: "Hazırlık", icon: "start", kinds: ["setup"] },
  { name: "Görevler", icon: "tasks", kinds: ["task"] },
  { name: "Uzmanlar", icon: "review", kinds: ["experts", "expert-list", "expert-rating"] },
  { name: "Sonuçlar", icon: "report", kinds: ["results", "result"] },
] as const;

export default function Home() {
  const app = useResource<AppState>("/api/state");
  const [view, setView] = useState<View>({ kind: "setup" });
  const [initialSession, setInitialSession] = useState<SessionDetail>();
  const [notification, setNotification] = useState("");
  const flushDraft = useRef<(() => Promise<boolean>) | null>(null);

  useEffect(() => {
    setView(restoreView(window.location.hash));
  }, []);

  useEffect(() => {
    if (!notification) return;
    const timer = window.setTimeout(() => setNotification(""), 4500);
    return () => window.clearTimeout(timer);
  }, [notification]);

  const registerSave = useCallback((flush: (() => Promise<boolean>) | null) => {
    flushDraft.current = flush;
  }, []);

  function show(next: View) {
    setView(next);
    window.history.replaceState(window.history.state, "", hashFor(next));
    window.scrollTo({ top: 0 });
  }

  async function navigate(next: View) {
    if (hashFor(view) === hashFor(next)) return;
    if (flushDraft.current && !(await flushDraft.current())) return;
    setInitialSession(undefined);
    show(next);
    if (next.kind === "setup") void app.refresh();
  }

  function start(session: SessionDetail) {
    setInitialSession(session);
    show({ kind: "task", id: session.id });
    void app.refresh();
  }

  function finished() {
    setInitialSession(undefined);
    show({ kind: "setup" });
    setNotification("Oturum kaydedildi.");
    void app.refresh();
  }

  const experts = app.data?.experts ?? [];
  const getExpertName = (id: number) => experts.find((expert) => expert.id === id)?.name ?? `DKT ${id}`;
  const navViews: (View | undefined)[] = [
    { kind: "setup" },
    view.kind === "task" ? view : app.data?.drafts[0] ? { kind: "task", id: app.data.drafts[0].id } : undefined,
    { kind: "experts" },
    { kind: "results" },
  ];

  function content() {
    switch (view.kind) {
      case "setup":
        return <SetupView state={app.data} stateError={app.error} retry={app.refresh} onStart={start} onOpen={(id) => void navigate({ kind: "task", id })} />;
      case "task":
        return <TaskView key={view.id} id={view.id} initial={initialSession} state={app.data} registerSave={registerSave} onFinish={finished} onSetup={() => void navigate({ kind: "setup" })} />;
      case "experts":
        return app.data ? <ExpertsView experts={experts} onChoose={(expert) => void navigate({ kind: "expert-list", expert })} /> : <Loading error={app.error} retry={app.refresh} />;
      case "expert-list":
        return <ExpertList key={view.expert} id={view.expert} name={getExpertName(view.expert)} onOpen={(id) => void navigate({ kind: "expert-rating", expert: view.expert, id })} onBack={() => void navigate({ kind: "experts" })} />;
      case "expert-rating":
        return <ExpertRating key={`${view.expert}/${view.id}`} id={view.expert} sessionId={view.id} name={getExpertName(view.expert)} onBack={() => void navigate({ kind: "expert-list", expert: view.expert })} />;
      case "results":
        return <ResultsView onOpen={(id) => void navigate({ kind: "result", id })} />;
      case "result":
        return <ResultView key={view.id} id={view.id} experts={experts} onBack={() => void navigate({ kind: "results" })} />;
    }
  }

  return <div id="app">
    <aside>
      <div className="brand"><span className="mark"><Icon name="frog" /></span><div>DilDedektifi<small>ARAŞTIRMA OTURUMU</small></div></div>
      <div>
        <p className="navlabel">Oturum akışı</p>
        <nav aria-label="Oturum akışı">
          {sections.map((section, index) => {
            const target = navViews[index];
            const active = section.kinds.some((kind) => kind === view.kind);
            return <button type="button" key={section.name} className={active ? "active" : undefined} aria-current={active ? "page" : undefined} disabled={!target} onClick={() => { if (target) void navigate(target); }}>
              <Icon name={section.icon} />{section.name}
            </button>;
          })}
        </nav>
      </div>
      <div className="railfoot"><span className="dot" />Yerel çalışma · v2.1</div>
    </aside>
    <main>
      <div className="top">
        <span><span className="top-path">Çalışma alanı　/　</span><strong>{titles[view.kind]}</strong></span>
        {app.data && <span className="pill top-mode">{app.data.mode === "study" ? "Araştırma ortamı" : "Deneme ortamı"}</span>}
      </div>
      <div className="page">{content()}</div>
    </main>
    <div id="msg" aria-live="polite">{notification}</div>
  </div>;
}
