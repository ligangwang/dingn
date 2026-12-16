// Mission 001. The only client event is a World Drive movement milestone.
// Keep identity out of funnelStats. Only the aggregate goes to the dashboard.
import { createHash } from "node:crypto";
import { getDoc, updateMany } from "./platform-store.mjs";
import { hasRole } from "./roles.mjs";

export const mission = {
  from: "2026-12-16",
  through: "2027-01-14",
  goal: 100,
  id: "drive-001",
};
const date = (time) => new Date(time).toISOString().slice(0, 10);
const active = (day) => day >= mission.from && day <= mission.through;
const initial = {
  registered: 0,
  acquired: 0,
  returned: 0,
  daily: {},
  sources: {},
};

export async function driveReport() {
  const totals = await getDoc("missionTotals", mission.id);
  return { ...mission, ...initial, ...totals, observed: !!totals };
}

export async function recordDrive(claims, source, lookup, now = Date.now()) {
  const day = date(now);
  if (
    !active(day) ||
    !claims.uid ||
    !hasRole(claims, "player") ||
    hasRole(claims, "tester") ||
    claims.firebase?.sign_in_provider === "anonymous"
  )
    return;
  const user = await lookup(claims.uid);
  const created = Date.parse(user.metadata.creationTime);
  if (user.disabled || !Number.isFinite(created) || created > now) return;
  const fresh = active(date(created));
  const key = createHash("sha256")
    .update(mission.id + ":" + claims.uid)
    .digest("hex");
  // Never store arbitrary query parameters or referrers with an account.
  const channel = [
    "friends_bridge01",
    "friends_bridge02",
    "playtest_bridge01",
    "direct",
    "google",
    "youtube",
    "reddit",
  ].includes(source)
    ? source
    : "other";
  await updateMany(
    [
      ["missionVisits", key],
      ["missionTotals", mission.id],
    ],
    ([prior, totals]) => {
      if (prior && (!fresh || prior.returned || day <= prior.first)) return [];
      const next = structuredClone(totals ?? initial);
      const row = (next.daily[day] ??= {
        registered: 0,
        acquired: 0,
        returned: 0,
      });
      if (prior) {
        next.returned++;
        row.returned++;
        return [{ ...prior, returned: true }, next];
      }
      next.registered++;
      row.registered++;
      if (fresh) {
        next.acquired++;
        row.acquired++;
        next.sources[channel] = (next.sources[channel] ?? 0) + 1;
      }
      return [{ first: day }, next];
    },
  );
}
