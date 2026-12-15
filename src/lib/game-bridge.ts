// The website's side of the game SDK protocol (packages/game-sdk). A game in
// its sandboxed frame sends requests; this answers them for that one game.
// Everything a game sends is untrusted: keys, sizes and methods are checked
// here, and a game can only reach its own storage and progress.
import { driveId, persistentId } from "../data/drive.mjs";
import type { Locale } from "./i18n";
import { saveDriveVideo } from "./drive-video";
import {
  MAX_SCORE,
  validChallenge,
  type Challenge,
} from "@/data/challenge.mjs";

const driveEvents = [
  "destination_view",
  "world_load_started",
  "world_load_completed",
  "world_load_failed",
  "driving_started",
  "driving_30_seconds",
  "driving_60_seconds",
  "driving_180_seconds",
  "route_completed",
  "route_restarted",
  "destination_shared",
  "challenge_created",
  "challenge_accepted",
  "photo_shared",
  "player_returned",
  "driving_session",
] as const;
export type DriveEvent = (typeof driveEvents)[number];

export const PROTOCOL = 1;
/** Largest stored value or progress save, as JSON. */
export const MAX_VALUE = 16 * 1024;
const KEY = /^[A-Za-z0-9._-]{1,64}$/;
/** Mirrors BADGE_ID in scripts/game-registry.mjs. */
const BADGE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The most coins one rewards.earn call may ask for (scripts/game-registry.mjs). */
export const MAX_EARN = 10;

export type Player = {
  signedIn: boolean;
  name: string;
  avatar: string;
  /** A test account an admin made: the game may show test tools. */
  tester: boolean;
};
export type GameRequest = {
  dingn: "game";
  v: number;
  id?: number;
  method: string;
  params?: Record<string, unknown>;
};
export type HostReply =
  | { dingn: "host"; v: number; id: number; result: unknown }
  | {
      dingn: "host";
      v: number;
      id: number;
      error: { code: string; message: string; balance?: number };
    };

/**
 * The language a game shows: the page's when the game speaks it (its
 * game.json `languages`), otherwise English. Games that list no languages
 * speak English and Chinese, as every game did before languages could be
 * listed.
 */
export function gameLocale(page: Locale, languages?: readonly string[]) {
  const speaks = languages?.length ? languages : ["en", "zh-CN"];
  if (speaks.includes(page)) return page;
  return "en";
}

