require("dotenv").config();
const express = require("express");
const path = require("path");
const db = require("./db");
const {
  SERVICE_CONFIG,
  SOS_CATALOG,
  CARE_CATALOG,
  getPiUsdtRate,
  calculateQuote,
} = require("./lib/pricing");
const {
  normalizeUsername,
  computeTier,
  ensurePioneer,
  addBadge,
  awardMiles,
  getPioneerProfile,
  claimReferral,
  redeemReward,
} = require("./lib/pioneers");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PI_API_URL = (process.env.PI_API_URL || "https://api.minepi.com").replace(/\/$/, "");
const PUBLIC_DIR = path.join(__dirname, "public");
const VALIDATION_KEY =
  "776f603477d14aeff5eec279ad0010cbe6ed1c97b544fb55e08e062d9af3d6b12f721d6a8aa9861a4e243fbf78bca260cee04a1beae6490fb7e4ad2c47d5c4d6";

const VALID_CATEGORIES = new Set([
  "garage",
  "tires",
  "parts",
  "food",
  "supermarket",
  "carwash",
  "ev",
  "rental",
]);

app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

function requireApiKey() {
  const apiKey = (process.env.PI_API_KEY || "").trim();
  if (!apiKey) {
    const err = new Error("PI_API_KEY is not configured on the server.");
    err.status = 503;
    throw err;
  }
  return apiKey;
}

