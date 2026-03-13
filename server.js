require("dotenv").config();
const crypto = require("crypto");
const path = require("path");
const express = require("express");
const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);

const app = express();
const PORT = process.env.PORT || 3000;
const FRONTEND_URL = process.env.FRONTEND_URL || "*";

const fs = require("fs");

// In-memory order store (for free/test checkout)
const orders = new Map();

// Key pool file path
const KEYS_POOL_FILE = path.join(__dirname, "keys-pool.txt");

// Read available keys from keys-pool.txt
function readKeyPool() {
  try {
    const content = fs.readFileSync(KEYS_POOL_FILE, "utf-8");
    return content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
  } catch (err) {
    return [];
  }
}

// Remove a used key from the pool file
function removeKeyFromPool(usedKey) {
  try {
    const content = fs.readFileSync(KEYS_POOL_FILE, "utf-8");
    const lines = content.split("\n");
    let removed = false;
    const updated = lines.filter((line) => {
      if (!removed && line.trim() === usedKey) {
        removed = true;
        return false;
      }
      return true;
    });
    fs.writeFileSync(KEYS_POOL_FILE, updated.join("\n"), "utf-8");
  } catch (err) {
    console.warn("Could not update keys-pool.txt:", err.message);
  }
}

// Take the next available key from the pool, or generate a fallback
function takeKey(productName) {
  const pool = readKeyPool();
  if (pool.length > 0) {
    const key = pool[0];
    removeKeyFromPool(key);
    console.log(`Key from pool: ${key} (${pool.length - 1} remaining)`);
    return key;
  }
  // Fallback: generate a random key
  const prefix = String(productName || "").toLowerCase().includes("legit") ? "FVML" : "FVMR";
  const rand = crypto.randomBytes(10).toString("hex").toUpperCase();
  const key = `${prefix}-${rand.slice(0, 5)}-${rand.slice(5, 10)}-${rand.slice(10, 15)}-${rand.slice(15, 20)}`;
  console.log("Key pool empty — generated fallback key:", key);
  return key;
}

// Static files (must be before JSON body parser for correct order)
app.use(express.static(path.join(__dirname)));

// Allow frontend hosted on another domain (e.g. Netlify) to call this API
app.use((req, res, next) => {
  const requestOrigin = req.get("origin") || "";
  const allowedOrigin = FRONTEND_URL === "*" ? (requestOrigin || "*") : FRONTEND_URL;

  res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.json());

// Free/test checkout — bypasses Stripe, generates KeyAuth keys directly
app.post("/api/free-checkout", async (req, res) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Cart is empty" });
  }

  try {
    const orderId = crypto.randomUUID();
    const product_keys = [];

    for (const item of items) {
      const quantity = Math.max(1, Number(item.quantity) || 1);
      for (let i = 0; i < quantity; i++) {
        const key = takeKey(item.title);
        product_keys.push({ product: item.title, key });
      }
    }

    const order = {
      paid: true,
      amount_total: 0,
      currency: "usd",
      line_items: items.map((item) => ({
        name: item.title,
        quantity: item.quantity || 1,
        amount: 0,
      })),
      product_keys,
      created_at: Date.now(),
    };

    orders.set(orderId, order);
    console.log(`Free order ${orderId} created with ${product_keys.length} key(s)`);

    res.json({ order_id: orderId, product_keys });
  } catch (err) {
    console.error("Free checkout error:", err.message);
    res.status(500).json({ error: err.message || "Failed to generate keys" });
  }
});

// Retrieve order by order_id (for free/test checkout)
app.get("/api/verify-order", (req, res) => {
  const orderId = req.query.order_id;
  if (!orderId) {
    return res.status(400).json({ error: "Missing order_id" });
  }

  const order = orders.get(orderId);
  if (!order) {
    return res.status(404).json({ error: "Order not found" });
  }

  res.json(order);
});

// Stripe Checkout session — creates a payment session and returns the URL
app.post("/api/create-checkout-session", async (req, res) => {
  if (!process.env.STRIPE_SECRET_KEY) {
    return res.status(500).json({
      error: "Stripe is not configured. Set STRIPE_SECRET_KEY in .env",
    });
  }

  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Cart is empty" });
  }

  const originHeader = req.get("origin") || "";
  const refererHeader = req.get("referer") || "";
  let baseUrl = FRONTEND_URL !== "*" ? FRONTEND_URL.replace(/\/$/, "") : `http://localhost:${PORT}`;

  if (/^https?:\/\//i.test(originHeader)) {
    baseUrl = originHeader.replace(/\/$/, "");
  } else if (refererHeader) {
    try {
      const refererOrigin = new URL(refererHeader).origin;
      if (/^https?:\/\//i.test(refererOrigin)) {
        baseUrl = refererOrigin;
      }
    } catch (_) {
      // Keep fallback baseUrl
    }
  }

  try {
    const line_items = items.map((item) => ({
      price_data: {
        currency: "usd",
        product_data: {
          name: item.title,
          description: "GhostCheats — instant download via Discord after payment",
        },
        unit_amount: Math.round(Number(item.price) * 100), // cents
      },
      quantity: item.quantity || 1,
    }));

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items,
      success_url: `${baseUrl}/keys.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/?canceled=true`,
      metadata: {
        source: "ghostcheats-store",
      },
    });

    res.json({ url: session.url });
  } catch (err) {
    console.error("Stripe error:", err.message);
    res.status(500).json({
      error: err.message || "Failed to create checkout session",
    });
  }
});

// Verify a checkout session after redirect (so we can show order details)
app.get("/api/verify-session", async (req, res) => {
  const sessionId = req.query.session_id;
  if (!sessionId || !process.env.STRIPE_SECRET_KEY) {
    return res.status(400).json({ error: "Missing session_id or Stripe not configured" });
  }
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["line_items.data.price.product"],
    });
    if (session.payment_status !== "paid") {
      return res.status(400).json({ error: "Payment not completed" });
    }
    const stripeLineItems = session.line_items?.data || [];
    const line_items = stripeLineItems.map((item) => {
      const name = item.description || item.price?.product?.name || "Item";
      return {
        name,
        quantity: item.quantity,
        amount: item.amount_total / 100,
      };
    });
    const product_keys = buildProductKeys(sessionId, stripeLineItems);

    res.json({
      paid: true,
      amount_total: session.amount_total / 100,
      currency: session.currency,
      line_items,
      product_keys,
    });
  } catch (err) {
    console.error("Verify session error:", err.message);
    res.status(500).json({ error: err.message || "Invalid session" });
  }
});

// Serve index.html for root
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/keys", (req, res) => {
  res.sendFile(path.join(__dirname, "keys.html"));
});

app.listen(PORT, () => {
  console.log(`GhostCheats store running at http://localhost:${PORT}`);
  const poolCount = readKeyPool().length;
  console.log(`Key pool: ${poolCount} key(s) loaded from keys-pool.txt${poolCount === 0 ? " — fallback keys will be generated" : ""}`);
  if (!process.env.STRIPE_SECRET_KEY) {
    console.warn("STRIPE_SECRET_KEY not set — Stripe checkout disabled, free checkout available");
  }
});
