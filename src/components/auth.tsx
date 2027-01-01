"use client";
import { useLocale } from "@/components/locale";

import { trackAuthEvent } from "@/lib/analytics";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "./session";
import { friendlyError, isGamePage, safeDestination } from "@/lib/models";
import { worldDestination } from "@/lib/world-signin";

export function SignIn() {
  const { t, locale, href } = useLocale();

  const { user, ready, login, loginEmail } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // ?create=1 (from a challenge's invitation) opens on "Create account".
  const [world, setWorld] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    setWorld(worldDestination(query, locale));
    if (query.get("create") === "1") setCreate(true);
  }, [locale]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (ready && user) {
      const query = new URLSearchParams(window.location.search);
      const world = worldDestination(query, locale);
      if (world) {
        window.location.replace(world);
        return;
      }
      const next = safeDestination(query.get("next"), locale);
      // Play routes are served by the game registry. Load the selected
      // game with the new session even when the player was a guest before.
      if (isGamePage(next.split("?", 1)[0])) window.location.replace(next);
      else router.replace(next);
    }
  }, [ready, user, router, locale]);
  async function submit(emailLogin = false) {
    setPending(true);
    setError("");
    try {
      if (emailLogin) {
        if (create) trackAuthEvent("signup_submit", "email");
        if (create && password !== confirm)
          throw Object.assign(new Error("mismatch"), {
            code: "password-mismatch",
          });
        await loginEmail(email, password, create, confirm);
        trackAuthEvent(create ? "sign_up" : "login", "email");
        setPassword("");
        setConfirm("");
      } else await login();
    } catch (e) {
      if (emailLogin && create) trackAuthEvent("signup_error", "email");
      setError(friendlyError(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="center-page">
      <section className="signin-panel panel">
        <div className="round-icon" aria-hidden="true">
          ✦
        </div>
        {world ? (
          <>
            <h1>Dingn World</h1>
            <p>{t(create ? "Create account" : "Sign in")}</p>
          </>
        ) : (
          <>
            <h1>
              {t("Save your progress.")}
              <br />
              {t("Keep your streak.")}
            </h1>
          </>
        )}
        <form
          className="email-signin"
          onSubmit={(event) => {
            event.preventDefault();
            if (!pending) void submit(true);
          }}
        >
          <button
            className="secondary-button"
            type="button"
            disabled={pending}
            onClick={() => {
              setCreate(!create);
              setConfirm("");
              setError("");
            }}
          >
            {t(
              create
                ? "Already have an account? Sign in"
                : "New here? Create an account",
            )}
          </button>
          <label htmlFor="signin-email">{t("Email")}</label>
          <input
            id="signin-email"
            name="email"
            type="email"
            dir="ltr"
            autoComplete="username"
            required
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={pending}
          />
          <label htmlFor="signin-password">{t("Password")}</label>
          <input
            id="signin-password"
            name="password"
            type="password"
            autoComplete={create ? "new-password" : "current-password"}
            required
            minLength={create ? 8 : undefined}
            maxLength={4096}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={pending}
          />
          {create && (
            <>
              <label htmlFor="signin-confirm">{t("Confirm password")}</label>
              <input
                id="signin-confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={4096}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                disabled={pending}
              />
              <p>{t("Use at least 8 characters.")}</p>
            </>
          )}
          <button className="button" type="submit" disabled={!ready || pending}>
            {t(
              pending
                ? "Please wait…"
                : create
                  ? "Create account"
                  : "Sign in with email",
            )}
          </button>
        </form>
        <p className="signin-divider">{t("or")}</p>
        <button
          className="google-button"
          onClick={() => void submit()}
          disabled={!ready || pending}
        >
          <span aria-hidden="true" className="google-g">
            {t("G")}
          </span>
          {t(pending ? "Signing in…" : "Continue with Google")}
        </button>
        {error && (
          <p role="alert" className="error">
            {t(error)}
          </p>
        )}
        <Link
          className="quiet-link"
          href={
            world?.startsWith("https://world.dingn.com/") ? world : href("/")
          }
        >
          {t("Back to games")}
        </Link>
      </section>
    </div>
  );
}
export function AuthGate({
  children,
  returnTo,
}: {
  children: React.ReactNode;
  returnTo: string;
}) {
  const { t, locale, href } = useLocale();

  const { user, ready } = useSession();
  if (!ready)
    return (
      <div className="center-page">
        <p role="status">{t("Loading your game…")}</p>
      </div>
    );
  if (!user)
    return (
      <div className="center-page">
        <section className="signin-panel panel">
          <div className="round-icon" aria-hidden="true">
            ✦
          </div>
          <h1>{t("Your next game awaits.")}</h1>
          <p>{t("Sign in with your existing dingn account to continue.")}</p>
          <Link
            className="button"
            href={`${href("/signin/")}?next=${encodeURIComponent(href(returnTo))}`}
          >
            {t("Sign in to play")}
          </Link>
          <Link className="quiet-link" href={href("/")}>
            {t("Back to games")}
          </Link>
        </section>
      </div>
    );
  return children;
}
