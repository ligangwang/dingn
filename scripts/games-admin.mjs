// Admin API for the game platform: see every game's published versions and
// move the live and beta pointers, or show and hide a game in the catalog.
// Building and uploading a new version stays in CI (scripts/publish-game.mjs),
// so every version comes from the repository and passed its tests.
//
// Website management actions require an administrator's same-origin POST.
// Review keys can only list games and approve or reject a version. The
// recording check has its own origin and requires a signed-in administrator.
import {
  ApiError,
  readBody,
  refresh,
  throttle,
  validateOrigin,
} from "./api.mjs";
import {
  ID,
  VERSION,
  categoryOf,
  clearRegistryCache,
  compareVersions,
  firestore,
  isPreview,
  listRecords,
  pointChannel,
  updateRecord,
} from "./game-registry.mjs";
import { closeReport, openReports } from "./game-reports.mjs";
import { allPlays } from "./game-stats.mjs";
import {
  cleanRetiredGameFiles,
  retainGameReleases,
} from "./prune-game-versions.mjs";
import { readSettings, updateSettings } from "./site-settings.mjs";
import {
  adminKeyClaims,
  createAdminKey,
  hasAdminKey,
  listAdminKeys,
  revokeAdminKey,
} from "./upload-keys.mjs";
import { queueMail } from "./mail.mjs";
import { testers } from "./test-accounts.mjs";
import { hasRole, rolesOf, withRole } from "./roles.mjs";

const PROJECT = process.env.FIREBASE_PROJECT_ID || "dingn-193716";
const recordingPath = "/api/admin/world/recording";
const worldOrigin = "https://world.dingn.com";
export const adminGameRoutes = [
  recordingPath,
  "/api/admin/games",
  "/api/admin/games/update",
  "/api/admin/developers",
  "/api/admin/developers/update",
  "/api/admin/admins",
  "/api/admin/admins/update",
  "/api/admin/players",
  "/api/admin/reports",
  "/api/admin/reports/update",
  "/api/admin/settings",
  "/api/admin/settings/update",
  "/api/admin/keys",
  "/api/admin/testers",
  "/api/admin/testers/update",
];
const MAX_REASON = 500;

/** All a review key may do: list the games, and approve or reject a version. */
const KEY_ACTIONS = new Set(["set-live", "reject"]);
const keyAllows = (pathname, body) =>
  pathname === "/api/admin/games" ||
  (pathname === "/api/admin/games/update" && KEY_ACTIONS.has(body.action));

let authPromise;
/** The Firebase Admin SDK's auth, shared with the developer uploads API. */
export async function firebaseAuth() {
  authPromise ??= (async () => {
    const { initializeApp, getApps } = await import("firebase-admin/app");
    const { getAuth } = await import("firebase-admin/auth");
    const app =
      getApps().find((a) => a.name === "dingn-games-admin") ||
      initializeApp({ projectId: PROJECT }, "dingn-games-admin");
    return getAuth(app);
  })();
  return authPromise;
}

/** The signed-in account, verified by the Admin SDK, if it is an admin. */
async function requireAdmin(req, res, verify, exchange) {
  const token = await exchange(req, res);
  let decoded;
  try {
    decoded = await verify(token);
  } catch {
    throw new ApiError(401, "invalid-credential");
  }
  if (!hasRole(decoded, "administrator"))
    throw new ApiError(403, "admin-required");
  return decoded;
}

