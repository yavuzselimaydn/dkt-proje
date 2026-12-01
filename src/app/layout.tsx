import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./prototype.css";
import "./ui.css";

export const metadata: Metadata = {
  title: "DilDedektifi · Araştırma oturumu",
  description: "Yerel dil örnekleme ve bağımsız puanlama çalışma alanı",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="tr"><body>{children}</body></html>;
}
