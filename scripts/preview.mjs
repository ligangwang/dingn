import { driveId, destination } from "../src/data/drive.mjs";
import { worldPreference } from "./world-preference.mts";
import { handleApi } from "./api.mjs";
import { handleBilling } from "./billing.mjs";
import { gameRoutes, handleGameApi } from "./game-api.mjs";
import {
  developerRedirect,
  localizedRedirect,
  retiredRedirect,
} from "./locale-redirect.mjs";
import {
  cachedRecord,
  cachedRecords,
  handleGames,
  isGamesPath,
  liveCatalog,
} from "./game-registry.mjs";
import {
  categoryPageHtml,
  embedPageHtml,
  gamePageHtml,
  homePageHtml,
  sitemapWithGames,
} from "./game-seo.mjs";
import { adminGameRoutes, handleAdminGames } from "./games-admin.mjs";
import {
  developerGameRoutes,
  handleDeveloperGames,
} from "./developer-games.mjs";
import { handleGameReports, reportRoutes } from "./game-reports.mjs";
import { handleGamePlays, startFlushing, statsRoutes } from "./game-stats.mjs";
import { handleWorld, worldRoutes } from "./world-releases.mts";
import { handleRewards, rewardRoutes } from "./rewards.mjs";
import { handleKingdom, kingdomRoutes } from "./kingdom.mjs";
import {
  handleRewardReleases,
  rewardReleaseRoutes,
} from "./reward-releases.mjs";
import {
  handlePlugins,
  isRewardFilePath,
  pluginRoutes,
  serveRewardFile,
  startPluginRefresh,
} from "./reward-plugin.mjs";
import { funnelRoutes, handleFunnel, startFunnelFlushing } from "./funnel.mjs";
import {
  findChallenge,
  handleChallenges,
  isChallengePath,
  openChallenges,
} from "./challenges.mjs";
import { challengeIdFromQuery } from "../src/data/challenge.mjs";
import { PREFIXES, localeOfPrefix } from "./i18n.mjs";
import { handleReferrals, referralRoutes } from "./referrals.mjs";
import { handleShareCard, isShareCardPath } from "./share-card.mjs";
// A failed background call in the XP API (for example missing Google
// credentials) must never take the website down with it.
process.on("unhandledRejection", (error) => {
  console.error("unhandled rejection", error);
});
import http from "node:http";
import https from "node:https";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
// `npm run preview -- --local-games` plays games published with
// `npm run publish:game -- <id> --local` instead of the production registry.
if (process.argv.includes("--local-games"))
  process.env.GAMES_LOCAL_DIR ||= path.resolve(".games-local");
const root = path.resolve("out"),
  port = Number(process.env.PORT || 3001),
  host = process.env.HOST || "127.0.0.1";
// A 3D model's ETag is a hash of its bytes, worked out the first time it is
// asked for, so it stays the same across deploys that don't change the file.
const etags = new Map();
function etagOf(file) {
  let tag = etags.get(file);
  if (!tag) {
    const hash = createHash("sha1").update(readFileSync(file));
    etags.set(file, (tag = `"${hash.digest("base64url")}"`));
  }
  return tag;
}
/**
 * Sends an exported file after `change(text)` fills in what only the server
 * knows. If that fails or takes over two seconds (the registry is down, say),
 * the file goes out as exported.
 */
