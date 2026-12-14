import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import type { Firestore } from "firebase-admin/firestore";
import type Stripe from "stripe";
import { hasRole } from "./roles.mjs";
import { ApiError, readBody, refresh, throttle } from "./api.mjs";

const origin = "https://assets.dingn.com";
const terms = "world-v1";
const receipt =
  "Immediate delivery requested. Once delivered, you lose your right to cancel. Personal and commercial game use. No redistribution rights.";
type Product = {
  net?: number;
  id: string;
  price: number;
  title: string;
  hash: string;
};
type Catalog = {
  termsVersion: string;
  studio?: Record<string, string>;
  products: Product[];
  sets: { ids: string[]; discount: number }[];
};
type Library = {
  owned: Record<string, { orderId: string; hash: string }>;
  pending?: string;
};
type Order = {
  id: string;
  uid: string;
  products: Product[];
  unitAmount: number;
  expiresAt: number;
  status: string;
  sessionId?: string;
  paymentIntent?: string;
  livePayment?: boolean;
};
type Services = {
  app?: import("firebase-admin/app").App;
  db: Firestore;
  stripe: Stripe | null;
  auth: {
    verifyIdToken(
      token: string,
    ): Promise<{ uid: string; name?: string; email?: string }>;
  };
  worldFile?: (key: string) => Promise<Buffer>;
};
function library(db: Firestore, uid: string) {
  return db.doc("worldLibrary/" + uid);
}
function orders(db: Firestore, id: string) {
  return db.doc("shopOrders/" + id);
}
async function file(deps: Services, key: string) {
  if (deps.worldFile) return deps.worldFile(key);
  const [bytes] = await getStorage(deps.app)
    .bucket("dingn-193716-world-private")
    .file(key)
    .download();
  return bytes;
}
async function catalog(deps: Services): Promise<Catalog> {
  const data: Catalog = JSON.parse((await file(deps, "v1.json")).toString());
  if (
    data.termsVersion !== terms ||
    !data.products.every(
      (p) =>
        /^[a-z]+$/.test(p.id) &&
        Number.isSafeInteger(p.price) &&
        p.price >= 50 &&
        /^[a-f0-9]{64}$/.test(p.hash),
    )
  )
    throw new ApiError(503, "catalog-unavailable");
  return data;
}

function orderTitle(products: Product[]) {
  const names = products.map((p) => p.title).join(", ");
  return (
    "Dingn World · " +
    (names.length <= 110 ? names : products.length + " game assets")
  );
}

export function worldQuote(data: Catalog, ids: string[], owned: string[]) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > data.products.length ||
    ids.some((id) => typeof id !== "string" || owned.includes(id))
  )
    throw new ApiError(409, "refresh-bag");
  const products = data.products.filter((p) => ids.includes(p.id));
  if (products.length !== ids.length) throw new ApiError(400, "invalid-bag");
  const sets = data.sets.filter((s) =>
    s.ids.every((id) => owned.includes(id) || ids.includes(id)),
  );
  let subtotal = 0,
    savings = 0;
  // Round cumulative savings so line prices always sum to the Stripe total.
  const lines = products.map((p) => {
    const before = Math.round(savings / 100);
    subtotal += p.price;
    savings +=
      p.price *
      Math.max(
        0,
        ...sets.filter((s) => s.ids.includes(p.id)).map((s) => s.discount),
      );
    return { ...p, net: p.price - (Math.round(savings / 100) - before) };
  });
  return { products: lines, unitAmount: subtotal - Math.round(savings / 100) };
}

