"use client";
import { WorldLink } from "./world-link";
import { useLocale } from "@/components/locale";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  feedbackSubject,
  feedbackQuery,
  feedbackGame,
  type FeedbackGame,
} from "@/lib/feedback-game";
import { useSession } from "./session";
import { submitFeedback } from "@/lib/feedback";
import { friendlyError } from "@/lib/models";

export function Feedback() {
  const { t, locale, href } = useLocale();

  const { user, ready, login } = useSession();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const [game, setGame] = useState<FeedbackGame | null>(null);
  const subject = feedbackSubject(game);
  const context = subject ? subject + "\n" : "";
  const destination = href("/feedback/") + (game ? feedbackQuery(game) : "");
  const draftKey = "dingn.feedback.draft";
  useEffect(() => {
    const selected = feedbackGame(window.location.search);
    setGame(selected);
    try {
      const raw = sessionStorage.getItem(draftKey);
      if (!raw) return;
      sessionStorage.removeItem(draftKey);
      const { forGame, draft, time } = JSON.parse(raw);
      if (
        forGame === feedbackSubject(selected) &&
        typeof draft === "string" &&
        Date.now() - time < 15 * 60 * 1000
      )
        setMessage(draft.slice(0, 5000 - (forGame ? forGame.length + 1 : 0)));
    } catch {}
  }, []);
  function saveDraft() {
    try {
      if (message)
        sessionStorage.setItem(
          draftKey,
          JSON.stringify({
            draft: message,
            forGame: subject,
            time: Date.now(),
          }),
        );
      else sessionStorage.removeItem(draftKey);
    } catch {}
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !user) return;
    if (!message.trim()) {
      setError("Please enter your feedback.");
      return;
    }
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await submitFeedback(user.uid, context + message.trim());
      try {
        sessionStorage.removeItem(draftKey);
      } catch {}
      setSent(true);
      setMessage("");
    } catch {
      setError(
        "We couldn’t save your feedback. Your message is still here; please try again.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function signIn() {
    setPending(true);
    setError("");
    try {
      await login();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="settings container feedback-page">
      <h1>{t("We’re listening.")}</h1>
      <p>
        {t(
          "Share an idea, report a problem, or tell us what would make dingn better.",
        )}
      </p>
      {subject && <p className="feedback-game">{subject}</p>}
      <section className="panel">
        {sent ? (
          <div role="status">
            <h2>{t("Thanks for your feedback.")}</h2>
            <p>
              {t("Your message has been saved for the dingn team to review.")}
            </p>
          </div>
        ) : (
          <form onSubmit={submit}>
            <label htmlFor="feedback-message">{t("Your feedback")}</label>
            <textarea
              id="feedback-message"
              required
              maxLength={5000 - context.length}
              rows={7}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={pending}
              aria-describedby="feedback-note"
            />
            <p id="feedback-note">
              {t(
                "Only the dingn team can read your feedback. Up to 5,000 characters.",
              )}
            </p>
            {user ? (
              <button
                className="button"
                type="submit"
                disabled={pending || !ready || !message.trim()}
              >
                {t(pending ? "Saving…" : "Submit feedback")}
              </button>
            ) : (
              <>
                <p>{t("Sign in to submit. Your draft will stay here.")}</p>
                <Link
                  className="button"
                  href={
                    href("/signin/") +
                    "?next=" +
                    encodeURIComponent(destination)
                  }
                  onClick={saveDraft}
                >
                  {t("Sign in with email")}
                </Link>
                <button
                  className="google-button"
                  type="button"
                  onClick={signIn}
                  disabled={pending || !ready}
                >
                  {t(pending ? "Signing in…" : "Continue with Google")}
                </button>
              </>
            )}
          </form>
        )}
        {error && (
          <p role="alert" className="error">
            {t(error)}
          </p>
        )}
      </section>
      {game?.id === "world" ? (
        <WorldLink className="quiet-link" city={game.city}>
          {t("Back to games")} · Dingn World
        </WorldLink>
      ) : (
        <Link
          className="quiet-link"
          href={href(game ? "/play/" + game.id + "/" : "/")}
        >
          {t("Back to games")}
        </Link>
      )}
    </div>
  );
}
