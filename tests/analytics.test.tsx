import { beforeEach, expect, test } from "vitest";
import {
  analyticsPage,
  landingAttribution,
  trackAuthEvent,
  trackGameEvent,
  syncAnalytics,
  measurementId,
  clearAnalyticsCookies,
} from "../src/lib/analytics";

const state = window as unknown as Record<string, any>;
const commands = () =>
  (state.dataLayer || []).map((entry: ArrayLike<unknown>) => Array.from(entry));
const views = () =>
  commands().filter(
    (entry: unknown[]) => entry[0] === "event" && entry[1] === "page_view",
  );
beforeEach(() => {
  history.replaceState(null, "", "/");
  for (const key of [
    "gtag",
    "dataLayer",
    "dingnAnalyticsStarted",
    "dingnAnalyticsPage",
    `ga-disable-${measurementId}`,
  ])
    delete state[key];
  document.getElementById("dingn-google-analytics")?.remove();
});
test("only the first view carries a referring host and safe campaign tags", () => {
  history.replaceState(
    null,
    "",
    "/?utm_source=reddit&utm_medium=social&utm_campaign=summer-26&utm_content=private&email=secret#hidden",
  );
  Object.defineProperty(document, "referrer", {
    configurable: true,
    value: "https://user:secret@www.google.com/search?q=private",
  });
  try {
    syncAnalytics("granted", "/", "dingn.com");
    syncAnalytics("granted", "/casual/", "dingn.com");
    expect(views()[0][2]).toMatchObject({
      page_referrer: "https://www.google.com/",
      page_location:
        "https://dingn.com/?utm_source=reddit&utm_medium=social&utm_campaign=summer-26",
    });
    expect(views()[1][2]).toMatchObject({
      page_location: "https://dingn.com/casual/",
      page_referrer: "https://dingn.com/",
    });
    expect(JSON.stringify(commands())).not.toMatch(/private|secret|hidden/);
  } finally {
    Reflect.deleteProperty(document, "referrer");
  }
});
test("rejects unsafe campaigns, self referrals and non-web referrers", () => {
  for (const ref of [
    "bad",
    "file:///private",
    "https://www.dingn.com/",
    "https://127.0.0.1/",
  ]) {
    expect(
      landingAttribution(
        "?utm_source=test%40example.com&utm_campaign=12345",
        ref,
      ),
    ).toEqual({ origin: "", suffix: "" });
  }
});
test("game events require an enabled tag and the current game's page", () => {
  history.replaceState(null, "", "/zh/play/hello/");
  trackGameEvent("game_open", "hello");
  syncAnalytics("granted", location.pathname, "dingn.com");
  trackGameEvent("game_start", "other");
  trackGameEvent("game_start", "hello");
  syncAnalytics("denied", location.pathname, "dingn.com");
  trackGameEvent("game_complete", "hello");
  expect(
    commands()
      .filter((e: string[]) => e[0] === "event")
      .slice(1),
  ).toEqual([
    [
      "event",
      "game_start",
      { played_game_id: "hello", send_to: measurementId },
    ],
  ]);
});
test("no tag or events before permission, on previews, or on admin pages", () => {
  for (const consent of [null, "denied"] as const)
    syncAnalytics(consent, "/", "dingn.com");
  syncAnalytics("granted", "/", "localhost");
  syncAnalytics("granted", "/", "dingn-web.run.app");
  syncAnalytics("granted", "/admin/feedback/", "dingn.com");
  syncAnalytics("granted", "/zh/admin/users/", "dingn.com");
  syncAnalytics("granted", "/admin", "dingn.com");
  expect(document.getElementById("dingn-google-analytics")).toBeNull();
  expect(commands()).toEqual([]);
});
test("tracks one sanitized view per route and disables automatic page views", () => {
  syncAnalytics("granted", "/?email=private@example.com", "dingn.com");
  syncAnalytics("granted", "/play/memory?search=secret#private", "dingn.com");
  syncAnalytics("granted", "/play/memory/", "dingn.com");
  expect(views()).toHaveLength(2);
  expect(views()[1][2]).toMatchObject({
    page_location: "https://dingn.com/play/memory/",
    page_title: "Play memory",
    page_referrer: "https://dingn.com/",
  });
  expect(JSON.stringify(commands())).not.toMatch(/private|secret/);
  expect(
    commands().find((entry: unknown[]) => entry[0] === "config")?.[2],
  ).toMatchObject({ send_page_view: false, allow_google_signals: false });
  expect(document.querySelectorAll("#dingn-google-analytics")).toHaveLength(1);
});
test("revocation stops collection and re-grant resumes without adding a second tag", () => {
  syncAnalytics("granted", "/", "dingn.com");
  syncAnalytics("denied", "/play/memory/", "dingn.com");
  expect(state[`ga-disable-${measurementId}`]).toBe(true);
  expect(views()).toHaveLength(1);
  syncAnalytics("granted", "/play/memory/", "dingn.com");
  expect(state[`ga-disable-${measurementId}`]).toBe(false);
  expect(views()).toHaveLength(2);
  expect(document.querySelectorAll("#dingn-google-analytics")).toHaveLength(1);
  syncAnalytics("granted", "/admin/feedback/", "dingn.com");
  expect(state[`ga-disable-${measurementId}`]).toBe(true);
  expect(views()).toHaveLength(2);
});
test("clears Analytics cookies while preserving other cookies", () => {
  document.cookie = "_ga=test; path=/";
  document.cookie = "_ga_QDV6QLR932=test; path=/";
  document.cookie = "preference=keep; path=/";
  clearAnalyticsCookies();
  expect(document.cookie).not.toContain("_ga");
  expect(document.cookie).toContain("preference=keep");
});
test("tracks every page except admin, in both languages", () => {
  expect(analyticsPage("/")).toEqual({ path: "/", title: "Home" });
  // A player's page is reported without their public number.
  expect(analyticsPage("/player/7302518846/")).toEqual({
    path: "/player/",
    title: "Player",
  });
  expect(analyticsPage("/zh/player/7302518846/")).toEqual({
    path: "/zh/player/",
    title: "Player (zh)",
  });
  expect(analyticsPage("/zh")).toEqual({ path: "/zh/", title: "Home (zh)" });
  expect(analyticsPage("/casual/")).toEqual({
    path: "/casual/",
    title: "Casual",
  });
  expect(analyticsPage("/zh/puzzle")).toEqual({
    path: "/zh/puzzle/",
    title: "Puzzle (zh)",
  });
  expect(analyticsPage("/play/crowdrush/?c=Xq3v9TzK1bWm")).toEqual({
    path: "/play/crowdrush/",
    title: "Play crowdrush",
  });
  expect(analyticsPage("/account/")).toEqual({
    path: "/account/",
    title: "Account",
  });
  expect(analyticsPage("/kingdom/")?.title).toBe("Kingdom");
  expect(analyticsPage("/admin/")).toBeNull();
  expect(analyticsPage("/admin/players/")).toBeNull();
  expect(analyticsPage("/zh/admin/feedback/")).toBeNull();
  expect(analyticsPage("/play/someone@example.com/")).toEqual({
    path: "/other/",
    title: "Other",
  });
});

test("auth events keep only the method and stop after opt-out", () => {
  history.replaceState(null, "", "/es/signin/?next=private");
  trackAuthEvent("signup_submit", "email");
  syncAnalytics("granted", location.pathname, "dingn.com");
  trackAuthEvent("sign_up", "email");
  trackAuthEvent("login", "google");
  syncAnalytics("denied", location.pathname, "dingn.com");
  trackAuthEvent("signup_error", "email");
  expect(
    commands()
      .filter((e: string[]) => e[0] === "event")
      .slice(1),
  ).toEqual([
    ["event", "sign_up", { method: "email", send_to: measurementId }],
    ["event", "login", { method: "google", send_to: measurementId }],
  ]);
  expect(JSON.stringify(commands())).not.toContain("private");
});
