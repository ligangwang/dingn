// Publishing keeps two releases per game. The manual incident tool below
// deletes a game's old versions from dingn for good: every published version
// older than its live one (but never its beta). A newer upload still waiting
// for review is left alone.
// Their files leave the games bucket (`games/<id>/<version>/`) and their
// entries leave the registry record (`games/{id}.versions`), so a link that
// pins one (`?v=1.2.0`) stops working. The record keeps their numbers in
// `pruned`, and a pruned number can never be published again
// (addVersion in scripts/game-registry.mjs): a version still never changes.
//
// Use it when old versions hold something that must go, such as files whose
// licence the game no longer follows. A rollback to a pruned version is no
// longer possible.
//
//   node scripts/prune-game-versions.mjs <id>          # dry run: shows what would go
//   node scripts/prune-game-versions.mjs <id> --apply  # deletes
//
// Production runs it from the Website workflow (Run workflow: the game's id
// and migration prune-game-versions-dry-run or prune-game-versions).
import { rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { driveId, legacyDriveId } from "../src/data/drive.mjs";
import {
  bucket,
  compareVersions,
  firestore,
  ID,
  isPreview,
  localDir,
  updateRecord,
  VERSION,
} from "./game-registry.mjs";

/** Queue obsolete releases in the same transaction as the channel change. */
export function retainGameReleases(record, now = record.updatedAt) {
  if (!ID.test(record.id ?? "")) return record;
  const channels = new Set([record.live, record.beta].filter(Boolean));
  if (!channels.size) return record;
  for (const version of channels)
    if (!VERSION.test(version) || !record.versions?.[version]) return record;

  const releases = Object.entries(record.versions).filter(([version]) =>
    VERSION.test(version),
  );
  // Live and any distinct published beta have priority. A developer's
  // unreviewed upload isn't a release, even when it is the current beta.
  const published = releases
    .filter(
      ([version, release]) =>
        version === record.live ||
        (!isPreview(record, release) && !release.rejectReason),
    )
    .sort(
      ([a, left], [b, right]) =>
        (right.reviewedAt ?? right.publishedAt ?? "").localeCompare(
          left.reviewedAt ?? left.publishedAt ?? "",
        ) || compareVersions(b, a),
    )
    .map(([version]) => version);
  const kept = new Set(published.filter((version) => channels.has(version)));
  for (const version of published) {
    if (kept.size >= 2) break;
    kept.add(version);
  }
  for (const version of channels) kept.add(version);
  for (const version of Object.keys(record.pending ?? {})) kept.add(version);
  const obsolete = releases
    .filter(
      ([version, release]) =>
        !kept.has(version) &&
        (!isPreview(record, release) || release.rejectReason),
    )
    .map(([version]) => version);
  if (!obsolete.length) return record;

  return {
    ...pruned(record, obsolete, now),
    pendingPrunedFiles: [
      ...new Set([...(record.pendingPrunedFiles ?? []), ...obsolete]),
    ],
  };
}

async function storageBucket() {
  const { getStorage } = await import("firebase-admin/storage");
  const { getApps } = await import("firebase-admin/app");
  await firestore();
  const app = getApps().find((a) => a.name === "dingn-games");
  return getStorage(app).bucket(bucket());
}

async function deleteVersionFiles(id, version) {
  const local = localDir();
  if (local) {
    await rm(path.join(local, "games", id, version), {
      recursive: true,
      force: true,
    });
    return;
  }
  await (
    await storageBucket()
  ).deleteFiles({ prefix: `games/${id}/${version}/`, force: true });
}

/** Retry file deletions that could not finish after the registry changed. */
export async function cleanRetiredGameFiles(
  record,
  remove = deleteVersionFiles,
) {
  if (!ID.test(record.id ?? "") || !record.pendingPrunedFiles?.length) return;

  const tombstones = new Set(leftovers(record));
  const deleted = new Set();
  for (const version of record.pendingPrunedFiles) {
    if (!tombstones.has(version)) continue;
    try {
      await remove(storageId(record, version), version);
      deleted.add(version);
    } catch (error) {
      console.error("game release cleanup", record.id, version, error);
    }
  }
  if (deleted.size) {
    await updateRecord(record.id, (current) => ({
      ...current,
      pendingPrunedFiles: (current.pendingPrunedFiles ?? []).filter(
        (version) => !deleted.has(version),
      ),
    }));
  }
}

/** The versions of a record that would go: those older than its live one, but never its beta. */
export function prunable(record) {
  const live = record?.live;
  if (!live || !VERSION.test(live)) return [];
  return Object.keys(record?.versions ?? {})
    .filter(
      (version) =>
        VERSION.test(version) &&
        version !== record.beta &&
        compareVersions(version, live) < 0,
    )
    .sort(compareVersions);
}

/** Why a game's versions can't be pruned, or null when they can. */
export function refusal(id, record) {
  if (!ID.test(id ?? "")) return "not a game id";
  if (!record) return "no such game";
  // Without a live version there is nothing safe to keep.
  if (!record.live || !record.versions?.[record.live])
    return "it has no live version to keep";
  return null;
}

// Drive releases published before the rename still live under the old prefix.
function storageId(record, version) {
  return record.id === driveId &&
    (record.versions?.[version]?.fileId === legacyDriveId ||
      record.prunedLegacyVersions?.includes(version))
    ? legacyDriveId
    : record.id;
}

/** The record without `gone`, their numbers kept in `pruned`. */
export function pruned(record, gone, now = new Date().toISOString()) {
  const versions = { ...record.versions };
  const legacy = new Set(record.prunedLegacyVersions ?? []);
  if (record.id === driveId)
    for (const version of gone)
      if (storageId(record, version) === legacyDriveId) legacy.add(version);
  for (const version of gone) delete versions[version];
  return {
    ...record,
    versions,
    ...(legacy.size ? { prunedLegacyVersions: [...legacy] } : {}),
    pruned: [...new Set([...(record.pruned ?? []), ...gone])].sort(
      compareVersions,
    ),
    updatedAt: now,
  };
}

/**
 * Versions already taken out of the record whose files may still be in the
 * bucket: a run that stopped after the registry changed, before every file
 * was deleted. The next run finishes them.
 */
export const leftovers = (record) =>
  (record?.pruned ?? []).filter(
    (version) => VERSION.test(version) && !record.versions?.[version],
  );

export async function pruneGameVersions(
  id,
  { db, files, apply = false, log = console.log },
) {
  const ref = db.collection("games").doc(id);
  const snap = await ref.get();
  const record = snap.exists ? snap.data() : null;
  const problem = refusal(id, record);
  if (problem) throw new Error(`Can't prune ${id}: ${problem}.`);
  const gone = prunable(record);
  const kept = Object.keys(record.versions)
    .filter((version) => !gone.includes(version))
    .sort(compareVersions)
    .join(", ");
  const filesOf = async (version) =>
    (
      await files.getFiles({
        prefix: `games/${storageId(record, version)}/${version}/`,
      })
    )[0].length;
  let count = 0;
  for (const version of gone) {
    const n = await filesOf(version);
    count += n;
    log(`  ${version}: ${n} files`);
  }
  // Files an earlier, interrupted run left behind.
  const unfinished = [];
  for (const version of leftovers(record)) {
    const n = await filesOf(version);
    if (!n) continue;
    unfinished.push(version);
    count += n;
    log(`  ${version}: ${n} files left from an earlier run`);
  }
  log(
    `${apply ? "Deleting" : "Would delete"} ${gone.length} old versions of ${id} (${count} files), keeping ${kept}.`,
  );
  const result = { versions: gone, unfinished, files: count };
  if (!apply || (!gone.length && !unfinished.length)) return result;
  // The registry first: a version no page can ask for, then its files. If
  // the files' deletion stops part way, the versions stay in `pruned` and
  // the next run deletes what is left.
  if (gone.length)
    await db.runTransaction(async (tx) => {
      const now = (await tx.get(ref)).data();
      // Only versions still older than live and not beta, should a release
      // or a rollback have moved a channel meanwhile.
      const still = prunable(now).filter((version) => gone.includes(version));
      tx.set(ref, pruned(now, still));
    });
  const after = (await ref.get()).data();
  // (Only what this run listed, and only what the record no longer has.)
  const listed = new Set([...gone, ...unfinished]);
  for (const version of leftovers(after))
    if (listed.has(version))
      await files.deleteFiles({
        prefix: `games/${storageId(after, version)}/${version}/`,
      });
  log(`Deleted. ${id} now has: ${Object.keys(after.versions).join(", ")}.`);
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await pruneGameVersions(process.argv[2], {
    db: await firestore(),
    files: await storageBucket(),
    apply: process.argv.includes("--apply"),
  });
  process.exit(0);
}
