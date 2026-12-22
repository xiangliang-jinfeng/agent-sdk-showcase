import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AUREVIA Opening Intelligence｜新酒店开业智能门户",
  description: "面向 AUREVIA 大中华区新开业团队的全流程智能管理门户概念演示。",
  openGraph: {
    title: "AUREVIA Opening Intelligence",
    description: "把开业项目、技术产品、检查清单和团队知识组织在同一个 Agent 工作面。",
    type: "website",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hans">
      <body>{children}</body>
    </html>
  );
}
