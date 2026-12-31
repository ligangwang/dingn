"use client";
import type { ComponentPropsWithoutRef } from "react";
import { useLocale } from "./locale";

// Build a new URL. The recording flag requests a role check and grants no
// access on its own. Never forward the current tab's query or credentials.
export function WorldLink({
  city,
  recording = false,
  ...props
}: Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  city?: string;
  recording?: boolean;
}) {
  const { locale } = useLocale();
  const url = new URL("https://world.dingn.com/");
  if (city === "sf" || city === "nyc") {
    url.pathname = "/" + city + "/";
    if (recording) url.searchParams.set("record", "1");
  }
  if (locale !== "en") url.searchParams.set("lang", locale);
  return <a {...props} href={url.href} />;
}
