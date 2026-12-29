import { feedbackGame, feedbackQuery } from "./feedback-game";
import { driveSlug, courseQuery } from "@/data/drive.mjs";
import { challengeIdFromQuery, referrerFromQuery } from "@/data/challenge.mjs";
import { avatarPresets } from "@/data/avatars.mjs";
import { localePath, stripLocale, type Locale } from "./i18n";
export type CardSide = "OneSide" | "TwoSides";
export type Profile = { userName: string; cardSide: CardSide; avatar: string };
/** Preset avatars a player can pick. "" means the default (sign-in photo, else initials). */
export { avatarPresets };
export const avatarChoices = [
  "",
  "initials",
  ...avatarPresets.map((a) => a.id),
];
function avatarFromData(value: unknown) {
  return typeof value === "string" && avatarChoices.includes(value)
    ? value
    : "";
}
export type NumberEntry = {
  number: string;
  words: string[];
  favorite: string | null;
};
export type WordEntry = {
  word: string;
  ipa: string;
  language: string;
  number: string;
  definitions: Record<string, string[]>;
};
export const defaultProfile: Profile = {
  userName: "",
  cardSide: "OneSide",
  avatar: "",
};
export function profileFromData(data: Record<string, unknown> = {}): Profile {
  return {
    userName: typeof data.user_name === "string" ? data.user_name : "",
    cardSide: data.card_side === "TwoSides" ? "TwoSides" : "OneSide",
    avatar: avatarFromData(data.avatar),
  };
}
export function numberFromData(
  id: string,
  data: Record<string, unknown>,
): NumberEntry {
  return {
    number: String(data.number ?? id),
    words: Array.isArray(data.words) ? data.words.map(String) : [],
    favorite:
      typeof data.most_favorite_word === "string"
        ? data.most_favorite_word
        : null,
  };
}
export function wordFromData(
  id: string,
  data: Record<string, unknown>,
): WordEntry {
  const definitions: Record<string, string[]> = {};
  if (data.pos && typeof data.pos === "object")
    for (const [key, value] of Object.entries(data.pos))
      definitions[key] = Array.isArray(value)
        ? value.map(String)
        : [String(value)];
  return {
    word: String(data.word ?? id),
    ipa: String(data.ipa ?? ""),
    language: String(data["ipa-lang"] ?? ""),
    number: String(data.number ?? ""),
    definitions,
  };
}
export function favoriteRecord(uid: string, number: string, word: string) {
  if (!uid || !/^\d{1,4}$/.test(number) || !word.trim())
    throw new Error("Invalid favorite");
  return { id: `${uid}-${number}`, data: { uid, number, favoriteWord: word } };
}
/**
 * The profile fields a player saves themselves. The nickname is not one:
 * nicknames are unique, so the server sets it (saveNickname in src/lib/xp.ts).
 */
export function profileRecord(profile: Profile) {
  return {
    card_side: profile.cardSide,
    avatar: avatarFromData(profile.avatar),
  };
}
export const soundGuide = [
  "s, z",
  "t, d",
  "n",
  "m",
  "r",
  "l",
  "tʃ, dʒ, ʃ, ʒ",
  "k, ɡ",
  "f, v",
  "p, b",
];
const suits = [
  { id: "C", symbol: "♣", name: "clubs", number: "7" },
  { id: "D", symbol: "♦", name: "diamonds", number: "1" },
  { id: "H", symbol: "♥", name: "hearts", number: "4" },
  { id: "S", symbol: "♠", name: "spades", number: "0" },
];
const ranks = [
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
  "A",
];
const faces: Record<string, string> = { J: "67", Q: "72", K: "77", A: "0" };
export const deck = suits.flatMap((suit) =>
  ranks.map((rank) => ({
    id: suit.id + rank,
    rank,
    symbol: suit.symbol,
    name: `${rank} of ${suit.name}`,
    number: suit.number + (faces[rank] ?? rank),
    red: suit.id === "D" || suit.id === "H",
  })),
);
export function shuffle<T>(items: readonly T[], random = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
export function isGamePage(path: string) {
  const local = stripLocale(path);
  return /^\/play\/[a-z][a-z0-9]{1,30}\/?$/.test(local) || !!driveSlug(local);
}
export function safeDestination(value: string | null, locale: Locale = "en") {
  if (value && value.startsWith("/") && !value.startsWith("//")) {
    const path = value.split(/[?#]/, 1)[0],
      local = stripLocale(path);
    const query = value.slice(path.length).split("#", 1)[0];
    if (isGamePage(path)) {
      const selected = new URLSearchParams(query);
      const filtered = new URLSearchParams();
      const challenge = challengeIdFromQuery(query);
      const by = referrerFromQuery(query);
      if (challenge) filtered.set("c", challenge);
      if (by) filtered.set("r", by);
      for (const key of ["v", "ref"]) {
        const item = selected.get(key);
        if (item && /^[a-zA-Z0-9._-]{1,96}$/.test(item))
          filtered.set(key, item);
      }
      const course = driveSlug(local);
      if (course) {
        for (const [key, item] of new URLSearchParams(
          courseQuery(course, query),
        ))
          filtered.set(key, item);
      }
      return path + (filtered.size ? "?" + filtered : "");
    }
    if (local === "/feedback/") {
      const subject = feedbackGame(query);
      return path + (subject ? feedbackQuery(subject) : "");
    }
  }
  return [
    "/account/",
    "/",
    "/admin/feedback/",
    "/admin/games/",
    "/admin/users/",
    "/admin/players/",
    "/admin/funnel/",
    "/admin/rewards/",
    "/developers/keys/",
  ].includes(stripLocale(value ?? ""))
    ? value!
    : localePath("/", locale);
}
export function friendlyError(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
  if (code.includes("invalid-credential") || code.includes("sign-in-required"))
    return "Check your email and password, then try signing in again.";
  if (code.includes("email-already-in-use"))
    return "Unable to create this account. Try signing in instead.";
  if (code.includes("password-mismatch"))
    return "The two passwords don’t match. Type the same password in both boxes.";
  if (code.includes("weak-password"))
    return "Choose a stronger password with at least 8 characters.";
  if (code.includes("too-many-requests"))
    return "Too many attempts. Please wait a minute and try again.";
  if (code.includes("popup-closed") || code.includes("cancelled-popup"))
    return "Sign-in was cancelled. You can try again when you’re ready.";
  if (code.includes("popup-blocked"))
    return "Your browser blocked the sign-in window. Allow pop-ups for this site and try again.";
  if (code.includes("unauthorized-domain"))
    return "Sign-in is not enabled for this preview address yet. Please use dingn.com or contact support.";
  if (code.includes("permission-denied"))
    return "Your account does not have access to this data. Please contact support.";
  if (code.includes("network") || code.includes("unavailable"))
    return "We couldn’t connect. Check your connection and try again.";
  return "Something went wrong. Please try again.";
}
