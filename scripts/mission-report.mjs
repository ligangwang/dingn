// Read only the campaign aggregate. Never read account or visit documents.
import { execSync } from "node:child_process";
import { mission } from "./drive-mission.mjs";

const token = execSync(
  "gcloud auth print-access-token --project=dingn-193716",
  { encoding: "utf8" },
).trim();
if (!token || /\s/.test(token)) throw Error("No gcloud token");
const url =
  "https://firestore.googleapis.com/v1/projects/dingn-193716/databases/(default)/documents/missionTotals/" +
  mission.id;
const result = await fetch(url, {
  headers: { Authorization: "Bearer " + token },
  signal: AbortSignal.timeout(20000),
});
function decode(fields) {
  return Object.fromEntries(
    Object.entries(fields ?? {}).map(([key, v]) => [
      key,
      v.mapValue ? decode(v.mapValue.fields) : Number(v.integerValue),
    ]),
  );
}
if (result.status === 404)
  console.log(
    "No mission aggregate yet. Verify deployment and telemetry before reporting zero.",
  );
else {
  if (!result.ok) throw Error("Mission read HTTP " + result.status);
  const totals = decode((await result.json()).fields);
  console.log(
    JSON.stringify(
      {
        ...mission,
        ...totals,
        remaining: Math.max(0, mission.goal - totals.acquired),
      },
      null,
      2,
    ),
  );
}
