require("dotenv").config();

const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
app.get('/validation-key.txt', (req, res) => res.type('text/plain').send('aa97056234e418caefd5b2a3cd1fadc469f4af6c1378521f6ce8ffa5094c6e9a02fa64744d52c8f8a3b2f08d46b5f6bf73b527f50e0f8ea7d5e47357127c88d'.trim()));
const PORT = Number(process.env.PORT) || 3000;
const PI_API_URL = (process.env.PI_API_URL || "https://api.minepi.com").replace(/\/$/, "");
const DATA_DIR = path.join(__dirname, "data");
const BUSINESS_FILE = path.join(DATA_DIR, "businesses.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const LEGAL_DIR = path.join(__dirname, "legal");

const CATEGORIES = new Set(["garage", "tires", "parts"]);
const MAX_BUSINESSES = 500;

app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));

const hits = new Map();
app.use("/api", (req, res, next) => {
  const now = Date.now();
  const recent = (hits.get(req.ip) || []).filter((stamp) => now - stamp < 60_000);
  if (recent.length >= 40) {
    return res.status(429).json({ error: "Too many requests. Try again in a minute." });
  }
  recent.push(now);
  hits.set(req.ip, recent);
  next();
});

function sendError(res, error) {
  const status = Number(error.status) || 500;
  const body = { error: error.message || "Request failed." };
  if (error.details && status < 500) body.details = error.details;
  res.status(status).json(body);
}

function requirePaymentId(value) {
  const paymentId = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(paymentId)) {
    const error = new Error("A valid paymentId is required.");
    error.status = 400;
    throw error;
  }
  return paymentId;
}

async function piFetch(apiPath, options = {}) {
  const key = process.env.PI_API_KEY;
  if (!key) {
    const error = new Error("PI_API_KEY is not configured on the server.");
    error.status = 503;
    throw error;
  }
  const response = await fetch(`${PI_API_URL}${apiPath}`, {
    method: options.method || "GET",
    headers: {
      Authorization: `Key ${key}`,
      "Content-Type": "application/json",
    },
    body: options.body,
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text.slice(0, 300) };
    }
  }
  if (!response.ok) {
    const error = new Error(
      (payload && (payload.error || payload.message)) || `Pi API returned ${response.status}.`
    );
    error.status = response.status >= 400 && response.status < 500 ? response.status : 502;
    error.details = payload;
    throw error;
  }
  return payload;
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "rapid",
    piApi: PI_API_URL,
    piConfigured: Boolean(process.env.PI_API_KEY),
    sandbox: true,
  });
});

app.post("/api/payments/approve", async (req, res) => {
  try {
    const paymentId = requirePaymentId(req.body && req.body.paymentId);
    const payment = await piFetch(`/v2/payments/${paymentId}`);
    const amount = Number(payment && payment.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 500) {
      return res.status(400).json({ error: "Payment amount is outside RaPid limits (0–500 Pi)." });
    }
    if (payment.status && payment.status.developer_approved) {
      return res.json({ ok: true, alreadyApproved: true, payment });
    }
    const approved = await piFetch(`/v2/payments/${paymentId}/approve`, {
      method: "POST",
      body: "{}",
    });
    res.json({ ok: true, payment: approved });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/payments/complete", async (req, res) => {
  try {
    const paymentId = requirePaymentId(req.body && req.body.paymentId);
    const txid = String((req.body && req.body.txid) || "").trim();
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(txid)) {
      return res.status(400).json({ error: "A valid txid is required." });
    }
    const completed = await piFetch(`/v2/payments/${paymentId}/complete`, {
      method: "POST",
      body: JSON.stringify({ txid }),
    });
    res.json({ ok: true, payment: completed });
  } catch (error) {
    sendError(res, error);
  }
});

function readBusinesses() {
  try {
    const parsed = JSON.parse(fs.readFileSync(BUSINESS_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function writeBusinesses(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temporary = `${BUSINESS_FILE}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(list, null, 2));
  fs.renameSync(temporary, BUSINESS_FILE);
}

let writeChain = Promise.resolve();
function withBusinessFile(work) {
  const run = writeChain.then(work, work);
  writeChain = run.then(
    () => {},
    () => {}
  );
  return run;
}

function cleanText(value, max) {
  return String(value || "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim()
    .slice(0, max);
}

app.get("/api/businesses", async (_req, res) => {
  try {
    const businesses = await withBusinessFile(async () => readBusinesses());
    res.json({ businesses });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/api/businesses", async (req, res) => {
  try {
    const body = req.body || {};
    const name = cleanText(body.name, 80);
    const category = String(body.category || "");
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const address = cleanText(body.address, 160);
    const piUsername = cleanText(body.piUsername, 40).replace(/^@/, "");
    const note = cleanText(body.note, 200);

    if (name.length < 2) {
      return res.status(400).json({ error: "Enter the business name." });
    }
    if (!CATEGORIES.has(category)) {
      return res.status(400).json({ error: "Choose a garage, tire center, or auto-parts store." });
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ error: "A live GPS fix is required to pin the business." });
    }
    if (piUsername && !/^[A-Za-z0-9_.-]{2,40}$/.test(piUsername)) {
      return res.status(400).json({ error: "Pi username looks invalid." });
    }

    const created = await withBusinessFile(async () => {
      const businesses = readBusinesses();
      if (businesses.length >= MAX_BUSINESSES) {
        const error = new Error("The radar is full. Try again later.");
        error.status = 429;
        throw error;
      }
      const business = {
        id: `biz_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        name,
        category,
        lat,
        lng,
        address,
        piUsername,
        note,
        acceptsPi: true,
        createdAt: new Date().toISOString(),
      };
      businesses.push(business);
      writeBusinesses(businesses);
      return business;
    });

    res.status(201).json({ business: created });
  } catch (error) {
    sendError(res, error);
  }
});

