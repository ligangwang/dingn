// The game registry: which games exist and which published version of each
// is live. Games are built and published on their own (scripts/publish-game.mjs)
// to a storage bucket at an immutable path per version, and this registry is
// the only thing that changes when a game is released or rolled back. The
// website reads it at request time, so publishing a game never needs a site
// deploy.
//
// Storage:
// - Production: Firestore `games/{id}`, written only by the publisher through
//   the Admin SDK (firestore.rules deny every browser read and write).
// - Local: set GAMES_LOCAL_DIR and the registry is `<dir>/registry.json`, with
//   game files under `<dir>/games/<id>/<version>/`.
import { createGzip } from "node:zlib";
import { currentId, driveId, legacyDriveId } from "../src/data/drive.mjs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createReadStream, existsSync, statSync } from "node:fs";
import https from "node:https";
import path from "node:path";
import { stripLocale } from "./i18n.mjs";

export const ID = /^[a-z][a-z0-9]{1,30}$/;
export const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const MAX_TITLE = 80,
  MAX_DESCRIPTION = 300;

/**
 * The catalog's categories, in menu order: each has a page on the website
 * (/casual/, /memory/, /puzzle/, /adventure/) listing its games. A game names its own in
 * game.json; a game that names none is casual.
 */
export const CATEGORIES = ["casual", "memory", "puzzle", "adventure"];
// dingn's own games published before game.json had a category.
const KNOWN_CATEGORY = { memory: "memory", rubikscube: "puzzle" };
/** A cover picture in the game's files, shown on its catalog card. */
export const COVER = /^[\w.-]+(\/[\w.-]+)*\.(png|jpe?g|webp|avif|gif|svg)$/i;
/**
 * A short silent clip of the game being played, in the game's files. The
 * catalog plays it over the cover: in a banner, and on a card under the
 * pointer.
 */
export const CLIP = /^[\w.-]+(\/[\w.-]+)*\.(mp4|webm)$/i;

// Badges a game can award (scripts/rewards.mjs). dingn draws them, so a game
// picks a tier and either a level number or one of these icons.
export const BADGE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const TIERS = ["bronze", "silver", "gold", "diamond"];
export const BADGE_ICONS = [
  "boss",
  "stars",
  "star",
  "squad",
  "trophy",
  "crown",
  "bolt",
  "heart",
  "target",
  "clock",
];
export const MAX_BADGES = 50;
// What badges pay, and the caps on coins a game can pay, are the reward
// system's (the live kingdom plugin's coins module, scripts/
// reward-plugin.mjs), the same in every game.
import { rules } from "./reward-plugin.mjs";
const MAX_BADGE_TITLE = 60;

function rewardTitle(raw, at, problems) {
  for (const lang of ["en", "zh"]) {
    if (!text(raw?.[lang], MAX_BADGE_TITLE))
      problems.push(
        `${at}.title.${lang} is required (up to ${MAX_BADGE_TITLE} characters)`,
      );
  }
  return Object.fromEntries(
    Object.entries(raw ?? {})
      .filter(
        ([lang, value]) => LANG.test(lang) && text(value, MAX_BADGE_TITLE),
      )
      .map(([lang, value]) => [lang, value.trim()]),
  );
}