export async function worldCheckout(
  deps: Services,
  uid: string,
  body: { ids: string[]; total: number; accepted: string; immediate: boolean },
) {
  const { db, stripe } = deps;
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET)
    throw new ApiError(503, "checkout-unavailable");
  if (body?.accepted !== terms || body.immediate !== true)
    throw new ApiError(400, "terms-required");
  const data = await catalog(deps);
  const ref = library(db, uid);
  const id = randomUUID(),
    now = Date.now();
  // Serialize checkouts per buyer. Reuse the exact Stripe request on double-clicks.
  const order: Order = await db.runTransaction(async (tx) => {
    const lib = ((await tx.get(ref)).data() as Library) ?? { owned: {} };
    const { products, unitAmount } = worldQuote(
      data,
      body.ids,
      Object.keys(lib.owned),
    );
    if (
      !Number.isSafeInteger(unitAmount) ||
      unitAmount < 50 ||
      unitAmount !== body.total
    )
      throw new ApiError(409, "refresh-bag");
    if (lib.pending) {
      const previous = (await tx.get(orders(db, lib.pending))).data() as Order;
      if (
        previous?.status === "pending" &&
        (previous.sessionId || previous.expiresAt > now)
      ) {
        if (
          previous.unitAmount === unitAmount &&
          previous.products.map((p) => p.hash).join() ===
            products.map((p) => p.hash).join() &&
          previous.expiresAt > now
        )
          return previous;
        throw new ApiError(409, "pending-checkout");
      }
    }
    const title = orderTitle(products);
    const record = {
      id,
      uid,
      products,
      unitAmount,
      game: "dingnworld",
      itemId: "world-" + id,
      name: { en: title, "zh-CN": title },
      kind: "world",
      currency: "usd",
      status: "pending",
      createdAt: now,
      expiresAt: now + 35 * 60 * 1000,
      terms,
      immediateAt: now,
    };
    tx.set(orders(db, id), record);
    tx.set(ref, { owned: lib.owned, pending: id });
    return record;
  });
  const metadata = { kind: "world", orderId: order.id, uid };
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      client_reference_id: uid,
      metadata,
      payment_intent_data: { metadata, description: "Dingn World. " + receipt },
      custom_text: { submit: { message: receipt } },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: order.unitAmount,
            product_data: {
              name: orderTitle(order.products),
            },
          },
        },
      ],
      expires_at: Math.floor(order.expiresAt / 1000),
      success_url: origin + "/?purchase=pending",
      cancel_url: origin + "/?purchase=cancelled",
    },
    { idempotencyKey: "dingn-world-" + order.id },
  );
  if (!session.url?.startsWith("https://checkout.stripe.com/"))
    throw new ApiError(502, "checkout-failed");
  await orders(db, order.id).update({ sessionId: session.id });
  return { url: session.url, orderId: order.id };
}

// Called only by the existing signed Stripe webhook, after retrieving the event's session or intent.
export async function fulfillWorld(
  db: Firestore,
  metadata: Stripe.Metadata,
  {
    paid,
    revoke,
    session,
    intent,
  }: {
    paid: boolean;
    revoke: boolean;
    session?: Stripe.Checkout.Session;
    intent?: Stripe.PaymentIntent;
  },
) {
  const ref = orders(db, metadata.orderId);
  await db.runTransaction(async (tx) => {
    const order = (await tx.get(ref)).data() as
      (Order & { kind: string }) | undefined;
    if (
      !order ||
      order.kind !== "world" ||
      order.uid !== metadata.uid ||
      order.status === "revoked"
    )
      return;
    const libRef = library(db, order.uid);
    const lib = (await tx.get(libRef)).data() as Library;
    if (revoke) {
      if (!intent || (order.paymentIntent && order.paymentIntent !== intent.id))
        return;
      for (const p of order.products)
        if (lib.owned[p.id]?.orderId === order.id) delete lib.owned[p.id];
      tx.update(ref, { status: "revoked", paymentIntent: intent.id });
    } else {
      if (
        !session ||
        session.client_reference_id !== order.uid ||
        (order.sessionId && session.id !== order.sessionId) ||
        order.status !== "pending"
      )
        return;
      if (paid) {
        const lines = session.line_items?.data;
        if (
          session.payment_status !== "paid" ||
          session.currency !== "usd" ||
          session.amount_total !== order.unitAmount ||
          lines?.length !== 1 ||
          lines[0].quantity !== 1 ||
          lines[0].price?.unit_amount !== order.unitAmount ||
          typeof session.payment_intent !== "string"
        )
          throw new ApiError(400, "payment-mismatch");
        for (const p of order.products)
          lib.owned[p.id] = { orderId: order.id, hash: p.hash };
        tx.update(ref, {
          status: "owned",
          livePayment: session.livemode === true,
          paymentIntent: session.payment_intent,
        });
      } else tx.update(ref, { status: "expired" });
    }
    if (lib.pending === order.id) delete lib.pending;
    tx.set(libRef, lib);
  });
}

// A developer role alone is self-service and must never unlock the catalog.
async function studioMember(db: Firestore, claims: { uid: string }) {
  if (
    hasRole(claims, "tester") ||
    !(hasRole(claims, "administrator") || hasRole(claims, "developer"))
  )
    return false;
  return (
    (await db.doc("worldStudio/" + claims.uid).get()).data()?.internalGames ===
    true
  );
}

export async function worldDownload(
  deps: Services,
  uid: string,
  id: string,
  original = false,
  studio = false,
) {
  if (typeof id !== "string" || !/^[a-z]+$/.test(id))
    throw new ApiError(400, "invalid-asset");
  if (studio && !original) {
    const internal = (await catalog(deps)).studio;
    if (!internal || !Object.hasOwn(internal, id))
      throw new ApiError(404, "invalid-asset");
    return verifiedArchive(deps, internal[id]);
  }
  const lib = (await library(deps.db, uid).get()).data() as Library | undefined;
  if (!lib || !Object.hasOwn(lib.owned, id))
    throw new ApiError(403, "purchase-required");
  const purchased = lib.owned[id].hash;
  const hash = original
    ? purchased
    : ((await catalog(deps)).products.find((p) => p.id === id)?.hash ??
      purchased);
  return verifiedArchive(deps, hash);
}
async function verifiedArchive(deps: Services, hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash))
    throw new ApiError(503, "download-unavailable");
  const bytes = await file(deps, hash + ".zip");
  if (createHash("sha256").update(bytes).digest("hex") !== hash)
    throw new ApiError(503, "download-unavailable");
  return bytes;
}