export type BridgeContext = {
  gameId: string;
  version: string;
  /** The language the game shows (gameLocale). */
  locale: Locale;
  player: Player;
  /** The website's localStorage, or null when the browser blocks it. */
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  /** The signed-in player's saved progress for this game, as JSON text. */
  loadProgress: () => Promise<string | null>;
  saveProgress: (json: string) => Promise<void>;
  signIn: () => void;
  /**
   * The game asks for dingn's sign-in box over it, with what signing in
   * would bring the player, or asks for it to be taken away again.
   */
  showSignIn?: (reasons: SignInReason[]) => void;
  hideSignIn?: () => void;
  /** Opens a dingn page (an already checked site path such as "/"). */
  navigate: (path: string) => void;
  ready: () => void;
  /** The friend's challenge the page's address opened, if any. */
  challenge?: Challenge | null;
  /**
   * Saves a checked challenge and gives the address of this game's page that
   * opens it.
   */
  challengeLink?: (challenge: Challenge) => Promise<string>;
  /**
   * The open challenge of a checked challenge's level and where its score
   * would stand there, or null when the level has none. Posts nothing.
   */
  challengeStanding?: (
    challenge: Challenge,
  ) => Promise<ChallengeStanding | null>;
  /**
   * The player finished the round of the challenge the page opened, with
   * this score: dingn posts it under the challenge and shows who won.
   */
  challengeResult?: (score: number) => Promise<ChallengeOutcome>;
  /** The game finished a round (for the play statistics). */
  roundEnded?: (outcome: "complete" | "lost") => void;
  driveEvent?: (name: DriveEvent, metrics: Record<string, number>) => void;
  roundStarted?: () => void;
  /**
   * Coins and badges (src/lib/rewards.ts). `unlock` records a badge for the
   * signed-in player; `list` gives the game's badges and which are earned.
   * Left out where rewards are not available.
   */
  rewards?: {
    unlock: (badge: string) => Promise<RewardResult>;
    list: () => Promise<RewardBadge[]>;
    /** Asks the player to confirm, then buys an upgrade with their coins. */
    spend: (item: string) => Promise<SpendResult>;
    shop: () => Promise<ShopEntry[]>;
    /** Pays the player a few coins for play, within a daily allowance. */
    earn: (coins: number) => Promise<EarnResult>;
  };
};
/** What signing in would bring the player, as the sign-in box words it. */
export const SIGN_IN_REASONS = ["score", "rewards", "progress"] as const;
export type SignInReason = (typeof SIGN_IN_REASONS)[number];
export type ChallengeStanding = {
  /** The owner's nickname and their score to beat. */
  name: string;
  score: number;
  /** True when the challenge is the player's own. */
  mine: boolean;
  /** The place the score would take, and how many players there would be. */
  rank: number | null;
  players: number;
};
export type ChallengeOutcome = {
  /** True when the score is higher than the challenge's. */
  beat: boolean;
  /** False for a signed-out player (and in a test): nothing was posted. */
  posted: boolean;
  /** The player's best score under the challenge, and its place there. */
  best: number;
  rank: number | null;
  /** How many players have posted a result. */
  players: number;
  test?: boolean;
};
export type EarnResult = { coins: number; left: number | null; test?: boolean };
export type SpendResult = { new: boolean; coins: number; test?: boolean };
export type ShopEntry = {
  id: string;
  price: number;
  requires?: string;
  title: string;
  owned: boolean;
};
export type RewardResult = { new: boolean; coins: number; test?: boolean };
export type RewardBadge = {
  id: string;
  tier: string;
  level?: number;
  icon?: string;
  coins: number;
  title: string;
  earned: boolean;
};

export const isGameRequest = (data: unknown): data is GameRequest =>
  !!data &&
  typeof data === "object" &&
  (data as GameRequest).dingn === "game" &&
  (data as GameRequest).v === PROTOCOL &&
  typeof (data as GameRequest).method === "string";

/** Where a game's device storage lives in the website's localStorage. */
export const storageKey = (gameId: string, key: string) =>
  `dingn.game.${gameId}.${key}`;
/**
 * A same-site path a game may send the player to: "/word/", never "//evil",
 * and no "//" anywhere, since adding or removing the /zh prefix could turn
 * "/zh//evil" into "//evil".
 */
export const SITE_PATH = /^(?!.*\/\/)\/[A-Za-z0-9\-._~/]*$/;
/**
 * The address's hash, passed on to the game so a link can open one part of
 * it (/play/memory/#word). Only a short plain word, never script or a path.
 */
export const gameHash = (hash: string) =>
  /^#[a-z][a-z0-9-]{0,30}$/.test(hash) ? hash : "";

/** The `accounts/{uid}` field that holds a game's progress. */
export const progressField = (gameId: string) => `game_progress_${gameId}`;

/** A signed-in player's saved progress for a game, as JSON text. */
export function accountProgress(
  gameId: string,
  account: Record<string, unknown> | null | undefined,
): string | null {
  const value =
    account?.[progressField(gameId)] ??
    account?.[progressField(persistentId(gameId))];
  return typeof value === "string" ? value : null;
}

export class BridgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** The player's coins, sent with "not_enough_coins". */
    readonly balance?: number,
  ) {
    super(message);
  }
}