/** Checks a game.json `badges` list. Adds what is wrong to `problems`. */
export function validateBadges(raw, problems) {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_BADGES) {
    problems.push(`badges must be a list of up to ${MAX_BADGES}`);
    return [];
  }
  const seen = new Set();
  let total = 0;
  const badges = raw.map((b, i) => {
    const at = `badges[${i}]`;
    const badge = b && typeof b === "object" ? b : {};
    if (typeof badge.id !== "string" || !BADGE_ID.test(badge.id))
      problems.push(
        `${at}.id must be 1-40 lowercase letters, digits or dashes`,
      );
    else if (seen.has(badge.id))
      problems.push(`${at}.id "${badge.id}" is used twice`);
    seen.add(badge.id);
    if (!TIERS.includes(badge.tier))
      problems.push(`${at}.tier must be one of ${TIERS.join(", ")}`);
    const hasLevel = badge.level != null,
      hasIcon = badge.icon != null;
    if (hasLevel === hasIcon)
      problems.push(`${at} needs either a level or an icon`);
    if (
      hasLevel &&
      !(
        Number.isInteger(badge.level) &&
        badge.level >= 1 &&
        badge.level <= 9999
      )
    )
      problems.push(`${at}.level must be a whole number from 1 to 9999`);
    if (hasIcon && !BADGE_ICONS.includes(badge.icon))
      problems.push(`${at}.icon must be one of ${BADGE_ICONS.join(", ")}`);
    const coins = rules().coins.TIER_COINS[badge.tier] ?? 0;
    total += coins;
    return {
      id: badge.id,
      tier: badge.tier,
      ...(hasLevel ? { level: badge.level } : { icon: badge.icon }),
      coins,
      title: rewardTitle(badge.title, at, problems),
    };
  });
  const { MAX_GAME_COINS, TIER_COINS } = rules().coins;
  if (total > MAX_GAME_COINS)
    problems.push(
      `badges pay ${total} coins in all (${Object.entries(TIER_COINS)
        .map(([tier, n]) => `${tier} ${n}`)
        .join(", ")}); a game can pay at most ${MAX_GAME_COINS}`,
    );
  return badges;
}

// Upgrades a game sells for dingn coins (scripts/rewards.mjs). Each one is
// bought once and kept, like a stronger weapon; `requires` names an upgrade
// that must be bought first, for tiers such as power-1, power-2.
export const MAX_SHOP_ITEMS = 30;
export const MAX_PRICE = 1000;

/** Checks a game.json `shop` list. Adds what is wrong to `problems`. */
export function validateShop(raw, problems) {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_SHOP_ITEMS) {
    problems.push(`shop must be a list of up to ${MAX_SHOP_ITEMS}`);
    return [];
  }
  const seen = new Set();
  return raw.map((it, i) => {
    const at = `shop[${i}]`;
    const item = it && typeof it === "object" ? it : {};
    if (typeof item.id !== "string" || !BADGE_ID.test(item.id))
      problems.push(
        `${at}.id must be 1-40 lowercase letters, digits or dashes`,
      );
    else if (seen.has(item.id))
      problems.push(`${at}.id "${item.id}" is used twice`);
    if (!(
      Number.isInteger(item.price) &&
      item.price >= 1 &&
      item.price <= MAX_PRICE
    ))
      problems.push(
        `${at}.price must be a whole number from 1 to ${MAX_PRICE}`,
      );
    if (item.requires != null && !seen.has(item.requires))
      problems.push(`${at}.requires must name an item listed before it`);
    seen.add(item.id);
    return {
      id: item.id,
      price: item.price,
      ...(item.requires != null ? { requires: item.requires } : {}),
      title: rewardTitle(item.title, at, problems),
    };
  });
}

const PROJECT = process.env.FIREBASE_PROJECT_ID || "dingn-193716";
export const bucket = () => process.env.GAMES_BUCKET || "dingn-193716-games";
export const localDir = () =>
  process.env.GAMES_LOCAL_DIR ? path.resolve(process.env.GAMES_LOCAL_DIR) : "";

