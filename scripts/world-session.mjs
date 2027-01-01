// A one-use proof of a public nickname for one WebSocket. It grants no
// access to Dingn. The browser never receives a Firebase token. Instances
// share only an expiry indexed by a digest, not a player or connection list.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { ApiError, throttle } from "./api.mjs";

export const worldSession = "/api/world/session";
export const worldClaim = "/api/world/claim";
const lifetime = 45_000;
const digest = (connection, nickname, ticket) =>
  createHash("sha256")
    .update(JSON.stringify([connection, nickname, ticket]))
    .digest("hex");

export function validConnection(value) {
  return (
    typeof value === "string" &&
    /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(
      value,
    )
  );
}

// A room server checks a ticket without cookies or browser CORS access.
export function requireRoomRequest(req) {
  const h = req.headers;
  if (req.method !== "POST") throw new ApiError(405, "method-not-allowed");
  if (
    h.origin ||
    h.cookie ||
    h.authorization ||
    h["x-dingn-room"] !== "1" ||
    h["content-type"] !== "application/json"
  )
    throw new ApiError(403, "invalid-request");
  throttle(req);
}

async function reap(db, tickets, now) {
  const stale = await tickets.where("expires", "<=", now).limit(32).get();
  if (!stale.empty) {
    const batch = db.batch();
    for (const doc of stale.docs) batch.delete(doc.ref);
    await batch.commit();
  }
}

export async function issueTicket(db, connection, nickname, now = Date.now()) {
  const ticket = randomBytes(32).toString("base64url");
  const tickets = db.collection("worldNameTickets");
  await tickets
    .doc(digest(connection, nickname, ticket))
    .create({ expires: now + lifetime });
  // Usually redemption deletes the row. Bound the work for abandoned visits.
  if (randomInt(32) === 0) await reap(db, tickets, now).catch(() => {});
  return ticket;
}

export async function redeemTicket(
  db,
  { connection, nickname, ticket },
  now = Date.now,
) {
  if (
    !validConnection(connection) ||
    typeof nickname !== "string" ||
    nickname.length < 2 ||
    [...nickname].length > 24 ||
    typeof ticket !== "string" ||
    !/^[\w-]{43}$/.test(ticket)
  )
    return false;
  const ref = db
    .collection("worldNameTickets")
    .doc(digest(connection, nickname, ticket));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const live = snap.data().expires > now();
    tx.delete(ref);
    return live;
  });
}
