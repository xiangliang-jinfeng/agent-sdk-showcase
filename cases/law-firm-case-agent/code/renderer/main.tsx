import { createRoot } from "react-dom/client";

import "../app/globals.css";
import Home from "../app/page";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing renderer root element");
}

createRoot(root).render(<Home />);

if ("serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js");
  });
}
