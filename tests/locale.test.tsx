import React from "react";
import { afterEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  LocaleProvider,
  LanguageSwitcher,
  Text,
} from "../src/components/locale";
import { localeFromPath, localePath, translate } from "../src/lib/i18n";
import { safeDestination } from "../src/lib/models";
import { pageMetadata } from "../src/lib/seo";
import {
  developerRedirect,
  localizedRedirect,
  retiredRedirect,
} from "../scripts/locale-redirect.mjs";
import zhPack from "../locales/zh-CN.json";
const catalog = zhPack.strings as Record<string, string>;
afterEach(() => {
  cleanup();
  localStorage.clear();
  history.replaceState({}, "", "/");
});
test("specific sentence templates take priority over generic digit templates", () => {
  expect(translate("Round 2 · 4 digits", "zh-CN")).toBe(
    catalog["Round {0} · {1} digits"].replace("{0}", "2").replace("{1}", "4"),
  );
  expect(translate("Remember 0, 0, 7", "zh-CN")).toContain("0, 0, 7");
  expect(translate("Mia's feedback", "zh-CN")).toBe("Mia's feedback");
});
test("explicit language switching persists and moves to the other language's URL", async () => {
  history.replaceState({}, "", "/zh/word/?x=1#top");
  render(
    <LocaleProvider>
      <LanguageSwitcher />
      <Text>Sign in</Text>
    </LocaleProvider>,
  );
  expect(screen.getByText(catalog["Sign in"])).toBeTruthy();
  expect(document.documentElement.lang).toBe("zh-CN");
  await userEvent.setup().selectOptions(screen.getByRole("combobox"), "en");
  expect(screen.getByText("Sign in")).toBeTruthy();
  expect(document.documentElement.lang).toBe("en");
  expect(localStorage.getItem("dingn.locale")).toBe("en");
  expect(location.pathname + location.search + location.hash).toBe(
    "/word/?x=1#top",
  );
});
test("old ?lang= links open the Chinese URL and remember the choice", () => {
  history.replaceState({}, "", "/crowd/?lang=zh-CN");
  render(
    <LocaleProvider>
      <Text>Sign in</Text>
    </LocaleProvider>,
  );
  expect(screen.getByText(catalog["Sign in"])).toBeTruthy();
  expect(location.pathname + location.search).toBe("/zh/crowd/");
  expect(localStorage.getItem("dingn.locale")).toBe("zh-CN");
});
test("language paths map between English and /zh/ URLs", () => {
  expect(localePath("/word/", "zh-CN")).toBe("/zh/word/");
  expect(localePath("/", "zh-CN")).toBe("/zh/");
  expect(localePath("/zh/word/", "en")).toBe("/word/");
  expect(localePath("/zh/", "en")).toBe("/");
  expect(localePath("/zh/word/", "zh-CN")).toBe("/zh/word/");
  expect(localePath("/zhuyin/", "en")).toBe("/zhuyin/");
  expect(localeFromPath("/zh/")).toBe("zh-CN");
  expect(localeFromPath("/zhuyin/")).toBe("en");
  expect(safeDestination("/zh/play/memory/")).toBe("/zh/play/memory/");
  expect(safeDestination("https://evil.example/", "zh-CN")).toBe("/zh/");
});
test("the server redirects legacy language URLs permanently", () => {
  expect(localizedRedirect("/word/")).toBeNull();
  expect(localizedRedirect("/zh/word/")).toBeNull();
  expect(localizedRedirect("/word/?lang=zh-CN")).toBe("/zh/word/");
  expect(localizedRedirect("/?lang=zh-CN&a=1")).toBe("/zh/?a=1");
  expect(localizedRedirect("/zh/memory-ladder/?lang=en")).toBe(
    "/memory-ladder/",
  );
  expect(localizedRedirect("/zh/?lang=en")).toBe("/");
  expect(localizedRedirect("/account/?purchase=pending&lang=zh-CN")).toBe(
    "/zh/account/?purchase=pending",
  );
  expect(localizedRedirect("/en/word/")).toBe("/word/");
  expect(localizedRedirect("/en")).toBe("/");
});
test("every Chinese page declares its own canonical URL and hreflang alternates", () => {
  const meta = pageMetadata("/feedback/", "zh-CN");
  expect(meta.alternates?.canonical).toBe("https://dingn.com/zh/feedback/");
  // Every language's address, from the packs in locales/.
  expect(meta.alternates?.languages).toEqual({
    ar: "https://dingn.com/ar/feedback/",
    de: "https://dingn.com/de/feedback/",
    en: "https://dingn.com/feedback/",
    es: "https://dingn.com/es/feedback/",
    fil: "https://dingn.com/fil/feedback/",
    fr: "https://dingn.com/fr/feedback/",
    hi: "https://dingn.com/hi/feedback/",
    id: "https://dingn.com/id/feedback/",
    ja: "https://dingn.com/ja/feedback/",
    ko: "https://dingn.com/ko/feedback/",
    ms: "https://dingn.com/ms/feedback/",
    "pt-BR": "https://dingn.com/pt/feedback/",
    th: "https://dingn.com/th/feedback/",
    "ur-PK": "https://dingn.com/ur/feedback/",
    vi: "https://dingn.com/vi/feedback/",
    "zh-CN": "https://dingn.com/zh/feedback/",
    "zh-TW": "https://dingn.com/zh-tw/feedback/",
    "x-default": "https://dingn.com/feedback/",
  });
  // Link previews show a large picture in the page's language.
  expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
  expect(meta.openGraph?.images).toEqual([
    expect.objectContaining({ url: "https://dingn.com/og-zh.jpg" }),
  ]);
  expect(pageMetadata("/signin/", "en").robots).toEqual({
    index: false,
    follow: false,
  });
});