/** Orders "1.10.0" after "1.9.3". */
export function compareVersions(a, b) {
  const x = a.split(".").map(Number),
    y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

const text = (value, max) =>
  typeof value === "string" && value.trim() && value.length <= max;

/**
 * Checks a game's `game.json`. Returns the cleaned manifest or throws with a
 * message that says what to fix.
 */
/** A language code: "en", "es", "pt-BR", … ("zh" is Chinese's text field). */
const LANG = /^[a-z]{2,3}(-[A-Z]{2})?$/;

export function validateManifest(raw) {
  const problems = [];
  const m = raw && typeof raw === "object" ? raw : {};
  if (!ID.test(m.id ?? ""))
    problems.push(
      "id must be 2-31 lowercase letters or digits, starting with a letter",
    );
  if (m.id === legacyDriveId) problems.push("Use dingndrive for new releases");
  if (!VERSION.test(m.version ?? ""))
    problems.push('version must look like "1.2.3"');
  for (const lang of ["en", "zh"]) {
    if (!text(m.title?.[lang], MAX_TITLE))
      problems.push(
        `title.${lang} is required (up to ${MAX_TITLE} characters)`,
      );
    if (
      m.description?.[lang] != null &&
      !text(m.description[lang], MAX_DESCRIPTION)
    )
      problems.push(
        `description.${lang} must be up to ${MAX_DESCRIPTION} characters`,
      );
  }
  // The languages the game speaks, as dingn's codes ("en", "zh-CN", "es",
  // …); dingn gives it the player's language when it is one of them. Games
  // that don't say get English or Chinese, as before.
  const languages = m.languages;
  if (
    languages != null &&
    (!Array.isArray(languages) ||
      languages.length > 40 ||
      !languages.every((l) => typeof l === "string" && LANG.test(l)) ||
      new Set(languages).size !== languages.length ||
      !languages.includes("en"))
  )
    problems.push(
      'languages must list language codes such as "en", "zh-CN" or "es", once each, including "en"',
    );
  // A title or description in any other language it speaks.
  const extra = {};
  for (const field of ["title", "description"]) {
    extra[field] = {};
    for (const [key, value] of Object.entries(m[field] ?? {})) {
      if (key === "en" || key === "zh") continue;
      const max = field === "title" ? MAX_TITLE : MAX_DESCRIPTION;
      if (!LANG.test(key) || !text(value, max))
        problems.push(
          `${field}.${key} must be a language code with up to ${max} characters of text`,
        );
      else extra[field][key] = value.trim();
    }
  }
  const entry = m.entry ?? "index.html";
  if (
    typeof entry !== "string" ||
    !/^[\w.-]+(\/[\w.-]+)*\.html$/.test(entry) ||
    entry.includes("..")
  )
    problems.push("entry must be a relative .html path");
  if (m.category != null && !CATEGORIES.includes(m.category))
    problems.push(`category must be one of ${CATEGORIES.join(", ")}`);
  if (
    m.cover != null &&
    (typeof m.cover !== "string" ||
      !COVER.test(m.cover) ||
      m.cover.includes(".."))
  )
    problems.push(
      "cover must be a relative path to a .png, .jpg, .webp, .avif, .gif or .svg picture",
    );
  if (
    m.clip != null &&
    (typeof m.clip !== "string" || !CLIP.test(m.clip) || m.clip.includes(".."))
  )
    problems.push("clip must be a relative path to a .mp4 or .webm video");
  const badges = validateBadges(m.badges, problems);
  const shop = validateShop(m.shop, problems);
  if (problems.length)
    throw new Error(`game.json is invalid:\n- ${problems.join("\n- ")}`);
  return {
    id: m.id,
    version: m.version,
    title: { en: m.title.en.trim(), zh: m.title.zh.trim(), ...extra.title },
    description: {
      en: m.description?.en?.trim() ?? "",
      zh: m.description?.zh?.trim() ?? "",
      ...extra.description,
    },
    ...(languages != null ? { languages } : {}),
    entry,
    ...(m.category != null ? { category: m.category } : {}),
    ...(m.cover != null ? { cover: m.cover } : {}),
    ...(m.clip != null ? { clip: m.clip } : {}),
    badges,
    shop,
  };
}

/** The category a game is listed under. */
export function categoryOf(record, version) {
  const named = version?.category;
  if (CATEGORIES.includes(named)) return named;
  return KNOWN_CATEGORY[record?.id] ?? "casual";
}

/**
 * When a game joined the catalog: the earliest version dingn published or
 * approved, so the catalog can mark new games. Null when there is none.
 */
export function addedAt(record) {
  const times = Object.values(record?.versions ?? {})
    .filter((v) => !isPreview(record, v))
    .map((v) => v.reviewedAt ?? v.publishedAt)
    .filter((t) => typeof t === "string")
    .sort();
  return times[0] ?? null;
}

/**
 * The version to serve for a request: the live version by default, the beta
 * version for `?v=beta`, or any published version by number (for testing and
 * for links that pin a version). Returns null when there is nothing to serve.
 */
export function resolveVersion(record, requested) {
  if (!record) return null;
  const published = record.versions ?? {};
  let version = record.live;
  if (requested === "beta") version = record.beta || record.live;
  else if (requested && VERSION.test(requested)) version = requested;
  if (!version || !published[version]) return null;
  const live = { version, ...published[version] };
  if (currentId(record.id) === driveId && live.title?.en !== "Dingn Drive") {
    live.title = Object.fromEntries(
      Object.keys(live.title ?? { en: "", zh: "" }).map((lang) => [
        lang,
        "Dingn Drive",
      ]),
    );
    live.description = {
      ...live.description,
      en: "Drive across the Golden Gate Bridge and explore San Francisco in a free 3D driving simulator. Enjoy scenic drives, sunset views and time trials. No download required.",
    };
  }
  return live;
}

/** True for an outside developer's version that was never made live. */
export const isPreview = (record, version) =>
  !!record?.owner && !version?.reviewedAt;

/** What the website receives about one game: never the full history. */
export function publicGame(record, requested) {
  // A game an admin took down plays nowhere.
  if (record?.status === "removed") return null;
  const resolved = resolveVersion(record, requested);
  if (!resolved) return null;
  return {
    id: record.id,
    version: resolved.version,
    title: resolved.title,
    description: resolved.description,
    entry: resolved.entry,
    // The languages it speaks; English and Chinese for games that don't say.
    languages: resolved.languages ?? ["en", "zh-CN"],
    url: `/g/${record.id}/${resolved.version}/${resolved.entry}`,
    // Where the catalog lists it, and its card's picture.
    category: categoryOf(record, resolved),
    cover: resolved.cover
      ? `/g/${record.id}/${resolved.version}/${resolved.cover}`
      : null,
    // A short clip of it being played, shown over the cover, if it has one.
    clip: resolved.clip
      ? `/g/${record.id}/${resolved.version}/${resolved.clip}`
      : null,
    addedAt: addedAt(record),
    // When an admin pinned it to its category page's banner, or null.
    featuredAt: record.featuredAt ?? null,
    // When an admin made it the game the home page features, or null.
    homeAt: record.homeAt ?? null,
    // The badges this version can award, for the player page.
    badges: resolved.badges ?? [],
    // The upgrades this version sells for coins.
    shop: resolved.shop ?? [],
    // A version an outside developer uploaded that dingn has not made live
    // yet. The player page says so.
    preview: isPreview(record, resolved),
  };
}

// ---- Registry storage ----

let adminPromise;
/** The Admin SDK's Firestore, shared by the platform's server modules. */
export async function firestore() {
  adminPromise ??= (async () => {
    const { initializeApp, getApps } = await import("firebase-admin/app");
    const { getFirestore } = await import("firebase-admin/firestore");
    const app =
      getApps().find((a) => a.name === "dingn-games") ||
      initializeApp({ projectId: PROJECT }, "dingn-games");
    return getFirestore(app);
  })();
  return adminPromise;
}

async function readLocal() {
  try {
    return JSON.parse(
      await readFile(path.join(localDir(), "registry.json"), "utf8"),
    );
  } catch (e) {
    if (e.code === "ENOENT") return {};
    throw e;
  }
}

// Immutable releases stay in their original bucket folders. The first
// registry write moves the whole record, including owner and review history,
// in the same transaction as the edit.
export function currentRecord(record) {
  if (record?.id !== legacyDriveId) return record;
  return {
    ...record,
    id: driveId,
    versions: Object.fromEntries(
      Object.entries(record.versions ?? {}).map(([version, data]) => [
        version,
        { ...data, fileId: legacyDriveId },
      ]),
    ),
  };
}

export async function getRecord(id) {
  if (!ID.test(id)) return null;
  id = currentId(id);
  const local = localDir() ? await readLocal() : null;
  const lookup = async (key) =>
    local
      ? local[key]
      : (await (await firestore()).collection("games").doc(key).get()).data();
  return currentRecord(
    (await lookup(id)) ??
      (id === driveId ? await lookup(legacyDriveId) : null) ??
      null,
  );
}

export async function listRecords() {
  const records = localDir()
    ? Object.values(await readLocal())
    : (await (await firestore()).collection("games").get()).docs.map((d) =>
        d.data(),
      );
  return records.map(currentRecord);
}

/**
 * Applies `change(record)` to one game's record. In Firestore this runs in a
 * transaction, so two publishes at once cannot lose each other's versions.
 */
export async function updateRecord(id, change) {
  id = currentId(id);
  if (!ID.test(id)) throw new Error(`Invalid game id "${id}"`);
  if (localDir()) {
    const all = await readLocal();
    const old = id === driveId && all[legacyDriveId];
    if (old && all[id]) throw Error("Conflicting Dingn Drive records");
    all[id] = change(currentRecord(all[id] ?? (old || null)));
    if (old) delete all[legacyDriveId];
    await mkdir(localDir(), { recursive: true });
    await writeFile(
      path.join(localDir(), "registry.json"),
      JSON.stringify(all, null, 2) + "\n",
    );
    return all[id];
  }
  const db = await firestore();
  const ref = db.collection("games").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const old =
      id === driveId
        ? await tx.get(db.collection("games").doc(legacyDriveId))
        : null;
    if (old?.exists && snap.exists)
      throw Error("Conflicting Dingn Drive records");
    const next = change(
      currentRecord(snap.exists ? snap.data() : (old?.data() ?? null)),
    );
    if (old?.exists) tx.delete(old.ref);
    tx.set(ref, next);
    return next;
  });
}

