"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import stimuli from "../lib/stimuli.json";
export { answerLabels as statusText, aiStatusLabels as aiStatusText } from "../lib/contracts";

export const tasks = stimuli.tasks;

export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...options,
    headers: options?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error ?? "İşlem tamamlanamadı. Tekrar deneyin.");
  }
  return data as T;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "Beklenmeyen bir hata oluştu.";
}

export function useResource<T>(url: string, interval = 0) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const controller = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    try {
      const data = await api<T>(url, { signal: request.signal });
      if (!request.signal.aborted) setState({ data });
    } catch (error) {
      if (!request.signal.aborted) setState((previous) => ({ ...previous, error: message(error) }));
    }
  }, [url]);

  useEffect(() => {
    void refresh();
    return () => controller.current?.abort();
  }, [refresh]);

  useEffect(() => {
    if (!interval) return;
    const timer = window.setInterval(refresh, interval);
    return () => window.clearInterval(timer);
  }, [interval, refresh]);

  return { ...state, refresh };
}

const iconPaths = {
  frog: <><path d="M4 10a4 4 0 0 1 6-5 9 9 0 0 1 4 0 4 4 0 0 1 6 5c3 6-1 10-8 10S1 16 4 10Z"/><path d="M8 14q4 4 8 0"/><circle cx="7" cy="8" r=".8"/><circle cx="17" cy="8" r=".8"/></>,
  start: <><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h5"/></>,
  tasks: <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m5 16 5-5 4 4 2-2 3 3"/></>,
  review: <><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3q4 1 3 6"/></>,
  report: <path d="M6 3h9l4 4v14H6zM9 11h7m-7 4h7"/>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>,
  back: <path d="M20 12H5m6 6-6-6 6-6"/>,
  leaf: <path d="M4 18C1 8 9 4 21 3c-1 10-5 17-15 15m-3 3L15 9"/>,
  eye: <><path d="M2 12q10-15 20 0-10 15-20 0Z"/><circle cx="12" cy="12" r="3"/></>,
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>,
};

export function Icon({ name }: { name: keyof typeof iconPaths }) {
  return <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{iconPaths[name]}</svg>;
}

export function Hero({ eyebrow, title, children, illustration }: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
  illustration?: boolean;
}) {
  return <header className="hero">
    <div className={illustration ? "herocopy" : undefined}>
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </div>
    {illustration && <img className="heroart" src="/frog-cover.svg" alt="" />}
  </header>;
}

export function CardTitle({ icon, children }: { icon: keyof typeof iconPaths; children: ReactNode }) {
  return <div className="cardhead"><span className="iconbox"><Icon name={icon} /></span><h2>{children}</h2></div>;
}

export function Stimulus({ task, full = false }: { task: typeof tasks[number]; full?: boolean }) {
  return <div className={`${full ? "bigscene" : "scene"} user-scene`}>
    <img src={`/stimuli/${task.id}.jpg`} alt={`${task.title} görseli`} width={task.width} height={task.height} loading={full ? "eager" : "lazy"} />
  </div>;
}

export function Modal({ className, label, children, onClose }: {
  className?: string;
  label: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className={className} aria-label={label} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    {children}
  </dialog>;
}

export function Feedback({ error }: { error?: string }) {
  return error ? <p className="notice err" role="alert">{error}</p> : null;
}

export function Loading({ error, retry }: { error?: string; retry: () => void }) {
  return <div className="card">
    {error ? <><Feedback error={error} /><button type="button" onClick={retry}>Yeniden yükle</button></> : <p className="hint" role="status">Yükleniyor…</p>}
  </div>;
}

const dateFormatter = new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeStyle: "short" });
const scoreFormatter = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });

export function displayDate(date: string | null) {
  return date ? dateFormatter.format(new Date(date)) : "—";
}

export function displayScore(score: number | null | undefined, maximum?: number) {
  return score == null ? "—" : `${scoreFormatter.format(score)}${maximum ? ` / ${maximum}` : ""}`;
}
