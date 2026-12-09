require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PI_API_URL = (process.env.PI_API_URL || "https://api.minepi.com").replace(/\/$/, "");
const PUBLIC_DIR = path.join(__dirname, "public");

app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));

app.get("/validation-key.txt", (_req, res) => {
  res.type("text/plain").send("776f603477d14aeff5eec279ad0010cbe6ed1c97b544fb55e08e062d9af3d6b12f721d6a8aa9861a4e243fbf78bca260cee04a1beae6490fb7e4ad2c47d5c4d6");
});app.get(["/privacy", "/privacy.html"], (_req, res) => res.type("text/plain").send("Privacy Policy - RaPid: We only use your Pi username and payment ID to process Pi Network transactions. GPS is only used locally on your device. We never sell personal data."));
app.get(["/terms", "/terms.html"], (_req, res) => res.type("text/plain").send("Terms of Service - RaPid: Use RaPid for legitimate taxi bookings, roadside assistance, and auto directory listings within Pi Network. Always call local emergency services first in life-threatening situations."));


let businesses = [];

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, hasApiKey: Boolean(process.env.PI_API_KEY) });
});

app.get("/api/businesses", (_req, res) => {
  res.json({ businesses });
});

app.post("/api/businesses", (req, res) => {
  const { name, category, address, lat, lng, piUsername, phone } = req.body || {};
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
  };
  businesses.push(entry);
  res.status(201).json({ business: entry });
});

app.post("/api/taxi/quote", (req, res) => {
  const fare = 5;
  res.json({ distanceKm: 4.2, durationMin: 9, farePi: fare, approximate: true });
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
  const { paymentId, txid } = req.body || {};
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
    res.json({ ok: true, payment: data });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.use(express.static(PUBLIC_DIR));

app.get("*", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`RaPid listening on ${PORT}`));
}

module.exports = app;
