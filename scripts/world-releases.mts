// Only the release service sees Dingn keys. The asset host reads approved objects anonymously.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { ApiError, readBody, throttle } from "./api.mjs";
import {
  keyClaims,
  adminKeyClaims,
  hasUploadKey,
  hasAdminKey,
} from "./upload-keys.mjs";
import { firebaseAuth } from "./games-admin.mjs";
import { hasRole } from "./roles.mjs";
import { compareVersions } from "./game-registry.mjs";
import { updateDoc, getDoc } from "./platform-store.mjs";
import { storageBucket } from "./developer-games.mjs";

export const worldRoutes = ["/api/world/upload", "/api/admin/world/approve"];
const digest = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");
type Release = { version: string; sha256: string };
type Candidate = Release & { source: string; uploadedBy: string };
type Channel = { live: string; versions: Record<string, string> };
type Store = {
  read(): Promise<{ channel: Channel; generation: number | string }>;
  saveModule(artifact: Candidate): Promise<void>;
  saveIndex(index: Channel, generation: number | string): Promise<void>;
};
const codeOf = (error: unknown) => Number((error as { code?: unknown })?.code);
async function approvedStore(): Promise<Store> {
  const bucket = await storageBucket();
  const index = bucket.file("world/people/v1.json");
  return {
    async read() {
      try {
        const [meta] = await index.getMetadata();
        const [data] = await bucket
          .file(index.name, { generation: meta.generation })
          .download();
        return {
          channel: JSON.parse(data.toString("utf8")),
          generation: meta.generation!,
        };
      } catch (error) {
        if (codeOf(error) !== 404) throw error;
        return { channel: { live: "1.1.0", versions: {} }, generation: 0 };
      }
    },
    async saveModule({ sha256, source }) {
      const file = bucket.file("world/people/" + sha256 + ".js");
      try {
        await file.save(source, {
          resumable: false,
          contentType: "text/javascript",
          metadata: { cacheControl: "public, max-age=31536000, immutable" },
          preconditionOpts: { ifGenerationMatch: 0 },
        });
      } catch (error) {
        if (codeOf(error) !== 412) throw error;
        const [stored] = await file.download();
        if (digest(stored) !== sha256)
          throw new ApiError(409, "content-mismatch");
      }
    },
    async saveIndex(channel, generation) {
      await index.save(JSON.stringify(channel), {
        resumable: false,
        contentType: "application/json",
        metadata: { cacheControl: "no-store" },
        preconditionOpts: { ifGenerationMatch: generation },
      });
    },
  };
}

export async function promote(candidate: Candidate, store: Store) {
  const { version, sha256 } = candidate;
  const { channel, generation } = await store.read();
  const previous = channel.versions[version];
  if (previous && previous !== sha256)
    throw new ApiError(409, "version-exists");
  if (compareVersions(version, channel.live) < 0)
    throw new ApiError(409, "superseded");
  if (previous === sha256 && channel.live === version) return;
  await store.saveModule(candidate);
  try {
    await store.saveIndex(
      { live: version, versions: { ...channel.versions, [version]: sha256 } },
      generation,
    );
  } catch (error) {
    if (codeOf(error) === 412) throw new ApiError(409, "channel-changed");
    throw error;
  }
}

export async function handleWorld(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  users?: unknown,
  store?: Store,
) {
  function send(status: number, result: unknown) {
    res
      .writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .end(JSON.stringify(result));
  }
  try {
    if (req.method !== "POST") throw new ApiError(405, "method-not-allowed");
    throttle(req);
    const upload = path === worldRoutes[0];
    if (!upload && path !== worldRoutes[1])
      throw new ApiError(404, "not-found");
    if (!(upload ? hasUploadKey(req) : hasAdminKey(req)))
      throw new ApiError(
        401,
        upload ? "upload-key-required" : "review-key-required",
      );
    const account = await (upload ? keyClaims : adminKeyClaims)(
      req,
      users ?? (await firebaseAuth()),
    );
    if (
      upload &&
      !hasRole(account, "developer") &&
      !hasRole(account, "administrator")
    )
      throw new ApiError(403, "developer-required");
    const { module, version, sha256, source, uploadedBy } = await readBody(req);
    if (
      module !== "people" ||
      typeof version !== "string" ||
      !/^1\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/.test(version) ||
      typeof sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(sha256)
    )
      throw new ApiError(400, "invalid-release");
    // Preserve the immutable initial releases that predate key-based publishing.
    if (
      compareVersions(version, "1.1.0") < 0 ||
      (version === "1.1.0" &&
        sha256 !==
          "095edad298e4e579ef3451b5ff5fabbc1465a1faee628c6478ce1febc42473cb")
    )
      throw new ApiError(409, "reserved-version");
    if (upload) {
      if (
        typeof source !== "string" ||
        digest(source) !== sha256 ||
        !source.includes('export const version = "' + version + '";') ||
        !source.includes("export const api = 1;") ||
        !source.includes("export function createPeople(")
      )
        throw new ApiError(400, "invalid-module");
      // One private candidate per uploader. The review key must name its exact bytes.
      const candidate = {
        version,
        sha256,
        uploadedBy: account.uid,
        source,
        uploadedAt: new Date().toISOString(),
      };
      await updateDoc("worldCandidates", account.uid, () => candidate);
      return send(200, { version, sha256, uploadedBy: account.uid });
    }
    if (
      typeof uploadedBy !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(uploadedBy)
    )
      throw new ApiError(400, "invalid-uploader");
    const candidate = await getDoc("worldCandidates", uploadedBy);
    if (
      candidate?.version !== version ||
      candidate.sha256 !== sha256 ||
      digest(candidate.source) !== sha256
    )
      throw new ApiError(409, "candidate-changed");
    await promote(candidate, store ?? (await approvedStore()));
    await updateDoc(
      "worldApprovals",
      "people-" + version,
      (old: unknown) =>
        old ?? {
          version,
          sha256,
          uploadedBy,
          approvedBy: account.uid,
          approvedAt: new Date().toISOString(),
        },
    );
    send(200, { live: version, sha256 });
  } catch (error) {
    if (error instanceof ApiError)
      return send(error.status, { error: error.message });
    console.error("world release failed", codeOf(error));
    send(503, { error: "unavailable" });
  }
}