// The session cookie stays on dingn.com. World receives just the authorized
// setting for this view. Nothing is written to a room or to the account.
async function recordingLight(req, res, verify, exchange) {
  res.setHeader("Vary", "Origin");
  if (req.headers.origin !== worldOrigin)
    throw new ApiError(403, "invalid-origin");
  res.setHeader("Access-Control-Allow-Origin", worldOrigin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  if (req.method === "OPTIONS") {
    if (req.headers["access-control-request-method"] !== "POST")
      throw new ApiError(405, "method-not-allowed");
    res.writeHead(204, {
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type, X-Dingn-Request",
      "Cache-Control": "no-store",
    });
    return res.end();
  }
  if (req.method !== "POST") throw new ApiError(405, "method-not-allowed");
  if (
    req.headers.authorization ||
    req.headers["x-dingn-request"] !== "1" ||
    req.headers["content-type"]?.split(";")[0].trim() !== "application/json"
  )
    throw new ApiError(403, "invalid-request");
  throttle(req);
  const { city, light } = (await readBody(req)) ?? {};
  if (
    !["nyc", "sf"].includes(city) ||
    !["auto", "day", "night"].includes(light)
  )
    throw new ApiError(400, "invalid-request");
  await requireAdmin(req, res, verify, exchange);
  return send(res, 200, { city, light });
}

/** What the admin page shows for one game: newest version first. */
export function adminGame(record, plays = null) {
  return {
    id: record.id,
    status: record.status ?? "unlisted",
    // Its category page, and when an admin pinned it to that page's banner.
    category: categoryOf(record, record.versions?.[record.live]),
    featuredAt: record.featuredAt ?? null,
    // When an admin made it the game the home page features.
    homeAt: record.homeAt ?? null,
    removedReason: record.removedReason ?? null,
    plays,
    live: record.live ?? null,
    beta: record.beta ?? null,
    updatedAt: record.updatedAt ?? null,
    // The outside developer who uploads this game, if it is not dingn's own.
    owner: record.owner ? (record.ownerEmail ?? record.owner) : null,
    versions: Object.entries(record.versions ?? {})
      .map(([version, v]) => ({
        version,
        title: v.title,
        publishedAt: v.publishedAt ?? null,
        reviewed: !isPreview(record, v),
        rejected: v.rejectReason ?? null,
      }))
      .sort((a, b) => compareVersions(b.version, a.version)),
  };
}

/** Every account holding `role`, by email. */
async function holders(users, role) {
  const list = [];
  let pageToken;
  do {
    const page = await users.listUsers(1000, pageToken);
    for (const user of page.users)
      if (hasRole(user.customClaims, role))
        list.push({ uid: user.uid, email: user.email ?? "" });
    pageToken = page.pageToken;
  } while (pageToken);
  return list.sort((a, b) => a.email.localeCompare(b.email));
}

/**
 * Developer access: the developer role on an account, which lets it upload
 * games on /developers/games/. `users` is the Admin SDK's auth.
 */
async function developers(pathname, body, users) {
  if (pathname === "/api/admin/developers")
    return { developers: await holders(users, "developer") };
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!email || !["add", "remove"].includes(body.action))
    throw new ApiError(400, "invalid-request");
  let user;
  try {
    user = await users.getUserByEmail(email);
  } catch {
    throw new ApiError(404, "user-not-found");
  }
  const { developerBlocked: _blocked, ...claims } = user.customClaims ?? {};
  // Removing access also stops the account from signing up again by itself.
  await users.setCustomUserClaims(
    user.uid,
    body.action === "add"
      ? withRole(claims, "developer")
      : { ...withRole(claims, "developer", false), developerBlocked: true },
  );
  console.log("games admin developer", body.action, user.uid);
  return { developer: { uid: user.uid, email: user.email ?? email } };
}

/**
 * Admin access: the administrator role, which opens these pages and the
 * feedback inbox. Each request reads the account's claims afresh, so a change
 * takes effect on that account's next request. An admin cannot remove their
 * own access, so the site always keeps at least the admin making changes.
 */
