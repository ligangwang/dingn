// Feedback links carry only public catalog metadata. Never include the
// current URL, game state, chat contents, invite codes or account details.
export type FeedbackGame = { id: string; version?: string; city?: string };

export function feedbackQuery({ id, version, city }: FeedbackGame) {
  const data = new URLSearchParams();
  if (!/^[a-z][a-z0-9]{1,30}$/.test(id)) return "";
  data.set("game", id);
  if (id === "world" && (city === "sf" || city === "nyc"))
    data.set("city", city);
  if (version && /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[\w.-]{1,20})?$/.test(version))
    data.set("version", version);
  return "?" + data;
}

export function feedbackGame(search: string): FeedbackGame | null {
  const raw = new URLSearchParams(search);
  const query = feedbackQuery({
    id: raw.get("game") || "",
    version: raw.get("version") || undefined,
    city: raw.get("city") || undefined,
  });
  if (!query) return null;
  const clean = new URLSearchParams(query);
  return {
    id: clean.get("game")!,
    version: clean.get("version") || undefined,
    city: clean.get("city") || undefined,
  };
}

export function feedbackSubject(game: FeedbackGame | null) {
  if (!game) return "";
  const title = game.id === "world" ? "Dingn World" : game.id;
  const label = [
    title,
    game.city === "sf"
      ? "San Francisco"
      : game.city === "nyc"
        ? "New York"
        : "",
    game.version,
  ]
    .filter(Boolean)
    .join(" · ");
  return "[" + label + "]";
}

export const feedbackKey = "dingn.feedback-tip";
