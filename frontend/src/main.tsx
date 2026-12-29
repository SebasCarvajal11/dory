import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import "./index.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { DEFAULT_ACCENT } from "./lib/format";

const savedAccent = localStorage.getItem("aura-accent");
document.documentElement.style.setProperty(
  "--accent",
  savedAccent && savedAccent !== "#007AFF" ? savedAccent : DEFAULT_ACCENT
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <ErrorBoundary scope="DORY">
        <App />
      </ErrorBoundary>
    </MotionConfig>
  </StrictMode>
);