// Only expose a receipt for a live order verified by Stripe and still owned
// by the signed-in buyer. Never use the return URL as proof of payment.
export async function worldReceipt(
  db: Firestore,
  uid: string,
  lib: Library | undefined,
  id: unknown,
) {
  if (
    typeof id !== "string" ||
    !/^[a-f0-9-]{36}$/.test(id) ||
    !Object.values(lib?.owned ?? {}).some((p) => p.orderId === id)
  )
    return;
  const order = (await orders(db, id).get()).data() as
    (Order & { kind: string }) | undefined;
  if (
    order?.uid !== uid ||
    order.kind !== "world" ||
    order.status !== "owned" ||
    !order.livePayment ||
    order.products.some(
      (p) => lib?.owned[p.id]?.orderId !== id || !Number.isSafeInteger(p.net),
    )
  )
    return;
  return {
    id,
    total: order.unitAmount,
    lines: order.products.map((p) => ({
      id: p.id,
      price: p.price,
      net: p.net,
    })),
  };
}

export async function worldStore(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  services: () => Promise<Services>,
) {
  res.setHeader("Vary", "Origin");
  const action = path.slice("/api/billing/world/".length);
  if (
    req.headers.origin !== origin ||
    !["me", "checkout", "download", "cancel"].includes(action)
  )
    throw new ApiError(403, "invalid-origin");
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "POST");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-Dingn-Request",
    );
    res.writeHead(204).end();
    return;
  }
  if (
    req.method !== "POST" ||
    req.headers["x-dingn-request"] !== "1" ||
    !req.headers["content-type"]?.startsWith("application/json")
  )
    throw new ApiError(403, "invalid-origin");
  const body = await readBody(req);
  const token = await refresh(req, res),
    deps = await services();
  const claims = await deps.auth.verifyIdToken(token);
  const { uid, name, email } = claims;
  const studio = await studioMember(deps.db, claims);
  if (action === "me") {
    const ref = library(deps.db, uid);
    let lib = (await ref.get()).data() as Library | undefined;
    // Catch up a delayed webhook from Stripe itself, never from the browser return URL.
    if (lib?.pending && deps.stripe) {
      const order = (await orders(deps.db, lib.pending).get()).data() as Order;
      if (order?.uid === uid && order.sessionId && order.status === "pending") {
        const session = await deps.stripe.checkout.sessions.retrieve(
          order.sessionId,
          { expand: ["line_items"] },
        );
        if (
          session.mode === "payment" &&
          session.metadata?.orderId === order.id &&
          (session.status === "expired" || session.payment_status === "paid")
        ) {
          await fulfillWorld(deps.db, session.metadata, {
            paid: session.payment_status === "paid",
            revoke: false,
            session,
          });
          lib = (await ref.get()).data() as Library | undefined;
        }
      }
    }
    res.end(
      JSON.stringify({
        name: name || email || "Dingn account",
        studio,
        owned: studio
          ? Object.keys((await catalog(deps)).studio ?? {})
          : Object.keys(lib?.owned ?? {}),
        pending: !!lib?.pending,
        receipt: studio
          ? undefined
          : await worldReceipt(deps.db, uid, lib, body?.orderId),
        checkout:
          !studio && !!(deps.stripe && process.env.STRIPE_WEBHOOK_SECRET),
        testMode: /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? ""),
      }),
    );
    return;
  }
  throttle(req);
  if (action === "checkout") {
    if (studio) throw new ApiError(409, "studio-included");
    res.end(JSON.stringify(await worldCheckout(deps, uid, body)));
    return;
  }
  if (action === "cancel") {
    const lib = (await library(deps.db, uid).get()).data() as
      Library | undefined;
    if (lib?.pending && deps.stripe) {
      const order = (await orders(deps.db, lib.pending).get()).data() as Order;
      if (order?.uid === uid && order.status === "pending" && order.sessionId) {
        const session = await deps.stripe.checkout.sessions.expire(
          order.sessionId,
        );
        if (
          session.status === "expired" &&
          session.metadata?.orderId === order.id
        )
          await fulfillWorld(deps.db, session.metadata, {
            paid: false,
            revoke: false,
            session,
          });
      }
    }
    res.end("{}");
    return;
  }
  const zip = await worldDownload(
    deps,
    uid,
    body?.id,
    body?.original === true,
    studio,
  );
  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="dingn-' + body.id + '.zip"',
  );
  res.end(zip);
}
