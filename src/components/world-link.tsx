"use client";
import type { ComponentPropsWithoutRef } from "react";
import { useLocale } from "./locale";

// The game runs on another origin. Pass only the selected public language,
// never sign-in, challenge or feedback parameters from the current tab.
export function WorldLink({
  city,
  ...props
}: Omit<ComponentPropsWithoutRef<"a">, "href"> & { city?: string }) {
  const { locale } = useLocale();
  const url = new URL("https://world.dingn.com/");
  if (city === "sf" || city === "nyc") url.pathname = "/" + city + "/";
  if (locale !== "en") url.searchParams.set("lang", locale);
  return <a {...props} href={url.href} />;
}