/** Adds a published version to a record, optionally making it live or beta. */
export function addVersion(
  record,
  manifest,
  { channel = "live", listed, now = new Date().toISOString() } = {},
) {
  const versions = { ...(record?.versions ?? {}) };
  // A version deleted as an old one (scripts/prune-game-versions.mjs) was
  // published once, and its number stays taken.
  if (versions[manifest.version] || record?.pruned?.includes(manifest.version))
    throw new Error(
      `${manifest.id} ${manifest.version} is already published. Published versions never change, so bump "version" in game.json.`,
    );
  versions[manifest.version] = {
    title: manifest.title,
    description: manifest.description,
    entry: manifest.entry,
    ...(manifest.category ? { category: manifest.category } : {}),
    ...(manifest.cover ? { cover: manifest.cover } : {}),
    ...(manifest.clip ? { clip: manifest.clip } : {}),
    ...(manifest.badges?.length ? { badges: manifest.badges } : {}),
    ...(manifest.shop?.length ? { shop: manifest.shop } : {}),
    // The languages it speaks, so it is only ever given one of them.
    ...(manifest.languages ? { languages: manifest.languages } : {}),
    publishedAt: now,
  };
  return {
    // Keeps fields such as an outside developer's ownership.
    ...record,
    id: manifest.id,
    // "listed" games appear in the catalog; "unlisted" ones play only by URL.
    status:
      listed == null
        ? (record?.status ?? "unlisted")
        : listed
          ? "listed"
          : "unlisted",
    live: channel === "live" ? manifest.version : (record?.live ?? null),
    beta: channel === "beta" ? manifest.version : (record?.beta ?? null),
    versions,
    updatedAt: now,
  };
}