async function callPiApi(endpoint, method = "GET", body = null) {
  const apiKey = requireApiKey();
  const options = {
    method,
    headers: {
      Authorization: `Key ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(10000),
  };
  if (body !== null) options.body = JSON.stringify(body);
  const response = await fetch(`${PI_API_URL}${endpoint}`, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = data.message || data.error || `HTTP ${response.status}`;
    console.error(`[Pi API] ${method} ${endpoint} -> ${response.status}:`, data);
    const err = new Error(`Pi API (${response.status}): ${reason}`);
    err.status = response.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function assignDriverForRide(client, serviceType, vehicleClass) {
  const roleMatches = {
    taxi: ["Taxi & Delivery", "Taxi Rides Only"],
    airport: ["Taxi & Delivery", "Taxi Rides Only"],
    food: ["Taxi & Delivery", "Food & Grocery Delivery"],
    grocery: ["Taxi & Delivery", "Food & Grocery Delivery"],
    parcel: ["Taxi & Delivery", "Urgent Parts Courier"],
    merchant: ["Taxi & Delivery", "Urgent Parts Courier"],
  };
  const preferredRoles = roleMatches[serviceType] || ["Taxi & Delivery"];
  const vehicleHint =
    vehicleClass === "ev"
      ? "%Electric%"
      : vehicleClass === "comfort"
      ? "%Comfort%"
      : "%";

  const res = await client.query(
    `SELECT id, name, pi_username, vehicle_type, service_role, city
     FROM drivers
     WHERE active = TRUE
     ORDER BY
       (CASE WHEN service_role = ANY($1::text[]) THEN 0 ELSE 1 END),
       (CASE WHEN vehicle_type ILIKE $2 THEN 0 ELSE 1 END),
       assigned_count ASC,
       created_at ASC
     LIMIT 1`,
    [preferredRoles, vehicleHint]
  );

  if (!res.rows.length) return null;
  const driver = res.rows[0];
  await client.query(
    `UPDATE drivers SET assigned_count = assigned_count + 1 WHERE id = $1`,
    [driver.id]
  );
  return {
    id: driver.id,
    name: driver.name,
    piUsername: driver.pi_username,
    vehicleType: driver.vehicle_type,
    serviceRole: driver.service_role,
    city: driver.city,
  };
}

async function findNearestProvider(client, lat, lng, serviceKey) {
  const preferredCats =
    serviceKey === "flat-tire"
      ? ["tires", "garage"]
      : serviceKey === "urgent-part"
      ? ["parts", "garage"]
      : ["garage", "ev", "tires"];

  const bizRes = await client.query(
    `SELECT name, category, pi_username, phone, address,
            ((lat - $1) * (lat - $1) + (lng - $2) * (lng - $2)) AS dist_sq
     FROM businesses
     WHERE category = ANY($3::text[])
     ORDER BY dist_sq ASC
     LIMIT 1`,
    [lat, lng, preferredCats]
  );
  if (bizRes.rows.length) {
    const b = bizRes.rows[0];
    return `${b.name}${b.pi_username ? ` (@${b.pi_username.replace(/^@/, "")})` : ""}`;
  }

  const drvRes = await client.query(
    `SELECT name, pi_username FROM drivers WHERE active = TRUE ORDER BY assigned_count ASC LIMIT 1`
  );
  if (drvRes.rows.length) {
    const d = drvRes.rows[0];
    return `${d.name} (@${d.pi_username.replace(/^@/, "")})`;
  }
  return "RaPid 24/7 Dispatch Queue";
}

// Required exact paths
app.get("/validation-key.txt", (_req, res) => {
  res.type("text/plain").send(VALIDATION_KEY);
});

app.get(["/privacy", "/privacy.html"], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "privacy.html"));
});

app.get(["/terms", "/terms.html"], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "terms.html"));
});

// Status & live exchange rate
app.get(
  "/api/health",
  asyncHandler(async (_req, res) => {
    const hasApiKey = Boolean((process.env.PI_API_KEY || "").trim());
    const dbConfigured = db.isDbConfigured();
    let dbConnected = false;
    if (dbConfigured) {
      try {
        await db.ensureSchema();
        dbConnected = true;
      } catch {
        dbConnected = false;
      }
    }
    const rate = await getPiUsdtRate();
    res.json({
      ok: true,
      hasApiKey,
      piConfigured: hasApiKey,
      dbConfigured,
      dbConnected,
      rate,
    });
  })
);

app.get(
  "/api/rates",
  asyncHandler(async (_req, res) => {
    const rate = await getPiUsdtRate();
    const mapCatalog = (obj) =>
      Object.values(obj).map((item) => ({
        ...item,
        liveUsdtValue: Number((item.pricePi * rate.piUsdt).toFixed(2)),
      }));
    res.json({
      rate,
      sos: mapCatalog(SOS_CATALOG),
      care: mapCatalog(CARE_CATALOG),
      services: Object.entries(SERVICE_CONFIG).map(([key, s]) => ({
        key,
        ...s,
        baseUsdt: Number((s.basePi * rate.piUsdt).toFixed(2)),
      })),
    });
  })
);

// Businesses & Drivers
app.get(
  "/api/businesses",
  asyncHandler(async (_req, res) => {
    const [bizRes, drvRes] = await Promise.all([
      db.query(
        `SELECT id, name, category, address, lat, lng, pi_username AS "piUsername", phone, note, created_at AS "createdAt"
         FROM businesses
         ORDER BY created_at DESC
         LIMIT 200`
      ),
      db.query(
        `SELECT id, name, pi_username AS "piUsername", vehicle_type AS "vehicleType", service_role AS "serviceRole", city, assigned_count AS "assignedCount", created_at AS "createdAt"
         FROM drivers
         WHERE active = TRUE
         ORDER BY created_at DESC
         LIMIT 100`
      ),
    ]);
    res.json({ businesses: bizRes.rows, drivers: drvRes.rows });
  })
);

app.post(
  "/api/businesses",
  asyncHandler(async (req, res) => {
    const { name, category, address, lat, lng, piUsername, phone, note } = req.body || {};
    const cleanName = String(name || "").trim();
    const cleanCat = String(category || "").trim().toLowerCase();
    if (!cleanName || !VALID_CATEGORIES.has(cleanCat) || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
      return res.status(400).json({ error: "Name, valid category, and GPS coordinates are required." });
    }
    const result = await db.query(
      `INSERT INTO businesses (name, category, address, lat, lng, pi_username, phone, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, name, category, address, lat, lng, pi_username AS "piUsername", phone, note, created_at AS "createdAt"`,
      [
        cleanName.slice(0, 80),
        cleanCat,
        String(address || "").trim().slice(0, 140),
        Number(lat),
        Number(lng),
        String(piUsername || "").trim().slice(0, 40),
        String(phone || "").trim().slice(0, 30),
        String(note || "").trim().slice(0, 240),
      ]
    );
    res.status(201).json({ business: result.rows[0] });
  })
);

app.get(
  "/api/drivers",
  asyncHandler(async (_req, res) => {
    const result = await db.query(
      `SELECT id, name, pi_username AS "piUsername", vehicle_type AS "vehicleType", service_role AS "serviceRole", city, assigned_count AS "assignedCount", created_at AS "createdAt"
       FROM drivers
       WHERE active = TRUE
       ORDER BY created_at DESC
       LIMIT 100`
    );
    res.json({ drivers: result.rows });
  })
);

app.post(
  "/api/drivers",
  asyncHandler(async (req, res) => {
    const { name, piUsername, vehicleType, serviceRole, city } = req.body || {};
    const cleanName = String(name || "").trim();
    const cleanPi = normalizeUsername(piUsername);
    if (!cleanName || !cleanPi) {
      return res.status(400).json({ error: "Full name and verified Pi username are required." });
    }
    const result = await db.query(
      `INSERT INTO drivers (name, pi_username, vehicle_type, service_role, city)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, pi_username AS "piUsername", vehicle_type AS "vehicleType", service_role AS "serviceRole", city, assigned_count AS "assignedCount", created_at AS "createdAt"`,
      [
        cleanName.slice(0, 80),
        cleanPi.slice(0, 40),
        String(vehicleType || "Sedan / Standard Car").slice(0, 60),
        String(serviceRole || "Taxi & Delivery").slice(0, 60),
        String(city || "").trim().slice(0, 80),
      ]
    );
    res.status(201).json({ driver: result.rows[0] });
  })
);

// Radar Presence & Road Alerts
app.get(
  "/api/radar/social",
  asyncHandler(async (_req, res) => {
    const [presenceRes, alertsRes] = await Promise.all([
      db.query(
        `SELECT username, status_text AS "statusText", lat, lng, updated_at AS "updatedAt"
         FROM radar_presence
         WHERE updated_at > NOW() - INTERVAL '24 hours'
         ORDER BY updated_at DESC
         LIMIT 50`
      ),
      db.query(
        `SELECT id, username, kind, note, lat, lng, created_at AS "createdAt"
         FROM road_alerts
         ORDER BY created_at DESC
         LIMIT 25`
      ),
    ]);
    res.json({ pioneers: presenceRes.rows, alerts: alertsRes.rows });
  })
);

app.post(
  "/api/radar/presence",
  asyncHandler(async (req, res) => {
    const { username, visible, statusText, lat, lng } = req.body || {};
    const u = normalizeUsername(username);
    if (!u) return res.status(400).json({ error: "Connect your Pi Wallet first." });

    if (!visible || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
      await db.query(`DELETE FROM radar_presence WHERE username = $1`, [u]);
      return res.json({ visible: false });
    }

    // ~180m privacy offset
    const offsetLat = Number(lat) + 0.0014;
    const offsetLng = Number(lng) - 0.0014;
    const cleanNote = String(statusText || "").trim().slice(0, 40);

    const result = await db.query(
      `INSERT INTO radar_presence (username, status_text, lat, lng, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (username) DO UPDATE
       SET status_text = EXCLUDED.status_text,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           updated_at = NOW()
       RETURNING username, status_text AS "statusText", lat, lng, updated_at AS "updatedAt"`,
      [u, cleanNote, offsetLat, offsetLng]
    );
    res.json({ visible: true, entry: result.rows[0] });
  })
);

app.get(
  "/api/radar/alerts",
  asyncHandler(async (_req, res) => {
    const alertsRes = await db.query(
      `SELECT id, username, kind, note, lat, lng, created_at AS "createdAt"
       FROM road_alerts
       ORDER BY created_at DESC
       LIMIT 25`
    );
    res.json({ alerts: alertsRes.rows });
  })
);

app.post(
  "/api/radar/alerts",
  asyncHandler(async (req, res) => {
    const { username, kind, note, lat, lng } = req.body || {};
    if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
      return res.status(400).json({ error: "GPS coordinates are required to post a road alert." });
    }
    const cleanUser = normalizeUsername(username);
    const cleanKind = String(kind || "Road Hazard").slice(0, 40);
    const cleanNote = String(note || "").trim().slice(0, 80);

    const payload = await db.withTransaction(async (client) => {
      const alertRes = await client.query(
        `INSERT INTO road_alerts (username, kind, note, lat, lng)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, username, kind, note, lat, lng, created_at AS "createdAt"`,
        [cleanUser || "Pioneer", cleanKind, cleanNote, Number(lat), Number(lng)]
      );

      let milesAwarded = 0;
      let totalMiles = null;
      if (cleanUser) {
        const updated = await awardMiles(
          cleanUser,
          10,
          `Road alert: ${cleanKind}`,
          { type: "alert", alertId: alertRes.rows[0].id },
          client
        );
        await addBadge(cleanUser, "Road Guardian", client);
        milesAwarded = 10;
        totalMiles = Number(updated.miles);
      }

      return { alert: alertRes.rows[0], milesAwarded, miles: totalMiles };
    });

    res.status(201).json(payload);
  })
);

// Ride / Delivery Quote (real geocoding + OSRM routing + live Pi/USDT rate + voucher)
app.post(
  "/api/taxi/quote",
  asyncHandler(async (req, res) => {
    const {
      serviceType = "taxi",
      vehicleClass = "standard",
      scheduleTime = "now",
      pickup = "",
      destination = "",
      pickupLat,
      pickupLng,
      destLat,
      destLng,
      username,
      voucherCode,
    } = req.body || {};

    const quote = await calculateQuote({
      serviceType,
      vehicleClass,
      scheduleTime,
      pickup,
      destination,
      pickupLat,
      pickupLng,
      destLat,
      destLng,
    });

    let discountPi = 0;
    let appliedVoucher = null;
    const cleanUser = normalizeUsername(username);
    const cleanCode = String(voucherCode || "").trim().toUpperCase();

    if (cleanUser && cleanCode && db.isDbConfigured()) {
      const vRes = await db.query(
        `SELECT code, title, discount_pi, reward_type
         FROM vouchers
         WHERE code = $1 AND username = $2 AND status = 'active' AND discount_pi > 0`,
        [cleanCode, cleanUser]
      );
      if (vRes.rows.length) {
        const v = vRes.rows[0];
        discountPi = Number(v.discount_pi);
        appliedVoucher = { code: v.code, title: v.title, discountPi };
      }
    }

    const finalFarePi = Math.max(0.1, Number((quote.farePi - discountPi).toFixed(2)));
    const finalFareUsdt = Number((finalFarePi * quote.piUsdt).toFixed(2));

    res.json({
      ...quote,
      originalFarePi: quote.farePi,
      discountPi,
      appliedVoucher,
      farePi: finalFarePi,
      fareUsdt: finalFareUsdt,
    });
  })
);

// Miles, Referrals, Redeem & User Activity
app.get(
  "/api/miles/:username",
  asyncHandler(async (req, res) => {
    const pioneer = await getPioneerProfile(req.params.username);
    res.json({ pioneer });
  })
);

app.post(
  "/api/miles/referral",
  asyncHandler(async (req, res) => {
    const { username, referrer } = req.body || {};
    const result = await claimReferral(username, referrer);
    const pioneer = await getPioneerProfile(username);
    res.json({ ...result, pioneer });
  })
);

app.post(
  "/api/miles/redeem",
  asyncHandler(async (req, res) => {
    const { username, offerKey } = req.body || {};
    const result = await redeemReward(username, offerKey);
    const pioneer = await getPioneerProfile(username);
    res.json({ ...result, pioneer });
  })
);

app.get(
  "/api/activity/:username",
  asyncHandler(async (req, res) => {
    const u = normalizeUsername(req.params.username);
    if (!u) return res.status(400).json({ error: "Username required." });
    const [ridesRes, sosRes, careRes] = await Promise.all([
      db.query(
        `SELECT id, service_type AS "serviceType", vehicle_class AS "vehicleClass", schedule_time AS "scheduleTime",
                pickup, destination, distance_km AS "distanceKm", fare_pi AS "farePi",
                driver_name AS "driverName", driver_pi AS "driverPi", driver_vehicle AS "driverVehicle",
                status, created_at AS "createdAt"
         FROM rides WHERE username = $1 ORDER BY created_at DESC LIMIT 10`,
        [u]
      ),
      db.query(
        `SELECT id, service_key AS "serviceKey", service_title AS "serviceTitle", amount_pi AS "amountPi",
                priority, assigned_provider AS "assignedProvider", status, created_at AS "createdAt"
         FROM sos_requests WHERE username = $1 ORDER BY created_at DESC LIMIT 10`,
        [u]
      ),
      db.query(
        `SELECT id, order_type AS "orderType", plan_key AS "planKey", plan_title AS "planTitle",
                amount_pi AS "amountPi", status, expires_at AS "expiresAt", created_at AS "createdAt"
         FROM care_orders WHERE username = $1 ORDER BY created_at DESC LIMIT 10`,
        [u]
      ),
    ]);
    res.json({
      rides: ridesRes.rows,
      sos: sosRes.rows,
      care: careRes.rows,
    });
  })
);

// Pi Payment Approval & Completion
app.post(
  "/api/payments/approve",
  asyncHandler(async (req, res) => {
    const { paymentId, username, amount, purpose, metadata } = req.body || {};
    if (!paymentId) return res.status(400).json({ error: "Missing paymentId." });

    const data = await callPiApi(`/v2/payments/${encodeURIComponent(paymentId)}/approve`, "POST");

    if (db.isDbConfigured()) {
      await db.query(
        `INSERT INTO payments (payment_id, username, purpose, amount_pi, status, metadata)
         VALUES ($1, $2, $3, $4, 'approved', $5::jsonb)
         ON CONFLICT (payment_id) DO UPDATE SET status = CASE WHEN payments.status = 'completed' THEN 'completed' ELSE 'approved' END`,
        [
          String(paymentId),
          normalizeUsername(username) || null,
          String(purpose || metadata?.type || "payment"),
          Number.isFinite(Number(amount)) ? Number(amount) : null,
          JSON.stringify(metadata || {}),
        ]
      );
    }

    res.json({ ok: true, payment: data });
  })
);

app.post(
  "/api/payments/complete",
  asyncHandler(async (req, res) => {
    const { paymentId, txid, username, amount, purpose, metadata } = req.body || {};
    if (!paymentId || !txid) {
      return res.status(400).json({ error: "Missing paymentId or txid." });
    }

    const piPayment = await callPiApi(
      `/v2/payments/${encodeURIComponent(paymentId)}/complete`,
      "POST",
      { txid }
    );

    const effectiveAmount = Number(piPayment?.amount || amount || 1);
    const effectiveUser = normalizeUsername(username || piPayment?.user_uid || "");
    const meta = metadata && typeof metadata === "object" ? metadata : piPayment?.metadata || {};
    const effectivePurpose = String(purpose || meta.type || meta.service || "payment");
    const rate = await getPiUsdtRate();

    let fulfillment = {};
    let pioneerProfile = null;

    if (db.isDbConfigured()) {
      fulfillment = await db.withTransaction(async (client) => {
        const existing = await client.query(
          `SELECT status FROM payments WHERE payment_id = $1`,
          [String(paymentId)]
        );
        const alreadyCompleted = existing.rows[0]?.status === "completed";

        await client.query(
          `INSERT INTO payments (payment_id, username, purpose, amount_pi, txid, status, metadata, completed_at)
           VALUES ($1, $2, $3, $4, $5, 'completed', $6::jsonb, NOW())
           ON CONFLICT (payment_id) DO UPDATE
           SET txid = EXCLUDED.txid,
               status = 'completed',
               amount_pi = COALESCE(payments.amount_pi, EXCLUDED.amount_pi),
               username = COALESCE(payments.username, EXCLUDED.username),
               completed_at = NOW()`,
          [
            String(paymentId),
            effectiveUser || null,
            effectivePurpose,
            effectiveAmount,
            String(txid),
            JSON.stringify(meta),
          ]
        );

        if (alreadyCompleted) {
          return { alreadyCompleted: true };
        }

        const out = { alreadyCompleted: false, milesEarned: 0 };

        // Credit Pi Miles: 25 points per Pi (minimum 10), scaled by tier multiplier
        if (effectiveUser) {
          const p = await ensurePioneer(effectiveUser, client);
          const tier = computeTier(p.miles);
          const basePoints = Math.max(10, Math.round(effectiveAmount * 25));
          const earned = Math.max(10, Math.round(basePoints * tier.mult));

          await client.query(
            `UPDATE pioneers
             SET tx_count = tx_count + 1,
                 total_pi_spent = total_pi_spent + $2,
                 updated_at = NOW()
             WHERE username = $1`,
            [effectiveUser, effectiveAmount]
          );
          await awardMiles(
            effectiveUser,
            earned,
            `Pi payment: ${effectivePurpose} (${effectiveAmount.toFixed(2)} π)`,
            { paymentId, txid, amountPi: effectiveAmount, multiplier: tier.mult },
            client
          );
          out.milesEarned = earned;
        }

        // Redeem applied voucher if present
        if (effectiveUser && meta.voucherCode) {
          await client.query(
            `UPDATE vouchers
             SET status = 'used', used_payment_id = $3, used_at = NOW()
             WHERE code = $1 AND username = $2 AND status = 'active'`,
            [String(meta.voucherCode).toUpperCase(), effectiveUser, String(paymentId)]
          );
        }

        // Domain fulfillment
        if (effectivePurpose === "taxi" || effectivePurpose === "ride") {
          const assigned = await assignDriverForRide(
            client,
            meta.serviceType || "taxi",
            meta.vehicleClass || "standard"
          );
          const rideRes = await client.query(
            `INSERT INTO rides (
               username, service_type, vehicle_class, schedule_time, pickup, destination,
               distance_km, duration_min, fare_pi, fare_usdt, pi_usdt_rate, voucher_code,
               driver_id, driver_name, driver_pi, driver_vehicle, payment_id, txid, status
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'assigned')
             RETURNING id, service_type AS "serviceType", vehicle_class AS "vehicleClass",
                       schedule_time AS "scheduleTime", pickup, destination,
                       distance_km AS "distanceKm", duration_min AS "durationMin",
                       fare_pi AS "farePi", fare_usdt AS "fareUsdt",
                       driver_name AS "driverName", driver_pi AS "driverPi",
                       driver_vehicle AS "driverVehicle", status`,
            [
              effectiveUser || null,
              String(meta.serviceType || "taxi"),
              String(meta.vehicleClass || "standard"),
              String(meta.scheduleTime || "now"),
              String(meta.pickup || "GPS Pickup"),
              String(meta.destination || "Destination"),
              Number(meta.distanceKm || 0),
              Number(meta.durationMin || 0),
              effectiveAmount,
              Number((effectiveAmount * rate.piUsdt).toFixed(2)),
              rate.piUsdt,
              meta.voucherCode ? String(meta.voucherCode).toUpperCase() : null,
              assigned?.id || null,
              assigned?.name || "Open Dispatch Pool",
              assigned?.piUsername || null,
              assigned?.vehicleType || meta.vehicleClass || "standard",
              String(paymentId),
              String(txid),
            ]
          );
          if (effectiveUser) await addBadge(effectiveUser, "Pi Commuter", client);
          out.ride = rideRes.rows[0];
        } else if (effectivePurpose === "sos") {
          const svc = SOS_CATALOG[meta.kind] || {
            key: String(meta.kind || "sos"),
            title: "Roadside SOS",
          };
          let isPriority = Boolean(meta.usePriorityPass);
          if (effectiveUser && isPriority) {
            const passRes = await client.query(
              `UPDATE pioneers
               SET priority_sos_passes = priority_sos_passes - 1
               WHERE username = $1 AND priority_sos_passes > 0
               RETURNING priority_sos_passes`,
              [effectiveUser]
            );
            isPriority = passRes.rows.length > 0;
          }
          const lat = Number(meta.lat || 0);
          const lng = Number(meta.lng || 0);
          const provider = await findNearestProvider(client, lat, lng, svc.key);

          const sosRes = await client.query(
            `INSERT INTO sos_requests (
               username, service_key, service_title, amount_pi, amount_usdt, pi_usdt_rate,
               lat, lng, vehicle_info, issue_note, priority, assigned_provider, payment_id, txid, status
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'dispatched')
             RETURNING id, service_key AS "serviceKey", service_title AS "serviceTitle",
                       amount_pi AS "amountPi", priority, assigned_provider AS "assignedProvider", status`,
            [
              effectiveUser || null,
              svc.key,
              svc.title,
              effectiveAmount,
              Number((effectiveAmount * rate.piUsdt).toFixed(2)),
              rate.piUsdt,
              lat,
              lng,
              String(meta.vehicleInfo || "").slice(0, 80),
              String(meta.issueNote || "").slice(0, 160),
              isPriority,
              provider,
              String(paymentId),
              String(txid),
            ]
          );
          if (effectiveUser) await addBadge(effectiveUser, "SOS Responder", client);
          out.sos = sosRes.rows[0];
        } else if (effectivePurpose === "care") {
          const item = CARE_CATALOG[meta.planKey] || {
            key: String(meta.planKey || "care"),
            orderType: "ondemand",
            title: String(meta.plan || "Vehicle Care"),
          };
          const expiresAt =
            item.orderType === "subscription"
              ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
              : null;
          const careRes = await client.query(
            `INSERT INTO care_orders (
               username, order_type, plan_key, plan_title, amount_pi, amount_usdt,
               vehicle_info, payment_id, txid, status, expires_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10)
             RETURNING id, order_type AS "orderType", plan_key AS "planKey", plan_title AS "planTitle",
                       amount_pi AS "amountPi", status, expires_at AS "expiresAt"`,
            [
              effectiveUser || null,
              item.orderType,
              item.key,
              item.title,
              effectiveAmount,
              Number((effectiveAmount * rate.piUsdt).toFixed(2)),
              String(meta.vehicleInfo || "").slice(0, 80),
              String(paymentId),
              String(txid),
              expiresAt,
            ]
          );
          if (effectiveUser) await addBadge(effectiveUser, "Care Member", client);
          out.care = careRes.rows[0];
        } else if (effectivePurpose === "tip") {
          const ratingRes = await client.query(
            `INSERT INTO driver_ratings (username, driver_pi, stars, tip_pi, comment, payment_id, txid)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, driver_pi AS "driverPi", stars, tip_pi AS "tipPi"`,
            [
              effectiveUser || null,
              normalizeUsername(meta.driver || "") || null,
              Math.min(5, Math.max(1, Number(meta.stars || 5))),
              effectiveAmount,
              String(meta.comment || "").slice(0, 140),
              String(paymentId),
              String(txid),
            ]
          );
          if (effectiveUser) await addBadge(effectiveUser, "Generous Tipper", client);
          out.rating = ratingRes.rows[0];
        }

        return out;
      });

      if (effectiveUser) {
        pioneerProfile = await getPioneerProfile(effectiveUser);
      }
    }

    res.json({
      ok: true,
      payment: piPayment,
      fulfillment,
      pioneer: pioneerProfile,
    });
  })
);

// Cleanly resolve incomplete payments reported by Pi.authenticate
app.post(
  "/api/payments/incomplete",
  asyncHandler(async (req, res) => {
    const { paymentId, txid, username, amount } = req.body || {};
    if (!paymentId) return res.status(400).json({ error: "Missing paymentId." });

    const remote = await callPiApi(`/v2/payments/${encodeURIComponent(paymentId)}`, "GET");
    const remoteTxid = txid || remote?.transaction?.txid;

    if (remote?.status?.developer_completed) {
      return res.json({ ok: true, action: "already_completed", payment: remote });
    }

    if (remoteTxid) {
      const completed = await callPiApi(
        `/v2/payments/${encodeURIComponent(paymentId)}/complete`,
        "POST",
        { txid: remoteTxid }
      );
      const u = normalizeUsername(username || remote?.user_uid || "");
      const amt = Number(remote?.amount || amount || 1);
      if (u && db.isDbConfigured()) {
        const existing = await db.query(`SELECT status FROM payments WHERE payment_id = $1`, [
          String(paymentId),
        ]);
        if (existing.rows[0]?.status !== "completed") {
          await db.withTransaction(async (client) => {
            await client.query(
              `INSERT INTO payments (payment_id, username, purpose, amount_pi, txid, status, completed_at)
               VALUES ($1, $2, 'recovered', $3, $4, 'completed', NOW())
               ON CONFLICT (payment_id) DO UPDATE SET status = 'completed', txid = EXCLUDED.txid, completed_at = NOW()`,
              [String(paymentId), u, amt, String(remoteTxid)]
            );
            await awardMiles(
              u,
              Math.max(10, Math.round(amt * 25)),
              `Recovered Pi payment (${amt.toFixed(2)} π)`,
              { paymentId, txid: remoteTxid },
              client
            );
          });
        }
      }
      return res.json({ ok: true, action: "completed", payment: completed });
    }

    // No txid yet: cancel stale incomplete payment if possible, otherwise approve
    try {
      const cancelled = await callPiApi(
        `/v2/payments/${encodeURIComponent(paymentId)}/cancel`,
        "POST"
      );
      return res.json({ ok: true, action: "cancelled", payment: cancelled });
    } catch {
      const approved = await callPiApi(
        `/v2/payments/${encodeURIComponent(paymentId)}/approve`,
        "POST"
      );
      return res.json({ ok: true, action: "approved", payment: approved });
    }
  })
);

app.use(express.static(PUBLIC_DIR));

app.get("*", (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "index.html"));
});

app.use((err, _req, res, _next) => {
  const status = err.status && Number.isInteger(err.status) ? err.status : 500;
  res.status(status).json({ error: err.message || "Internal server error." });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`RaPid Pi server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
