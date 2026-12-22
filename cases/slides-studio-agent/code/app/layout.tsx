import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Qoder Slides Studio",
  description: "在本机导入 PPTX 或 HTML，按整套或单页检索、打标签并组装为可播放的 HTML Slides。",
  icons: { icon: "/favicon.png", shortcut: "/favicon.png", apple: "/favicon.png" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