/** Points a channel at an already-published version (a release or a rollback). */
export function pointChannel(
  record,
  version,
  channel = "live",
  now = new Date().toISOString(),
) {
  if (!record) throw new Error("That game has never been published.");
  if (!record.versions?.[version])
    throw new Error(
      `Version ${version} was never published. Published: ${
        Object.keys(record.versions ?? {})
          .sort(compareVersions)
          .join(", ") || "none"
      }`,
    );
  // Making a version live is how dingn approves a developer's upload.
  const versions =
    channel === "live" && !record.versions[version].reviewedAt
      ? {
          ...record.versions,
          [version]: { ...record.versions[version], reviewedAt: now },
        }
      : record.versions;
  return { ...record, versions, [channel]: version, updatedAt: now };
}

// ---- HTTP: the registry API and the game files ----

// Registry reads are cached briefly per server instance, so a release reaches
// every visitor within this many milliseconds.
const CACHE_MS = 30_000;
const cache = new Map();
async function cached(key, load) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await load();
  cache.set(key, { value, until: Date.now() + CACHE_MS });
  return value;
}
export const clearRegistryCache = () => cache.clear();
/** Every game's record, from the short cache. */
export const cachedRecords = () => cached("list", listRecords);
/** One game's record, from the short cache. */
export const cachedRecord = (id) => cached(`game:${id}`, () => getRecord(id));

