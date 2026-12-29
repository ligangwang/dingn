"use client";
import { useEffect, useState } from "react";
import { useLocale } from "./locale";
import { feedbackKey } from "@/lib/feedback-game";
import { stripLocale } from "@/lib/i18n";

// Only an interactive login sets the pending marker. Reloading with an
// existing cookie, signing in inside Feedback, or opening an embed is quiet.
export function FeedbackTip({ uid, path }: { uid?: string; path: string }) {
  const { t } = useLocale();
  const [active, setActive] = useState("");
  useEffect(() => {
    if (!uid || !path) return;
    const page = stripLocale(path);
    if (/^\/(signin|embed|admin|feedback)(\/|$)/.test(page)) return;
    const seen = feedbackKey + "." + uid;
    try {
      if (sessionStorage.getItem(feedbackKey) !== uid) return;
      sessionStorage.removeItem(feedbackKey);
      if (localStorage.getItem(seen)) return;
      localStorage.setItem(seen, "1");
      setActive(uid);
    } catch {
      return;
    }
  }, [path, uid]);
  useEffect(() => {
    if (!active) return;
    const stop = setTimeout(() => setActive(""), 8000);
    return () => clearTimeout(stop);
  }, [active]);
  if (
    !uid ||
    active !== uid ||
    !path ||
    /^\/(signin|feedback|embed|admin)(\/|$)/.test(stripLocale(path))
  )
    return null;
  return (
    <aside className="feedback-tip" aria-label={t("Feedback")}>
      <span role="status">
        {t("Hover over a game cover or press and hold it to send feedback.")}
      </span>
      <button
        type="button"
        onClick={() => setActive("")}
        aria-label={t("Close")}
      >
        ×
      </button>
    </aside>
  );
}