const geoCache = new Map();

async function geocode(query) {
  const key = query.trim().toLowerCase();
  const cached = geoCache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.value;

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("q", query.trim());
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "RaPid/1.0 (Pi roadside app)",
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const error = new Error("Location lookup failed.");
    error.status = 502;
    throw error;
  }
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const value = {
    lat: Number(rows[0].lat),
    lng: Number(rows[0].lon),
    label: String(rows[0].display_name || query).slice(0, 180),
  };
  if (!Number.isFinite(value.lat) || !Number.isFinite(value.lng)) return null;
  geoCache.set(key, { at: Date.now(), value });
  return value;
}

function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function drivingLeg(origin, destination) {
  const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=false`;
  const response = await fetch(url, {
    headers: { "User-Agent": "RaPid/1.0" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  const data = await response.json();
  const route = data && data.routes && data.routes[0];
  if (!route || !Number.isFinite(route.distance)) return null;
  return {
    distanceKm: route.distance / 1000,
    durationMin: Number.isFinite(route.duration) ? route.duration / 60 : null,
  };
}

function fareFromKm(km) {
  return Math.round(Math.max(2, 1.75 + km * 0.38) * 100) / 100;
}

app.post("/api/taxi/quote", async (req, res) => {
  try {
    const body = req.body || {};
    const pickupText = cleanText(body.pickup, 180);
    const destinationText = cleanText(body.destination, 180);
    const pickupLat = Number(body.pickupLat);
    const pickupLng = Number(body.pickupLng);
    const hasGpsPickup = Number.isFinite(pickupLat) && Number.isFinite(pickupLng);

    if (destinationText.length < 2 || (pickupText.length < 2 && !hasGpsPickup)) {
      return res.status(400).json({ error: "Enter a pickup and a destination." });
    }

    const pickup = hasGpsPickup
      ? { lat: pickupLat, lng: pickupLng, label: pickupText || "My location" }
      : await geocode(pickupText);
    const destination = await geocode(destinationText);
    if (!pickup || !destination) {
      return res.status(404).json({ error: "Could not find one of those places. Try a fuller address." });
    }

    let approximate = false;
    let distanceKm;
    let durationMin = null;
    try {
      const leg = await drivingLeg(pickup, destination);
      if (leg) {
        distanceKm = leg.distanceKm;
        durationMin = leg.durationMin;
      }
    } catch {
      approximate = true;
    }
    if (!Number.isFinite(distanceKm)) {
      distanceKm = haversineKm(pickup, destination) * 1.35;
      approximate = true;
    }
    if (distanceKm < 0.2) distanceKm = 0.2;

    res.json({
      farePi: fareFromKm(distanceKm),
      distanceKm: Math.round(distanceKm * 10) / 10,
      durationMin: durationMin == null ? null : Math.max(1, Math.round(durationMin)),
      approximate,
      pickupLabel: pickup.label,
      destinationLabel: destination.label,
    });
  } catch (error) {
    sendError(res, error);
  }
});

function sendLegal(res, title, fileName) {
  const body = fs.readFileSync(path.join(LEGAL_DIR, fileName), "utf8");
  res.type("html").send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#0a0a0f">
  <title>${title} · RaPid</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;700&family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/app.css">
</head>
<body class="legal-page">
  <header class="legal-top">
    <a class="legal-back" href="/">← RaPid</a>
    <p class="eyebrow">Pi Network</p>
  </header>
  <article class="legal-copy">${body}</article>
</body>
</html>`);
}

app.get("/privacy", (_req, res) => sendLegal(res, "Privacy Policy", "privacy.html"));
app.get("/terms", (_req, res) => sendLegal(res, "Terms of Service", "terms.html"));
app.get("/legal/:name", (req, res) => {
  if (!["privacy.html", "terms.html"].includes(req.params.name)) {
    return res.status(404).json({ error: "Not found." });
  }
  res.sendFile(path.join(LEGAL_DIR, req.params.name));
});

app.use(express.static(PUBLIC_DIR));

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found." });
});

app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error && error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON." });
  }
  res.status(500).json({ error: "Unexpected server error." });
});

app.listen(PORT, () => {
  console.log(`RaPid listening on http://localhost:${PORT}`);
  console.log(`Pi Platform API: ${PI_API_URL}`);
  if (!process.env.PI_API_KEY) {
    console.warn("PI_API_KEY is empty. Copy .env.example to .env and add a sandbox key before payments can complete.");
  }
});
module.exports = app;
