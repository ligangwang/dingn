import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";

// Executed inside a minimal dingn.com frame. It must never mount the website,
// count as a visit, or expose anything except the existing opt-out preference.
export function reportPreference() {
  if (window.parent === window) return;
  const key = "dingn.analytics-consent.v1";
  function publish() {
    let allowed = false;
    try {
      allowed =
        localStorage.getItem(key) !== "denied" &&
        !document.cookie.split(";").some((c) => c.trim() === key + "=denied");
    } catch {
      /* Storage unavailable. Keep analytics off. */
    }
    window.parent.postMessage(
      { type: key, allowed },
      "https://assets.dingn.com",
    );
  }
  window.addEventListener("storage", publish);
  window.addEventListener("pageshow", publish);
  publish();
}

// Node 24 strips TypeScript syntax before serializing this self-contained script.
const script =
  "(" + reportPreference.toString().replaceAll("\r\n", "\n") + ")()";
const hash = createHash("sha256").update(script).digest("base64");
export function worldPreference(res: ServerResponse) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy":
      "default-src 'none'; script-src 'sha256-" +
      hash +
      "'; frame-ancestors https://assets.dingn.com; base-uri 'none'; form-action 'none'",
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
    "Referrer-Policy": "no-referrer",
  });
  res.end(
    "<!doctype html><title>Analytics preference</title><script>" +
      script +
      "</script>",
  );
}