async function sendFilled(res, file, type, change, headers = {}) {
  const text = await readFile(file, "utf8");
  let filled = text;
  try {
    filled = await Promise.race([
      change(text),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), 2000).unref(),
      ),
    ]);
  } catch (error) {
    console.error("page fill", error.message);
  }
  res.writeHead(200, {
    "Content-Type": type,
    "Cache-Control": "no-cache",
    ...headers,
  });
  res.end(filled);
}
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".txt": "text/plain",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".ts": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".zip": "application/zip",
};
startFlushing();
startFunnelFlushing();
// Run the kingdom's live plugin version, and pick up new approvals. dingn has
// no rules of its own, so it loads them before taking requests.
await startPluginRefresh();
http
  .createServer((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const developer = developerRedirect(req.headers, req.url);
    if (developer) {
      res.writeHead(301, { Location: developer, "Cache-Control": "no-cache" });
      res.end();
      return;
    }
    if (pathname === "/world-preference/") return worldPreference(res);
    if (pathname.startsWith("/api/billing/")) {
      void handleBilling(req, res);
      return;
    }
    if (adminGameRoutes.includes(pathname)) {
      void handleAdminGames(req, res, pathname);
      return;
    }
    if (developerGameRoutes.includes(pathname)) {
      void handleDeveloperGames(req, res, pathname);
      return;
    }
    if (reportRoutes.includes(pathname)) {
      void handleGameReports(req, res);
      return;
    }
    if (rewardRoutes.includes(pathname)) {
      void handleRewards(req, res, pathname);
      return;
    }
    if (funnelRoutes.includes(pathname)) {
      void handleFunnel(req, res, pathname);
      return;
    }
    if (referralRoutes.includes(pathname)) {
      void handleReferrals(req, res, pathname);
      return;
    }
    if (isChallengePath(pathname)) {
      void handleChallenges(req, res, pathname);
      return;
    }
    if (isShareCardPath(pathname)) {
      void handleShareCard(req, res, pathname);
      return;
    }
    if (kingdomRoutes.includes(pathname)) {
      void handleKingdom(req, res, pathname);
      return;
    }
    if (pluginRoutes.includes(pathname)) {
      void handlePlugins(req, res);
      return;
    }
    if (isRewardFilePath(pathname)) {
      void serveRewardFile(req, res, pathname);
      return;
    }
    // The kingdom's models were once served from /models/kingdom/; they are
    // the live plugin's now (its credits are linked from outside dingn).
    if (pathname.startsWith("/models/kingdom/")) {
      res.writeHead(301, {
        Location: `/rewards/kingdom/live/assets/kingdom/${pathname.slice("/models/kingdom/".length)}`,
      });
      res.end();
      return;
    }
    if (worldRoutes.includes(pathname)) {
      void handleWorld(req, res, pathname);
      return;
    }
    if (rewardReleaseRoutes.includes(pathname)) {
      void handleRewardReleases(req, res, pathname);
      return;
    }
    if (statsRoutes.includes(pathname)) {
      void handleGamePlays(req, res);
      return;
    }
    if (isGamesPath(pathname)) {
      void handleGames(req, res, pathname);
      return;
    }
    if (gameRoutes.includes(pathname)) {
      void handleGameApi(req, res, pathname);
      return;
    }
    if (pathname.startsWith("/api/")) {
      void handleApi(req, res);
      return;
    }
    if (pathname === "/health") {
      res.writeHead(200, {
        "Content-Type": "text/plain",
        "Cache-Control": "no-store",
      });
      res.end("ok\n");
      return;
    }
    if (pathname.startsWith("/__/auth/")) {
      if (!["GET", "POST", "HEAD"].includes(req.method)) {
        res.writeHead(405);
        res.end();
        return;
      }
      const upstream = https.request(
        {
          hostname: "dingn-193716.firebaseapp.com",
          path: req.url,
          method: req.method,
          headers: {
            "content-type":
              req.headers["content-type"] || "application/octet-stream",
            "user-agent": req.headers["user-agent"] || "dingn-auth-proxy",
          },
        },
        (response) => {
          res.writeHead(response.statusCode || 502, {
            ...response.headers,
            "cache-control": "no-store",
          });
          response.on("error", () => res.destroy());
          response.pipe(res);
        },
      );
      upstream.setTimeout(15000, () =>
        upstream.destroy(new Error("Upstream timeout")),
      );
      upstream.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end("Sign-in helper temporarily unavailable");
      });
      req.on("aborted", () => upstream.destroy());
      req.pipe(upstream);
      return;
    }
    const moved = retiredRedirect(req.url) ?? localizedRedirect(req.url);
    if (moved) {
      res.writeHead(301, { Location: moved, "Cache-Control": "no-cache" });
      res.end();
      return;
    }
    let target;
    // Every published game shares the one exported player page.
    const play = new RegExp(
      `^\\/(?:(${PREFIXES})\\/)?play\\/([a-z][a-z0-9]{1,30}(?:\\/[a-z0-9-]+)?)\\/?$`,
    ).exec(pathname);
    if (play && (!play[2].includes("/") || destination(play[2]))) {
      if (!pathname.endsWith("/")) {
        const url = new URL(req.url, "http://localhost");
        res.writeHead(308, { Location: pathname + "/" + url.search });
        res.end();
        return;
      }
      const id = destination(play[2]) ? driveId : play[2];
      void sendFilled(
        res,
        path.join(root, play[1] ?? "", "play", "index.html"),
        types[".html"],
        async (html) => {
          const cid = challengeIdFromQuery(new URL(req.url, "http://x").search);
          const [record, games, challenge] = await Promise.all([
            cachedRecord(id),
            liveCatalog(),
            // A friend's challenge link: its preview shows the score to beat.
            cid ? findChallenge(cid).catch(() => null) : null,
          ]);
          return gamePageHtml(
            html,
            record,
            localeOfPrefix(play[1]),
            games,
            challenge,
            play[2],
          );
        },
      ).catch(() => {
        res.writeHead(500);
        res.end();
      });
      return;
    }
    // The embedded player, which other websites put in a frame: every game
    // shares the one exported page here too.
    const embed = new RegExp(
      `^\\/(?:(${PREFIXES})\\/)?embed\\/[a-z][a-z0-9]{1,30}\\/?$`,
    ).exec(pathname);
    if (embed) {
      if (!pathname.endsWith("/")) {
        const url = new URL(req.url, "http://localhost");
        res.writeHead(308, { Location: pathname + "/" + url.search });
        res.end();
        return;
      }
      const id = pathname.split("/").filter(Boolean).at(-1);
      void sendFilled(
        res,
        path.join(root, embed[1] ?? "", "embed", "index.html"),
        types[".html"],
        async (html) =>
          embedPageHtml(html, await cachedRecord(id), localeOfPrefix(embed[1])),
        {
          // The game's frame tells the server it is this player's by its
          // Referer (fromEmbeddedPlayer in scripts/game-registry.mjs), so
          // the page always sends its address to its own site.
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "X-Robots-Tag": "noindex",
        },
      ).catch(() => {
        res.writeHead(500);
        res.end();
      });
      return;
    }
    // Every player's public page shares the one exported page, which reads
    // the number from the address (src/components/player-page.tsx).
    const player = new RegExp(
      `^\\/(?:(${PREFIXES})\\/)?player\\/[1-9]\\d{9}\\/?$`,
    ).exec(pathname);
    if (player) {
      if (!pathname.endsWith("/")) {
        res.writeHead(308, { Location: pathname + "/" });
        res.end();
        return;
      }
      target = path.join(root, player[1] ?? "", "player", "index.html");
    }
    // The home and category pages, with their games filled in as links.
    const listing = new RegExp(
      `^\\/(?:(${PREFIXES})\\/)?(?:(casual|memory|puzzle|adventure)\\/)?$`,
    ).exec(pathname);
    if (listing) {
      const [, prefix, category] = listing;
      const locale = localeOfPrefix(prefix);
      void sendFilled(
        res,
        path.join(root, prefix ?? "", category ?? "", "index.html"),
        types[".html"],
        async (html) =>
          category
            ? categoryPageHtml(html, await liveCatalog(), category, locale)
            : homePageHtml(
                html,
                await liveCatalog(),
                locale,
                // The latest challenge takes the top spot. Without the
                // list (or when it is slow to read), the page still gets
                // its games and says what dingn is.
                await Promise.race([
                  openChallenges().catch(() => []),
                  new Promise((done) => setTimeout(done, 1000, []).unref()),
                ]),
              ),
      ).catch(() => {
        res.writeHead(500);
        res.end();
      });
      return;
    }
    if (pathname === "/sitemap.xml") {
      void sendFilled(
        res,
        path.join(root, "sitemap.xml"),
        types[".xml"],
        async (xml) => sitemapWithGames(xml, await cachedRecords()),
      ).catch(() => {
        res.writeHead(500);
        res.end();
      });
      return;
    }
    if (!target)
      try {
        target = path.resolve(
          root,
          "." +
            decodeURIComponent(new URL(req.url, "http://localhost").pathname),
        );
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
    if (target !== root && !target.startsWith(root + path.sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (existsSync(target) && statSync(target).isDirectory())
      target = path.join(target, "index.html");
    if (!existsSync(target)) {
      target = path.join(root, "404.html");
      res.statusCode = 404;
    }
    res.setHeader(
      "Content-Type",
      types[path.extname(target)] || "application/octet-stream",
    );
    if (pathname.startsWith("/sdk/") && res.statusCode !== 404) {
      // Games load the SDK from their own sandboxed (opaque) origin and from
      // developers' computers, so it must be readable from any origin.
      res.setHeader("Access-Control-Allow-Origin", "*");
      if (pathname.startsWith("/sdk/engines/")) {
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        res.setHeader("Cache-Control", "public, max-age=3600");
      }
    } else if (
      pathname.startsWith("/_next/static/") &&
      res.statusCode !== 404
    ) {
      // Next names these files after their contents, so a name never changes
      // what it holds and a browser may keep it for good.
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else if (pathname.startsWith("/models/") && res.statusCode !== 404) {
      // The kingdom's models are many megabytes. A browser still asks about
      // each one on every visit, but gets a short "unchanged" answer instead
      // of the file when it already holds the same bytes.
      const tag = etagOf(target);
      res.setHeader("ETag", tag);
      res.setHeader("Cache-Control", "no-cache");
      if (req.headers["if-none-match"] === tag) {
        res.statusCode = 304;
        res.end();
        return;
      }
    } else res.setHeader("Cache-Control", "no-cache");
    createReadStream(target)
      .on("error", () => {
        res.statusCode = 404;
        res.end("Not found");
      })
      .pipe(res);
  })
  .listen(port, host, () =>
    console.log(`dingn server: http://${host}:${port}`),
  );
