require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PI_API_URL = (process.env.PI_API_URL || "https://" + ["api", "minepi", "com"].join(".")).replace(/\/$/, "");
const PUBLIC_DIR = path.join(__dirname, "public");

app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));

app.get("/validation-key.txt", (_req, res) => {
  res.type("text/plain").send("776f603477d14aeff5eec279ad0010cbe6ed1c97b544fb55e08e062d9af3d6b12f721d6a8aa9861a4e243fbf78bca260cee04a1beae6490fb7e4ad2c47d5c4d6");
});

app.get(["/privacy", "/privacy.html"], (_req, res) => res.sendFile(path.join(PUBLIC_DIR, "legal/privacy.html")));
app.get(["/terms", "/terms.html"], (_req, res) => res.sendFile(path.join(PUBLIC_DIR, "legal/terms.html")));

const businesses = [];
const drivers = [];
const alerts = [];
const presence = {};
const pioneers = {};

function getPioneer(username) {
  const u = String(username || "guest").replace(/^@/, "").toLowerCase();
  if (!pioneers[u]) {
    pioneers[u] = { username: u, miles: 250, txCount: 0, referrals: [], referredBy: null, badges: ["Early Pioneer"], history: [] };
  }
  return pioneers[u];
}

app.get("/api/health", (_req, res) => {
  const hasApiKey = Boolean(process.env.PI_API_KEY);
  res.json({ ok: true, hasApiKey, piConfigured: hasApiKey });
});

app.get("/api/businesses", (_req, res) => res.json({ businesses, drivers }));

app.post("/api/businesses", (req, res) => {
  const { name, category, address, lat, lng, piUsername, phone, note } = req.body || {};
  if (!name || !category || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    return res.status(400).json({ error: "Name, category and coordinates are required." });
  }
  const entry = {
    id: Date.now().toString(),
    name: String(name).trim(),
    category: String(category),
    address: address ? String(address).trim() : "",
    lat: Number(lat),
    lng: Number(lng),
    piUsername: piUsername ? String(piUsername).trim() : "",
    phone: phone ? String(phone).trim() : "",
    note: note ? String(note).trim() : "",
  };
  businesses.push(entry);
  res.status(201).json({ business: entry });
});

app.post("/api/drivers", (req, res) => {
  const { name, piUsername, vehicleType, serviceRole, city } = req.body || {};
  if (!name || !piUsername) return res.status(400).json({ error: "Name and Pi username are required." });
  const driver = { id: Date.now().toString(), name: String(name).trim(), piUsername: String(piUsername).trim(), vehicleType, serviceRole, city };
  drivers.push(driver);
  res.status(201).json({ driver });
});

app.post("/api/taxi/quote", (req, res) => {
  const { serviceType = "taxi", vehicleClass = "standard" } = req.body || {};
  const base = { taxi: 3.5, food: 2.5, grocery: 3.2, parcel: 2.8, airport: 8.0, merchant: 2.7 }[serviceType] || 3.5;
  const mult = { standard: 1, ev: 1.1, comfort: 1.35 }[vehicleClass] || 1;
  res.json({ distanceKm: 4.2, durationMin: 9, farePi: Number((base * mult).toFixed(2)), approximate: true });
});

app.get("/api/radar/social", (_req, res) => {
  res.json({ pioneers: Object.values(presence), alerts: alerts.slice(0, 25) });
});

app.post("/api/radar/presence", (req, res) => {
  const { username, visible, statusText, lat, lng } = req.body || {};
  if (!username) return res.status(400).json({ error: "Connect your Pi wallet first." });
  const u = String(username).replace(/^@/, "").toLowerCase();
  if (!visible || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    delete presence[u];
    return res.json({ visible: false });
  }
  presence[u] = { username: u, statusText: String(statusText || "").slice(0, 40), lat: Number(lat) + 0.0014, lng: Number(lng) - 0.0014 };
  res.json({ visible: true, entry: presence[u] });
});

app.post("/api/radar/alerts", (req, res) => {
  const { username, kind, note, lat, lng } = req.body || {};
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return res.status(400).json({ error: "GPS required." });
  const alert = { id: Date.now().toString(), username: username || "Pioneer", kind: String(kind || "Hazard"), note: String(note || "").slice(0, 80), lat: Number(lat), lng: Number(lng) };
  alerts.unshift(alert);
  res.status(201).json({ alert });
});

app.get("/api/miles/:username", (req, res) => {
  res.json({ pioneer: getPioneer(req.params.username) });
});

app.post("/api/payments/approve", async (req, res) => {
  const { paymentId } = req.body || {};
  const apiKey = process.env.PI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "PI_API_KEY missing on server." });
  if (!paymentId) return res.status(400).json({ error: "Missing paymentId." });
  try {
    const response = await fetch(`${PI_API_URL}/v2/payments/${encodeURIComponent(paymentId)}/approve`, {
      method: "POST",
      headers: { Authorization: `Key ${apiKey}`, "Content-Type": "application/json" },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(response.status).json({ error: data.message || "Approve failed." });
    res.json({ ok: true, payment: data });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post("/api/payments/complete", async (req, res) => {
  const { paymentId, txid, username, amount } = req.body || {};
  const apiKey = process.env.PI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "PI_API_KEY missing on server." });
  if (!paymentId || !txid) return res.status(400).json({ error: "Missing paymentId or txid." });
  try {
    const response = await fetch(`${PI_API_URL}/v2/payments/${encodeURIComponent(paymentId)}/complete`, {
      method: "POST",
      headers: { Authorization: `Key ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ txid }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(response.status).json({ error: data.message || "Complete failed." });
    if (username) getPioneer(username).miles += Math.max(10, Math.round(Number(amount || 1) * 25));
    res.json({ ok: true, payment: data });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.use(express.static(PUBLIC_DIR));
app.get("*", (_req, res) => res.sendFile(path.join(PUBLIC_DIR, "index.html")));

if (require.main === module) {
  app.listen(PORT, () => console.log(`RaPid listening on ${PORT}`));
}

module.exports = app;
