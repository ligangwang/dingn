import { currentId, driveId } from "../data/drive.mjs";
// Keep the iframe sandbox intact. Only a local, user-initiated video save
// is supported. Never use a game-supplied URL or filename in the host.
export async function driveVideoType(gameId: string, file: unknown) {
  if (
    currentId(gameId) !== driveId ||
    !(file instanceof Blob) ||
    file.size < 16 ||
    file.size > 384 * 1024 * 1024
  )
    return null;
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (
    file.type === "video/webm" &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  )
    return "webm";
  if (
    file.type === "video/mp4" &&
    String.fromCharCode(...bytes.slice(4, 8)) === "ftyp"
  )
    return "mp4";
  return null;
}

let nextSave = 0;
export async function saveDriveVideo(gameId: string, file: unknown) {
  if (
    !(file instanceof Blob) ||
    !navigator.userActivation?.isActive ||
    document.hidden
  )
    throw Error("An active player is required");
  const extension = await driveVideoType(gameId, file);
  if (
    !extension ||
    performance.now() < nextSave ||
    !navigator.userActivation.isActive
  )
    throw Error("Video save unavailable");
  nextSave = performance.now() + 5000;
  const link = document.createElement("a");
  const url = URL.createObjectURL(
    file.slice(0, file.size, "video/" + extension),
  );
  link.href = url;
  link.download = "Dingn-Drive-" + Date.now() + "." + extension;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
