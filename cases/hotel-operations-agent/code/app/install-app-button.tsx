"use client";

import { useEffect, useRef, useState } from "react";

type InstallChoice = {
  outcome: "accepted" | "dismissed";
  platform: string;
};

type BeforeInstallPromptEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<InstallChoice>;
};

export function InstallAppButton() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [hidden, setHidden] = useState(true);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean };
    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || navigatorWithStandalone.standalone === true;
    const desktopShell = Boolean(window.desktopShell);
    const visibilityFrame = window.requestAnimationFrame(() => {
      setHidden(standalone || desktopShell);
    });

    const handlePrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
      setHidden(false);
    };
    const handleInstalled = () => {
      setInstallPrompt(null);
      setShowHint(false);
      setHidden(true);
    };

    window.addEventListener("beforeinstallprompt", handlePrompt);
    window.addEventListener("appinstalled", handleInstalled);

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      }).catch(() => undefined);
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", handlePrompt);
      window.removeEventListener("appinstalled", handleInstalled);
      window.cancelAnimationFrame(visibilityFrame);
      if (hintTimer.current) clearTimeout(hintTimer.current);
    };
  }, []);

  async function install() {
    if (!installPrompt) {
      setShowHint(true);
      if (hintTimer.current) clearTimeout(hintTimer.current);
      hintTimer.current = setTimeout(() => setShowHint(false), 7_000);
      return;
    }

    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    setInstallPrompt(null);
    if (choice.outcome === "dismissed") setShowHint(true);
  }

  if (hidden) return null;

  return <div className="install-app-entry-v10">
    <button className="nav-item install-app-button-v10" onClick={() => void install()}>
      <span className="nav-icon nav-icon-install-v10" aria-hidden="true"><i /></span>
      <span>安装桌面应用</span>
    </button>
    {showHint && <div className="install-app-hint-v10" role="status">
      在 Chrome 地址栏点击安装图标，或打开右上角菜单选择“安装 Hotel AI Workspace”。
    </div>}
  </div>;
}
