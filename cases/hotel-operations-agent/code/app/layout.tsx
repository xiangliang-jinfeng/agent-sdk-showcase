import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./ui-refinement.css";

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#183f4d",
};

export const metadata: Metadata = {
  applicationName: "Hotel AI Workspace",
  title: "Hotel AI Workspace｜酒店智能工作中心",
  description: "面向酒店当值经理与一线服务团队的智能工作中心概念演示。",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/app-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/app-icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Hotel AI Workspace",
  },
  openGraph: {
    title: "Hotel AI Workspace",
    description: "酒店当值经理与一线服务团队的统一工作中心。",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Hotel AI Workspace",
    description: "酒店当值经理与一线服务团队的统一工作中心。",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hans">
      <body>{children}</body>
    </html>
  );
}