function sendJson(res, status, body, maxAge = 0) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store",
  });
  res.end(JSON.stringify(body));
}

/** True for the paths handleGames serves. */
export const isGamesPath = (pathname) =>
  pathname === "/api/games" ||
  pathname.startsWith("/api/games/") ||
  pathname.startsWith("/g/");

/**
 * Plays per game in the last 7 and 30 days, for the catalog's Popular order
 * and Hot tags. Empty when the counts can't be read: the catalog still lists
 * every game.
 */
async function recentPlays() {
  try {
    const { allPlays } = await import("./game-stats.mjs");
    return await cached("plays", allPlays);
  } catch (error) {
    console.error("games api plays", error.message);
    return {};
  }
}

/** The catalog: listed games at their live versions, with recent plays. */
export function catalog(records, plays = {}) {
  return records
    .filter((r) => r.status === "listed")
    .map((r) => {
      const game = publicGame(r);
      // A developer's game appears once dingn approved a version.
      if (!game || game.preview) return null;
      const counts = plays[r.id];
      return {
        ...game,
        plays: { week: counts?.week ?? 0, month: counts?.month ?? 0 },
      };
    })
    .filter(Boolean);
}

/** The catalog as /api/games serves it, from the short caches. */
export async function liveCatalog() {
  const [records, plays] = await Promise.all([
    cached("list", listRecords),
    recentPlays(),
  ]);
  return catalog(records, plays);
}

/**
 * GET /api/games            → listed games, live versions
 * GET /api/games/<id>?v=…   → one game at the requested version
 * GET /g/<id>/<version>/…   → a published game file
 */
export async function handleGames(req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }
  try {
    if (pathname.startsWith("/g/"))
      return await serveGameFile(req, res, pathname);
    const url = new URL(req.url, "http://localhost");
    if (pathname === "/api/games" || pathname === "/api/games/") {
      return sendJson(res, 200, { games: await liveCatalog() }, 30);
    }
    const id = pathname.slice("/api/games/".length).replace(/\/$/, "");
    const requested = url.searchParams.get("v") ?? "";
    const game = publicGame(await cachedRecord(id), requested);
    if (!game) return sendJson(res, 404, { error: "not_found" });
    // A pinned version never changes; the live pointer can move at any time.
    return sendJson(
      res,
      200,
      game,
      requested && requested !== "beta" ? 3600 : 30,
    );
  } catch (error) {
    console.error("games api", error);
    if (!res.headersSent) sendJson(res, 503, { error: "unavailable" });
    else res.end();
  }
}

export const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".bin": "application/octet-stream",
  ".csv": "text/csv; charset=utf-8",
  ".xml": "application/xml",
  ".atlas": "text/plain; charset=utf-8",
  ".fnt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

/**
 * Splits /g/<id>/<version>/<file> and rejects anything that could leave the
 * game's own folder. Returns null for an invalid path.
 */