async function admins(pathname, body, users, self) {
  if (pathname === "/api/admin/admins")
    return { admins: await holders(users, "administrator") };
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!email || !["add", "remove"].includes(body.action))
    throw new ApiError(400, "invalid-request");
  let user;
  try {
    user = await users.getUserByEmail(email);
  } catch {
    throw new ApiError(404, "user-not-found");
  }
  if (body.action === "remove" && user.uid === self)
    throw new ApiError(400, "cannot-remove-self");
  await users.setCustomUserClaims(
    user.uid,
    withRole(user.customClaims, "administrator", body.action === "add"),
  );
  console.log("games admin admin", body.action, user.uid);
  return { admin: { uid: user.uid, email: user.email ?? email } };
}

/** Players per page on the admin Players page. */
export const PLAYERS_PER_PAGE = 50;
const dateOrNull = (value) => {
  const time = value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

const player = (user) => {
  const claims = user.customClaims ?? {};
  return {
    uid: user.uid,
    email: user.email ?? "",
    name: user.displayName ?? "",
    providers: (user.providerData ?? []).map((p) => p.providerId),
    roles: rolesOf(claims),
    developerBlocked: claims.developerBlocked === true,
    disabled: user.disabled === true,
    createdAt: dateOrNull(user.metadata?.creationTime),
    lastSignIn: dateOrNull(user.metadata?.lastSignInTime),
    // Every signed-in request refreshes the token, so this is when they
    // were last on dingn.
    lastActive: dateOrNull(user.metadata?.lastRefreshTime),
  };
};
const seen = (p) => p.lastActive ?? p.lastSignIn ?? p.createdAt ?? "";

/**
 * One page (`page`, from 1) of every account, most recently active first,
 * with what an admin needs to know: roles, sign-in method and when they were
 * last seen. Firebase lists accounts only by uid, so this reads them all and
 * sorts; that is fine for thousands of accounts.
 */
async function players(body, users, db) {
  let page = body.page ?? 1;
  if (!Number.isInteger(page) || page < 1)
    throw new ApiError(400, "invalid-request");
  // Asked for one account (from the leaderboard): the page it is on.
  const uid = typeof body.uid === "string" ? body.uid : "";
  const all = [];
  let pageToken;
  do {
    const batch = await users.listUsers(1000, pageToken);
    for (const user of batch.users) all.push(player(user));
    pageToken = batch.pageToken;
  } while (pageToken);
  all.sort(
    (a, b) => seen(b).localeCompare(seen(a)) || a.email.localeCompare(b.email),
  );
  const found = uid ? all.findIndex((p) => p.uid === uid) : -1;
  if (found >= 0) page = Math.floor(found / PLAYERS_PER_PAGE) + 1;
  const start = (page - 1) * PLAYERS_PER_PAGE;
  const shown = all.slice(start, start + PLAYERS_PER_PAGE);
  // Each one's dingn nickname and public number, from their account. A
  // failed read leaves them blank rather than failing the page.
  let accounts = [];
  if (shown.length)
    try {
      const store = db ?? (await firestore());
      accounts = await store.getAll(
        ...shown.map((p) => store.collection("accounts").doc(p.uid)),
      );
    } catch (e) {
      console.error("admin players: accounts", e);
    }
  shown.forEach((p, i) => {
    const account = accounts[i]?.data?.() ?? {};
    p.nickname = typeof account.user_name === "string" ? account.user_name : "";
    p.number = /^[1-9]\d{9}$/.test(account.player_no ?? "")
      ? account.player_no
      : "";
  });
  return {
    players: shown,
    total: all.length,
    pages: Math.max(1, Math.ceil(all.length / PLAYERS_PER_PAGE)),
    page,
  };
}

const reasonOf = (value) => {
  const reason = typeof value === "string" ? value.trim() : "";
  if (!reason || reason.length > MAX_REASON)
    throw new ApiError(400, "reason-required");
  return reason;
};

/** The developer account with this email. Throws ApiError. */
async function developerByEmail(value, users) {
  const email = typeof value === "string" ? value.trim() : "";
  if (!email) throw new ApiError(400, "invalid-request");
  let user;
  try {
    user = await users.getUserByEmail(email);
  } catch {
    throw new ApiError(404, "user-not-found");
  }
  // They must have signed up (accepting the agreement) or been added.
  if (!hasRole(user.customClaims, "developer"))
    throw new ApiError(400, "not-a-developer");
  return { uid: user.uid, email: user.email ?? email };
}

/** Unpins every other game featured in `game`'s category. */
async function unpinOthers(game) {
  const category = categoryOf(game, game.versions?.[game.live]);
  for (const other of await listRecords())
    if (
      other.id !== game.id &&
      other.featuredAt &&
      categoryOf(other, other.versions?.[other.live]) === category
    )
      // Directly, not through applyChange, which refuses taken-down games.
      await updateRecord(other.id, (record) => {
        const { featuredAt: _f, ...kept } = record;
        return kept;
      });
}

/** Takes every other game off the home page: it features one game. */
async function unpinOthersFromHome(game) {
  for (const other of await listRecords())
    if (other.id !== game.id && other.homeAt)
      await updateRecord(other.id, (record) => {
        const { homeAt: _h, ...kept } = record;
        return kept;
      });
}

/** Applies one admin change to a record. Throws ApiError for a bad request. */
export function applyChange(
  record,
  { action, version, reason },
  now = new Date().toISOString(),
) {
  if (!record) throw new ApiError(404, "not-found");
  const removed = record.status === "removed";
  if (removed && action !== "restore") throw new ApiError(400, "game-removed");
  const known = () => {
    if (
      typeof version !== "string" ||
      !VERSION.test(version) ||
      !record.versions?.[version]
    )
      throw new ApiError(400, "unknown-version");
  };
  switch (action) {
    case "set-live":
    case "set-beta": {
      known();
      const next = pointChannel(
        record,
        version,
        action === "set-live" ? "live" : "beta",
        now,
      );
      if (action === "set-live" && next.versions[version].rejectReason) {
        const {
          rejectReason: _r,
          rejectedAt: _a,
          ...kept
        } = next.versions[version];
        next.versions = { ...next.versions, [version]: kept };
      }
      // Approving a game's first live version puts it in the catalog, on
      // its category's page. Admins can still hide it there.
      if (
        action === "set-live" &&
        !record.live &&
        (next.status ?? "unlisted") === "unlisted"
      )
        next.status = "listed";
      return retainGameReleases(next, now);
    }
    case "reject": {
      // Sends a developer's upload back with what to change.
      known();
      if (version === record.live) throw new ApiError(400, "version-is-live");
      return {
        ...record,
        beta: record.beta === version ? null : (record.beta ?? null),
        versions: {
          ...record.versions,
          [version]: {
            ...record.versions[version],
            rejectReason: reasonOf(reason),
            rejectedAt: now,
          },
        },
        updatedAt: now,
      };
    }
    case "clear-beta":
      return { ...record, beta: null, updatedAt: now };
    case "list":
    case "unlist":
      return {
        ...record,
        status: action === "list" ? "listed" : "unlisted",
        updatedAt: now,
      };
    case "feature":
      // Pins the game to its category page's banner.
      if (record.status !== "listed" || !record.live)
        throw new ApiError(400, "not-listed");
      return { ...record, featuredAt: now, updatedAt: now };
    case "unfeature": {
      const { featuredAt: _f, ...kept } = record;
      return { ...kept, updatedAt: now };
    }
    case "feature-home":
      // Makes it the game the home page features.
      if (record.status !== "listed" || !record.live)
        throw new ApiError(400, "not-listed");
      return { ...record, homeAt: now, updatedAt: now };
    case "unfeature-home": {
      const { homeAt: _h, ...kept } = record;
      return { ...kept, updatedAt: now };
    }
    case "take-down":
      // Stops the game everywhere: the player, its files and the catalog.
      // A taken-down game also leaves its category page's banner and the
      // home page.
      const { featuredAt: _f, homeAt: _h, ...rest } = record;
      return {
        ...rest,
        status: "removed",
        removedReason: reasonOf(reason),
        removedAt: now,
        updatedAt: now,
      };
    case "restore": {
      if (!removed) throw new ApiError(400, "invalid-request");
      const { removedReason: _r, removedAt: _a, ...kept } = record;
      return { ...kept, status: "unlisted", updatedAt: now };
    }
    default:
      throw new ApiError(400, "invalid-request");
  }
}

/**
 * Gives a game to a developer, so it is published like any developer's game:
 * from their uploads, through the review queue. The versions it already has
 * were published by dingn, so they count as reviewed.
 */
export function transferGame(record, user, now = new Date().toISOString()) {
  if (!record) throw new ApiError(404, "not-found");
  if (record.status === "removed") throw new ApiError(400, "game-removed");
  // Only dingn's own games move. Re-transferring would mark a developer's
  // unreviewed uploads as reviewed, so a stale page or API call is refused.
  if (record.owner) throw new ApiError(400, "already-owned");
  const versions = Object.fromEntries(
    Object.entries(record.versions ?? {}).map(([version, v]) => [
      version,
      { ...v, reviewedAt: v.reviewedAt ?? v.publishedAt ?? now },
    ]),
  );
  return {
    ...record,
    versions,
    pending: {},
    owner: user.uid,
    ownerEmail: user.email ?? "",
    updatedAt: now,
  };
}

/** Tells an outside developer what happened to their game. */
export function ownerMail(before, after, { action, version }) {
  const to = after.owner ? after.ownerEmail : "";
  if (!to) return null;
  const title = (v) => after.versions?.[v]?.title?.en ?? after.id;
  const play = `https://dingn.com/play/${after.id}/`;
  if (
    action === "set-live" &&
    !before.versions?.[version]?.reviewedAt &&
    after.versions?.[version]?.reviewedAt
  )
    return {
      to,
      subject: `${title(version)} ${version} is live on dingn`,
      text: `dingn reviewed ${title(version)} ${version}, and it is now the version everyone plays:\n${play}`,
    };
  if (action === "reject")
    return {
      to,
      subject: `${title(version)} ${version} needs changes`,
      text: `dingn reviewed ${title(version)} ${version} and did not make it live yet:\n\n${after.versions[version].rejectReason}\n\nFix it, raise "version" in game.json and upload again at https://dingn.com/developers/games/`,
    };
  if (action === "take-down")
    return {
      to,
      subject: `${title(after.live ?? after.beta)} was taken down from dingn`,
      text: `dingn took ${after.id} down, so players can no longer open it:\n\n${after.removedReason}\n\nReply to this email if you think this is a mistake.`,
    };
  if (action === "transfer")
    return {
      to,
      subject: `${after.id} is now yours on dingn`,
      text: `dingn gave you ${after.id}. Upload its new versions at https://dingn.com/developers/games/, and dingn reviews each one before it goes live.`,
    };
  if (action === "restore")
    return {
      to,
      subject: `${after.id} is back on dingn`,
      text: `dingn restored ${after.id}. It plays again at ${play}`,
    };
  return null;
}

/** The admin's own review keys: list, create or revoke. */
async function reviewKeys(body, uid) {
  if (body.action === "list") return { keys: await listAdminKeys(uid) };
  if (body.action === "create") return createAdminKey(uid, body.name);
  if (body.action === "revoke" && typeof body.id === "string")
    return revokeAdminKey(uid, body.id);
  throw new ApiError(400, "invalid-request");
}

function send(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

/**
 * `verify` and `exchange` replace the Admin SDK token check and the session
 * cookie exchange in tests.
 */
export async function handleAdminGames(
  req,
  res,
  pathname,
  { verify, exchange = refresh, users, db } = {},
) {
  try {
    const verifySession =
      verify ?? (async (token) => (await firebaseAuth()).verifyIdToken(token));
    if (pathname === recordingPath)
      return await recordingLight(req, res, verifySession, exchange);
    if (req.method !== "POST") throw new ApiError(405, "method-not-allowed");
    // A browser never sends a review key on its own, so a keyed call needs no
    // origin check; everything else must come from the website.
    const keyed = hasAdminKey(req);
    if (!keyed) validateOrigin(req);
    const body = await readBody(req);
    const admin = keyed
      ? await adminKeyClaims(req, users ?? (await firebaseAuth()))
      : await requireAdmin(req, res, verifySession, exchange);
    if (keyed && !keyAllows(pathname, body))
      throw new ApiError(403, "not-allowed-with-key");
    if (pathname === "/api/admin/keys")
      return send(res, 200, await reviewKeys(body, admin.uid));
    if (pathname.startsWith("/api/admin/developers"))
      return send(
        res,
        200,
        await developers(pathname, body, users ?? (await firebaseAuth())),
      );
    if (pathname.startsWith("/api/admin/testers"))
      return send(
        res,
        200,
        await testers(
          pathname,
          body,
          users ?? (await firebaseAuth()),
          admin.uid,
        ),
      );
    if (pathname === "/api/admin/players")
      return send(
        res,
        200,
        await players(body, users ?? (await firebaseAuth()), db),
      );
    if (pathname.startsWith("/api/admin/admins"))
      return send(
        res,
        200,
        await admins(
          pathname,
          body,
          users ?? (await firebaseAuth()),
          admin.uid,
        ),
      );
    if (pathname === "/api/admin/reports")
      return send(res, 200, { reports: await openReports() });
    if (pathname === "/api/admin/settings")
      return send(res, 200, { settings: await readSettings({ fresh: true }) });
    if (pathname === "/api/admin/settings/update") {
      if (typeof body.leaderboardPublic !== "boolean")
        throw new ApiError(400, "invalid-request");
      const settings = await updateSettings({
        leaderboardPublic: body.leaderboardPublic,
      });
      console.log("site settings", admin.uid, JSON.stringify(settings));
      return send(res, 200, { settings });
    }
    if (pathname === "/api/admin/reports/update") {
      await closeReport(body.id, body.action, admin.uid);
      return send(res, 200, { ok: true });
    }
    if (pathname === "/api/admin/games") {
      const [records, plays] = await Promise.all([listRecords(), allPlays()]);
      return send(res, 200, {
        games: records
          .map((r) => adminGame(r, plays[r.id] ?? null))
          .sort((a, b) => a.id.localeCompare(b.id)),
      });
    }
    if (typeof body.id !== "string" || !ID.test(body.id))
      throw new ApiError(400, "invalid-request");
    let before = null;
    let change = applyChange;
    if (body.action === "transfer") {
      const user = await developerByEmail(
        body.email,
        users ?? (await firebaseAuth()),
      );
      change = (record) => transferGame(record, user);
    }
    const updated = await updateRecord(body.id, (record) => {
      before = record;
      return change(record, body);
    });
    // One pinned game per category: featuring a game unpins the others.
    if (body.action === "feature") await unpinOthers(updated);
    // And one on the home page.
    if (body.action === "feature-home") await unpinOthersFromHome(updated);
    clearRegistryCache();
    if (body.action === "set-live" || body.action === "set-beta")
      await cleanRetiredGameFiles(updated).catch((error) =>
        console.error("game release cleanup", updated.id, error),
      );
    console.log(
      "games admin",
      body.id,
      body.action,
      body.version ?? "",
      keyed ? `by key of ${admin.uid}` : admin.uid,
    );
    const mail = ownerMail(before, updated, body);
    if (mail) await queueMail(mail.to, mail.subject, mail.text);
    return send(res, 200, { game: adminGame(updated) });
  } catch (error) {
    if (error instanceof ApiError)
      return send(res, error.status, { error: error.message });
    console.error("games admin", error);
    return send(res, 503, { error: "unavailable" });
  }
}