function encode(value: unknown) {
  let json: string | undefined;
  try {
    json = JSON.stringify(value ?? null);
  } catch {}
  if (json === undefined)
    throw new BridgeError("invalid", "The value must be JSON.");
  if (json.length > MAX_VALUE)
    throw new BridgeError("too_large", "The value is larger than 16 KB.");
  return json;
}
const decode = (json: string | null) => {
  if (json == null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

function key(params: GameRequest["params"]) {
  const value = params?.key;
  if (typeof value !== "string" || !KEY.test(value))
    throw new BridgeError(
      "invalid",
      "Keys are 1-64 letters, digits, dots, dashes or underscores.",
    );
  return value;
}

async function answer(
  request: GameRequest,
  ctx: BridgeContext,
): Promise<unknown> {
  switch (request.method) {
    case "init":
      return {
        gameId: ctx.gameId,
        version: ctx.version,
        locale: ctx.locale,
        player: ctx.player,
        challenge: ctx.challenge ?? null,
      };
    case "video.save":
      await saveDriveVideo(ctx.gameId, request.params?.file);
      return null;
    case "storage.get": {
      const k = key(request.params);
      return decode(
        ctx.storage?.getItem(storageKey(ctx.gameId, k)) ??
          ctx.storage?.getItem(storageKey(persistentId(ctx.gameId), k)) ??
          null,
      );
    }
    case "storage.set": {
      const k = key(request.params);
      const json = encode(request.params?.value);
      try {
        ctx.storage?.setItem(storageKey(ctx.gameId, k), json);
      } catch {
        throw new BridgeError(
          "unavailable",
          "This browser is not saving data.",
        );
      }
      return null;
    }
    case "progress.load":
      return ctx.player.signedIn ? decode(await ctx.loadProgress()) : null;
    case "progress.save": {
      if (!ctx.player.signedIn)
        throw new BridgeError("signed_out", "Sign in to save progress.");
      await ctx.saveProgress(encode(request.params?.data));
      return null;
    }
    case "rewards.list":
      if (!ctx.rewards)
        throw new BridgeError("unavailable", "Rewards are not available here.");
      return ctx.rewards.list();
    case "rewards.unlock": {
      const id = request.params?.id;
      if (typeof id !== "string" || !BADGE_ID.test(id))
        throw new BridgeError(
          "invalid",
          "Badge ids are 1-40 lowercase letters, digits or dashes.",
        );
      if (!ctx.player.signedIn)
        throw new BridgeError("signed_out", "Sign in to earn badges.");
      if (!ctx.rewards)
        throw new BridgeError("unavailable", "Rewards are not available here.");
      return ctx.rewards.unlock(id);
    }
    case "rewards.shop":
      if (!ctx.rewards)
        throw new BridgeError("unavailable", "Rewards are not available here.");
      return ctx.rewards.shop();
    case "rewards.spend": {
      const id = request.params?.id;
      if (typeof id !== "string" || !BADGE_ID.test(id))
        throw new BridgeError(
          "invalid",
          "Item ids are 1-40 lowercase letters, digits or dashes.",
        );
      if (!ctx.player.signedIn)
        throw new BridgeError("signed_out", "Sign in to spend coins.");
      if (!ctx.rewards)
        throw new BridgeError("unavailable", "Rewards are not available here.");
      return ctx.rewards.spend(id);
    }
    case "rewards.earn": {
      const coins = request.params?.coins;
      if (
        typeof coins !== "number" ||
        !Number.isInteger(coins) ||
        coins < 1 ||
        coins > MAX_EARN
      )
        throw new BridgeError(
          "invalid",
          `Earn 1-${MAX_EARN} whole coins at a time.`,
        );
      if (!ctx.player.signedIn)
        throw new BridgeError("signed_out", "Sign in to earn coins.");
      if (!ctx.rewards)
        throw new BridgeError("unavailable", "Rewards are not available here.");
      return ctx.rewards.earn(coins);
    }
    case "signIn":
      ctx.signIn();
      return null;
    case "signIn.show": {
      // Unknown reasons are left out, so a newer game works on this website.
      const asked = request.params?.reasons;
      ctx.showSignIn?.(
        SIGN_IN_REASONS.filter(
          (reason) => Array.isArray(asked) && asked.includes(reason),
        ),
      );
      return null;
    }
    case "signIn.hide":
      ctx.hideSignIn?.();
      return null;
    case "navigate": {
      const path = request.params?.path;
      if (typeof path !== "string" || !SITE_PATH.test(path))
        throw new BridgeError(
          "invalid",
          'Only dingn pages, such as "/", can be opened.',
        );
      ctx.navigate(path);
      return null;
    }
    case "ready":
      ctx.ready();
      return null;
    case "challenge.link": {
      const challenge = validChallenge(request.params);
      if (!challenge)
        throw new BridgeError(
          "invalid",
          'A challenge needs a mode, a whole score of 0 or more and a unit such as "points".',
        );
      if (!ctx.challengeLink)
        throw new BridgeError(
          "unavailable",
          "Challenge links are not available here.",
        );
      return ctx.challengeLink(challenge);
    }
    case "challenge.standing": {
      const challenge = validChallenge(request.params);
      if (!challenge)
        throw new BridgeError(
          "invalid",
          'A challenge needs a mode, a whole score of 0 or more and a unit such as "points".',
        );
      // Where dingn can't say (the playground), the level has none.
      return ctx.challengeStanding ? ctx.challengeStanding(challenge) : null;
    }
    case "challenge.result": {
      const score = request.params?.score;
      if (
        typeof score !== "number" ||
        !Number.isInteger(score) ||
        score < 0 ||
        score > MAX_SCORE
      )
        throw new BridgeError(
          "invalid",
          "A score is a whole number, 0 or more.",
        );
      if (!ctx.challenge || !ctx.challengeResult)
        throw new BridgeError(
          "no_challenge",
          "This page was not opened from a challenge.",
        );
      return ctx.challengeResult(score);
    }
    case "drive.event": {
      const name = driveEvents.find((event) => event === request.params?.name);
      if (ctx.gameId !== driveId || !name) return null;
      const raw = request.params?.metrics;
      const metrics: Record<string, number> = {};
      if (raw && typeof raw === "object") {
        for (const key of ["load_ms", "fps", "seconds", "cores"]) {
          const value = (raw as Record<string, unknown>)[key];
          if (
            typeof value === "number" &&
            Number.isInteger(value) &&
            value >= 0 &&
            value <= 3600000
          )
            metrics[key] = value;
        }
      }
      ctx.driveEvent?.(name, metrics);
      return null;
    }
    case "roundStarted":
      ctx.roundStarted?.();
      return null;
    case "roundEnded": {
      const outcome = request.params?.outcome ?? "complete";
      if (outcome !== "complete" && outcome !== "lost")
        throw new BridgeError("invalid", "Unknown round outcome.");
      ctx.roundEnded?.(outcome);
      return null;
    }
    default:
      throw new BridgeError(
        "unknown_method",
        `dingn does not support "${request.method}".`,
      );
  }
}

/** Handles one request. Returns the reply to send, or null for a notification. */
export async function handleGameRequest(
  request: GameRequest,
  ctx: BridgeContext,
): Promise<HostReply | null> {
  const id = request.id;
  try {
    const result = await answer(request, ctx);
    return typeof id === "number"
      ? { dingn: "host", v: PROTOCOL, id, result }
      : null;
  } catch (error) {
    if (typeof id !== "number") return null;
    const known = error instanceof BridgeError;
    return {
      dingn: "host",
      v: PROTOCOL,
      id,
      error: {
        code: known ? error.code : "unavailable",
        message: known ? error.message : "dingn could not do that right now.",
        ...(known && typeof error.balance === "number"
          ? { balance: error.balance }
          : {}),
      },
    };
  }
}
