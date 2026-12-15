import { persistentId, driveId, driveSlug } from "../data/drive.mjs";
import { localeFromPath, localeInfo, stripLocale } from "@/lib/i18n";
export const measurementId = "G-QDV6QLR932";
export const consentKey = "dingn.analytics-consent.v1";
export type AnalyticsConsent = "granted" | "denied" | null;
const titles: Record<string, string> = {
  "/": "Home",
  "/account/": "Account",
  "/adventure/": "Adventure",
  "/casual/": "Casual",
  "/coins/": "Coins",
  "/developers/": "Developers",
  "/developers/agreement/": "Developer agreement",
  "/developers/games/": "Developer games",
  "/developers/playground/": "Developer playground",
  "/feedback/": "Feedback",
  "/kingdom/": "Kingdom",
  "/leaderboard/": "Leaderboard",
  "/challenges/": "Challenges",
  "/memory/": "Memory games",
  "/opt-out/": "Opt out",
  "/privacy/": "Privacy",
  "/puzzle/": "Puzzle",
  "/signin/": "Sign in",
  "/terms/": "Terms",
};
const SEGMENT = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/**
 * Every page is tracked except the admin pages (/admin/, /zh/admin/, …).
 * Paths are reduced to plain lowercase segments, so no query, hash or odd
 * text reaches Google; a path that doesn't fit is reported as "/other/".
 */
export function analyticsPage(path: string) {
  const clean = path.split(/[?#]/)[0];
  const normalized = clean.endsWith("/") ? clean : clean + "/";
  // Pages in another language are reported as "Title (es)", at their own path.
  const locale = localeFromPath(normalized);
  const prefix = localeInfo(locale).path;
  const rest = stripLocale(normalized);
  const tag = prefix ? prefix.slice(1) : "";
  const segments = rest.split("/").filter(Boolean);
  if (segments[0] === "admin") return null;
  // A player's page is reported without their number.
  if (segments[0] === "player")
    return {
      path: `${prefix}/player/`,
      title: tag ? `Player (${tag})` : "Player",
    };
  if (!segments.every((part) => SEGMENT.test(part)))
    return { path: `${prefix}/other/`, title: "Other" };
  const title =
    titles[rest] ??
    (segments[0] === "play" && segments.length === 2
      ? `Play ${segments[1]}`
      : segments.join(" / "));
  return {
    path: normalized,
    title: tag ? `${title} (${tag})` : title,
  };
}
type AnalyticsWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  dingnAnalyticsStarted?: boolean;
  dingnAnalyticsPage?: string;
};

// Keep attribution on the initial hit only. Never forward the referring
// path, credentials, search text, challenge data or arbitrary query fields.
export function landingAttribution(search: string, referrer: string) {
  let origin = "";
  try {
    const url = new URL(referrer);
    if (
      /^https?:$/.test(url.protocol) &&
      !/(^|\.)dingn\.com$/.test(url.hostname) &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname)
    )
      origin = url.protocol + "//" + url.hostname + "/";
  } catch {
    /* Direct visit or invalid referrer. */
  }
  const query = new URLSearchParams(search);
  const tags = new URLSearchParams();
  for (const key of ["utm_source", "utm_medium", "utm_campaign"]) {
    const value = query.get(key);
    if (value && /^[a-z][a-z0-9_-]{0,39}$/i.test(value)) tags.set(key, value);
  }
  return { origin, suffix: tags.size ? "?" + tags.toString() : "" };
}

// Never attach account identifiers, form fields, or provider errors.
export function trackAuthEvent(
  event: "signup_submit" | "signup_error" | "sign_up" | "login",
  method: "email" | "google",
) {
  const w = window as AnalyticsWindow;
  if (
    !w.dingnAnalyticsPage ||
    analyticsPage(location.pathname)?.path !== w.dingnAnalyticsPage
  )
    return;
  try {
    w.gtag?.("event", event, { method, send_to: measurementId });
  } catch {
    // Analytics must never interrupt sign-in.
  }
}

export type GameEvent =
  "game_open" | "game_start" | "game_complete" | "game_over" | "play_again";
export function trackGameEvent(
  event: GameEvent | import("./game-bridge").DriveEvent,
  game: string,
  metrics?: Record<string, number>,
) {
  const w = window as AnalyticsWindow;
  const path = w.dingnAnalyticsPage;
  if (
    !path ||
    !SEGMENT.test(game) ||
    (stripLocale(path) !== `/play/${game}/` &&
      !(game === driveId && driveSlug(stripLocale(path)))) ||
    analyticsPage(location.pathname)?.path !== path
  )
    return;
  w.gtag?.("event", event, {
    ...metrics,
    played_game_id: persistentId(game),
    send_to: measurementId,
  });
}

export function syncAnalytics(
  consent: AnalyticsConsent,
  pathname: string,
  hostname = window.location.hostname,
) {
  const w = window as AnalyticsWindow;
  const page = analyticsPage(pathname);
  const allowed =
    consent === "granted" &&
    ["dingn.com", "www.dingn.com"].includes(hostname) &&
    !!page;
  (w as unknown as Record<string, unknown>)[`ga-disable-${measurementId}`] =
    !allowed;
  if (!allowed) {
    if (w.dingnAnalyticsStarted && consent !== "granted")
      w.gtag!("consent", "update", { analytics_storage: "denied" });
    w.dingnAnalyticsPage = undefined;
    return;
  }
  if (w.dingnAnalyticsPage === page!.path) return;
  const landing = !w.dingnAnalyticsStarted
    ? landingAttribution(window.location.search, document.referrer)
    : null;
  const values = {
    page_location: `https://dingn.com${page!.path}${landing?.suffix ?? ""}`,
    page_title: page!.title,
    page_referrer: w.dingnAnalyticsPage
      ? `https://dingn.com${w.dingnAnalyticsPage}`
      : (landing?.origin ?? ""),
  };
  if (!w.dingnAnalyticsStarted) {
    w.dataLayer = w.dataLayer || [];
    w.gtag = function (..._args: unknown[]) {
      w.dataLayer!.push(arguments);
    };
    w.gtag("consent", "default", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    w.gtag("js", new Date());
    // Set page context before config so SPA navigation can replace it.
    w.gtag("set", values);
    w.gtag("config", measurementId, {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
    script.id = "dingn-google-analytics";
    document.head.appendChild(script);
    w.dingnAnalyticsStarted = true;
  } else {
    w.gtag!("set", values);
  }
  w.gtag!("consent", "update", { analytics_storage: "granted" });
  w.gtag!("event", "page_view", { ...values, send_to: measurementId });
  w.dingnAnalyticsPage = page!.path;
}
export function clearAnalyticsCookies() {
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0].trim();
    if (name === "_ga" || name.startsWith("_ga_")) {
      for (const domain of [
        "",
        "; domain=dingn.com",
        "; domain=.dingn.com",
        "; domain=www.dingn.com",
      ]) {
        document.cookie = `${name}=; Max-Age=0; path=/${domain}`;
      }
    }
  }
}