test("developer.dingn.com and dev.dingn.com open the developer pages", () => {
  const at = (host: string, url: string, header = "host") =>
    developerRedirect({ [header]: host }, url);
  expect(at("developer.dingn.com", "/")).toBe("https://dingn.com/developers/");
  expect(at("dev.dingn.com", "/playground/")).toBe(
    "https://dingn.com/developers/playground/",
  );
  expect(at("dev.dingn.com", "/zh/games/?x=1")).toBe(
    "https://dingn.com/zh/developers/games/?x=1",
  );
  expect(at("dev.dingn.com", "/zh")).toBe("https://dingn.com/zh/developers/");
  expect(at("developer.dingn.com", "/sdk/v1/dingn-sdk.js")).toBe(
    "https://dingn.com/sdk/v1/dingn-sdk.js",
  );
  expect(at("developer.dingn.com", "/developers")).toBe(
    "https://dingn.com/developers",
  );
  // A proxy in front sends the visitor's host in X-Forwarded-Host.
  expect(at("Developer.dingn.com", "/", "x-forwarded-host")).toBe(
    "https://dingn.com/developers/",
  );
  expect(at("dingn.com", "/")).toBeNull();
  expect(at("dingn-web-hlue2fivja-uc.a.run.app", "/")).toBeNull();
});

test("old links to the retired Logic and Decisions games open the home page", () => {
  expect(retiredRedirect("/logic/")).toBe("/");
  expect(retiredRedirect("/decisions")).toBe("/");
  expect(retiredRedirect("/zh/logic/?x=1")).toBe("/zh/");
  expect(retiredRedirect("/en/decisions/")).toBe("/");
  expect(retiredRedirect("/feedback/")).toBeNull();
  expect(retiredRedirect("/play/crowdrush/")).toBeNull();
});

test("old links to the Memory games open the Memory game, in the same language", () => {
  expect(retiredRedirect("/memory-ladder/")).toBe("/play/memory/");
  expect(retiredRedirect("/zh/memory-ladder")).toBe("/zh/play/memory/");
  expect(retiredRedirect("/word/")).toBe("/play/memory/#word");
  expect(retiredRedirect("/zh/number/")).toBe("/zh/play/memory/#number");
  expect(retiredRedirect("/en/card/")).toBe("/play/memory/#card");
  expect(retiredRedirect("/toString/")).toBeNull();
  expect(retiredRedirect("/play/memory/")).toBeNull();
  expect(retiredRedirect("/play/crowd/")).toBe("/play/crowdrush/");
  expect(retiredRedirect("/zh/play/crowd")).toBe("/zh/play/crowdrush/");
  expect(retiredRedirect("/play/crowdrush/")).toBeNull();
  expect(retiredRedirect("/logic/?lang=zh-CN")).toBe("/zh/");
  expect(retiredRedirect("/zh/decisions/?lang=en")).toBe("/");
  expect(retiredRedirect("/word/?lang=zh")).toBe("/zh/play/memory/#word");
});
