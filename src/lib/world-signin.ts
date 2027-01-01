import type { Locale } from "./i18n";

// Return only to a known World entry point. Never forward a supplied URL,
// the caller's other query parameters, or any session data.
export function worldDestination(query: URLSearchParams, locale: Locale) {
  switch (query.get("world")) {
    case "1":
      return "https://assets.dingn.com/?signed-in=1";
    case "play": {
      const city = query.get("city");
      const path =
        city && ["sf", "nyc", "shanghai"].includes(city) ? `/${city}/` : "/";
      const target = new URL(path, "https://world.dingn.com");
      target.searchParams.set("lang", locale);
      return target.href;
    }
    default:
      return null;
  }
}
