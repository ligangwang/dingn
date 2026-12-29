"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocale } from "./locale";
import { feedbackQuery, type FeedbackGame } from "@/lib/feedback-game";

// A sibling of the game link keeps the entire original cover target intact.
// Touch players can press and hold. Ordinary taps and vertical scrolling
// continue to belong to the game and the page.
export function FeedbackCover({
  game,
  title,
  children,
}: {
  game: FeedbackGame;
  title: string;
  children: ReactNode;
}) {
  const { href, t } = useLocale();
  const [held, setHeld] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touch = useRef({ x: 0, y: 0 });
  const ignoreTap = useRef(false);
  const cancel = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
  };
  useEffect(() => cancel, []);
  useEffect(() => {
    if (!held) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setHeld(false);
    };
    const timer = setTimeout(() => setHeld(false), 6500);
    document.addEventListener("pointerdown", outside);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", outside);
    };
  }, [held]);
  return (
    <div
      className="feedback-cover"
      data-held={held || undefined}
      ref={box}
      onPointerDown={(event) => {
        cancel();
        ignoreTap.current = false;
        if (
          event.pointerType !== "touch" ||
          !event.isPrimary ||
          (event.target as Element).closest(".cover-feedback")
        )
          return;
        touch.current = { x: event.clientX, y: event.clientY };
        hold.current = setTimeout(() => {
          ignoreTap.current = true;
          setHeld(true);
        }, 550);
      }}
      onPointerMove={(e) => {
        if (
          hold.current &&
          Math.hypot(e.clientX - touch.current.x, e.clientY - touch.current.y) >
            9
        )
          cancel();
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => {
        if (hold.current || ignoreTap.current) e.preventDefault();
      }}
      onClickCapture={(e) => {
        if (ignoreTap.current && e.detail > 0) {
          e.preventDefault();
          e.stopPropagation();
          ignoreTap.current = false;
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setHeld(false);
      }}
    >
      {children}
      <a
        className="cover-feedback"
        aria-label={t("Feedback") + " · " + title}
        title={t("Feedback")}
        href={href("/feedback/") + feedbackQuery(game)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 18H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-7l-6 4Z" />
          <path d="M7 9h10M7 13h6" />
        </svg>
        <span>{t("Feedback")}</span>
      </a>
    </div>
  );
}