export function parseGamePath(pathname) {
  const match = /^\/g\/([^/]+)\/([^/]+)\/(.+)$/.exec(pathname);
  if (!match) return null;
  const [, id, version, rest] = match;
  let file;
  try {
    file = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (!ID.test(id) || !VERSION.test(version)) return null;
  const parts = file.split("/");
  if (
    parts.some(
      (p) =>
        !p || p === "." || p === ".." || p.startsWith(".") || /[\\\0]/.test(p),
    )
  )
    return null;
  return { id, version, file };
}

// Game pages always run sandboxed: even opened directly in a tab, a game gets
// an opaque origin, so it can never use the visitor's dingn session cookie or
// storage. It talks to the website only through the game SDK's messages.
const GAME_SANDBOX =
  "sandbox allow-scripts allow-pointer-lock allow-popups allow-popups-to-escape-sandbox allow-forms";
export const GAME_CSP = `${GAME_SANDBOX}; frame-ancestors 'self'`;
/**
 * For a game playing in dingn's embedded player (/embed/<id>/), which other
 * websites put in their pages: any site may be above it. Only that player
 * gets this, so a game is never framed without dingn's player around it.
 */
export const EMBEDDED_GAME_CSP = `${GAME_SANDBOX}; frame-ancestors *`;

/**
 * Whether a game file is being loaded by dingn's embedded player of that
 * game: the request's Referer is this site's own /embed/<id>/ page (in any
 * language). A browser sets the header itself, so another site's page can't
 * claim to be the player.
 */
export function fromEmbeddedPlayer(headers, id) {
  const host = String(headers["x-forwarded-host"] || headers.host || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  try {
    const from = new URL(headers.referer);
    return (
      !!host &&
      from.host.toLowerCase() === host &&
      stripLocale(from.pathname) === `/embed/${id}/`
    );
  } catch {
    return false;
  }
}

/** File types a browser can open as a page that runs scripts. */
const isPage = (file) =>
  [".html", ".htm", ".xhtml", ".svg", ".xml"].includes(
    path.extname(file).toLowerCase(),
  );

function fileHeaders(file, embedded = false) {
  const headers = {
    "Content-Type":
      types[path.extname(file).toLowerCase()] || "application/octet-stream",
    // Published versions are immutable.
    "Cache-Control": "public, max-age=31536000, immutable",
    // The sandboxed game has an opaque ("null") origin, so module scripts and
    // fetches from it are cross-origin requests.
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "cross-origin",
    // A part of a file can be asked for (parseRange), which a phone's
    // video player needs.
    "Accept-Ranges": "bytes",
    // Every game file is sandboxed, whatever its type, so no file a game
    // ships can ever run with dingn's origin.
    "Content-Security-Policy": embedded ? EMBEDDED_GAME_CSP : GAME_CSP,
  };
  if (isPage(file)) {
    // Pages are checked on every request, because the same URL either plays
    // in the player's frame or redirects to the player (serveGameFile).
    headers["Cache-Control"] = "no-cache";
    // (and by whom: the embedded player's frame may sit in any site).
    headers["Vary"] = "Sec-Fetch-Dest, Referer";
    // A game's own page is never a search result: its player page is.
    headers["X-Robots-Tag"] = "noindex";
  }
  return headers;
}

/** Whether a Range header asks for one run of bytes, the only kind served. */
const wantsRange = (header) =>
  typeof header === "string" && /^bytes=(\d+-\d*|-\d+)$/.test(header.trim());

/**
 * The bytes a Range header asks for in a file of `size` bytes: `{start, end}`
 * (both counted in), null to send the whole file (no header, or one this
 * server doesn't serve), or "unsatisfiable" when it starts past the end.
 */
export function parseRange(header, size) {
  if (!wantsRange(header)) return null;
  const [from, to] = header.trim().slice(6).split("-");
  if (from === "") {
    // The last `to` bytes.
    const count = Number(to);
    if (!count) return "unsatisfiable";
    return { start: Math.max(0, size - count), end: size - 1 };
  }
  const start = Number(from);
  if (start >= size) return "unsatisfiable";
  const end = to === "" ? size - 1 : Math.min(Number(to), size - 1);
  if (end < start) return null;
  return { start, end };
}

// Only change transfer encoding. Published bytes, hashes and byte ranges
// (including pinned versions) keep their original representation.
function sendGameFile(req, res, id, file, status, headers, source) {
  const compressible = id === driveId && /\.(js|mjs|glb)$/.test(file);
  const gzip =
    compressible &&
    status === 200 &&
    !req.headers.range &&
    Number(headers["Content-Length"]) >= 4096 &&
    String(req.headers["accept-encoding"] ?? "")
      .split(",")
      .some((part) => {
        const match = /^gzip(?:\s*;\s*q=(1(?:\.0{0,3})?|0?\.\d{1,3}))?$/i.exec(
          part.trim(),
        );
        return match && Number(match[1] ?? 1) > 0;
      });
  if (compressible) headers.Vary = "Accept-Encoding";
  if (gzip) {
    headers["Content-Encoding"] = "gzip";
    delete headers["Content-Length"];
  }
  res.writeHead(status, headers);
  if (req.method === "HEAD") {
    source?.resume();
    return res.end();
  }
  const body = gzip ? source.pipe(createGzip()) : source;
  source.on("error", () => res.destroy());
  if (gzip) body.on("error", () => res.destroy());
  res.on("close", () => {
    source.destroy();
    if (gzip) body.destroy();
  });
  body.pipe(res);
}

async function serveGameFile(req, res, pathname) {
  const parsed = parseGamePath(pathname);
  if (!parsed) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
    return;
  }
  const { id, version, file } = parsed;
  const embedded = fromEmbeddedPlayer(req.headers, id);
  const record = await cachedRecord(id);
  const fileId = record?.versions?.[version]?.fileId ?? id;
  if (record?.status === "removed") {
    res.writeHead(404, {
      "Content-Type": "text/plain",
      "Cache-Control": "no-store",
    });
    res.end("Not found");
    return;
  }
  // A game page opened on its own in a tab goes to the player page instead,
  // so a game is always shown inside dingn's player, with its notices.
  if (isPage(file) && req.headers["sec-fetch-dest"] === "document") {
    res.writeHead(302, {
      Location: `/play/${id}/?v=${version}`,
      "Cache-Control": "no-store",
    });
    res.end();
    return;
  }
  if (localDir()) {
    const root = path.join(localDir(), "games", fileId, version);
    const target = path.resolve(root, file);
    if (
      !target.startsWith(root + path.sep) ||
      !existsSync(target) ||
      !statSync(target).isFile()
    ) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    const size = statSync(target).size;
    const range = parseRange(req.headers.range, size);
    if (range === "unsatisfiable") {
      res.writeHead(416, {
        "Content-Range": `bytes */${size}`,
        "Cache-Control": "no-store",
      });
      return res.end();
    }
    const headers = fileHeaders(file, embedded);
    if (range) {
      headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;
      headers["Content-Length"] = String(range.end - range.start + 1);
    } else headers["Content-Length"] = String(size);
    sendGameFile(
      req,
      res,
      id,
      file,
      range ? 206 : 200,
      headers,
      req.method === "HEAD" ? null : createReadStream(target, range ?? {}),
    );
    return;
  }
  // The bucket is publicly readable (published games are public anyway), so
  // the server only relays the files under its own domain.
  const objectPath = ["games", fileId, version, ...file.split("/")]
    .map(encodeURIComponent)
    .join("/");
  await new Promise((resolve) => {
    const upstream = https.request(
      {
        hostname: "storage.googleapis.com",
        path: `/${bucket()}/${objectPath}`,
        method: req.method,
        // One part of a file, when that is what was asked for. The bucket
        // answers 206 with the part, or 416 if the file is shorter.
        headers: wantsRange(req.headers.range)
          ? { Range: req.headers.range }
          : {},
      },
      (response) => {
        const status = response.statusCode || 502;
        if (status === 416) {
          response.resume();
          res.writeHead(416, {
            ...(response.headers["content-range"]
              ? { "Content-Range": response.headers["content-range"] }
              : {}),
            "Cache-Control": "no-store",
          });
          res.end();
          return resolve();
        }
        if (status !== 200 && status !== 206) {
          response.resume();
          res.writeHead(status === 403 || status === 404 ? 404 : 502, {
            "Content-Type": "text/plain",
            "Cache-Control": "no-store",
          });
          res.end(
            status === 403 || status === 404
              ? "Not found"
              : "Game temporarily unavailable",
          );
          return resolve();
        }
        const headers = fileHeaders(file, embedded);
        if (response.headers["content-length"])
          headers["Content-Length"] = response.headers["content-length"];
        if (status === 206 && response.headers["content-range"])
          headers["Content-Range"] = response.headers["content-range"];
        res.once("finish", resolve);
        res.once("close", resolve);
        sendGameFile(req, res, id, file, status, headers, response);
      },
    );
    upstream.setTimeout(15000, () =>
      upstream.destroy(new Error("Upstream timeout")),
    );
    upstream.on("error", () => {
      if (!res.headersSent)
        res.writeHead(502, { "Content-Type": "text/plain" });
      res.end("Game temporarily unavailable");
      resolve();
    });
    req.on("aborted", () => upstream.destroy());
    upstream.end();
  });
}
