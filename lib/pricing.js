const RATE_TTL_MS = 90 * 1000;
let cachedRate = null;

const SERVICE_CONFIG = {
  taxi: { label: "Taxi Ride", basePi: 3.5, usdtPerKm: 1.25, usdtPerMin: 0.22 },
  food: { label: "Food Delivery", basePi: 2.5, usdtPerKm: 0.75, usdtPerMin: 0.12 },
  grocery: { label: "Supermarket", basePi: 3.2, usdtPerKm: 0.85, usdtPerMin: 0.15 },
  parcel: { label: "Urgent Parcel", basePi: 2.8, usdtPerKm: 0.8, usdtPerMin: 0.12 },
  airport: { label: "Airport Transfer", basePi: 8.0, usdtPerKm: 1.45, usdtPerMin: 0.25 },
  merchant: { label: "B2B Dispatch", basePi: 2.7, usdtPerKm: 0.9, usdtPerMin: 0.14 },
};

const VEHICLE_CLASSES = {
  standard: { label: "Standard", mult: 1.0 },
  ev: { label: "Green EV", mult: 1.1 },
  comfort: { label: "Comfort / XL", mult: 1.35 },
};

const SCHEDULE_OPTIONS = {
  now: { label: "Now (Immediate)" },
  "15m": { label: "In 15 minutes" },
  "30m": { label: "In 30 minutes" },
  "1h": { label: "In 1 hour" },
};

const SOS_CATALOG = {
  "dead-battery": {
    key: "dead-battery",
    title: "Dead Battery",
    pricePi: 6,
    usdtBenchmark: 35,
    sla: "15–25 min ETA",
    scope: "12V/24V jumpstart, alternator voltage & battery health test.",
    memo: "RaPid SOS dead battery",
  },
  "flat-tire": {
    key: "flat-tire",
    title: "Flat Tire",
    pricePi: 8,
    usdtBenchmark: 45,
    sla: "20–30 min ETA",
    scope: "Roadside tire plug/patch or spare wheel mounting & torque check.",
    memo: "RaPid SOS flat tire",
  },
  lockout: {
    key: "lockout",
    title: "Lockout Help",
    pricePi: 9,
    usdtBenchmark: 50,
    sla: "20–30 min ETA",
    scope: "Non-destructive vehicle cabin entry by certified technician.",
    memo: "RaPid SOS lockout help",
  },
  "fuel-boost": {
    key: "fuel-boost",
    title: "Fuel / EV Boost",
    pricePi: 10,
    usdtBenchmark: 55,
    sla: "20–35 min ETA",
    scope: "5L emergency fuel delivery or 15-min mobile DC/AC EV rescue charge.",
    memo: "RaPid SOS fuel or EV boost",
  },
  "urgent-part": {
    key: "urgent-part",
    title: "Urgent Part",
    pricePi: 12,
    usdtBenchmark: 65,
    sla: "30–45 min ETA",
    scope: "Express courier pickup & delivery of belts, hoses, fuses, or bulbs.",
    memo: "RaPid SOS urgent part",
  },
  towing: {
    key: "towing",
    title: "Towing Service",
    pricePi: 25,
    usdtBenchmark: 110,
    sla: "25–45 min ETA",
    scope: "Flatbed recovery dispatch up to 15 km to nearest verified Pi garage.",
    memo: "RaPid SOS towing",
  },
};

const CARE_CATALOG = {
  "basic-care": {
    key: "basic-care",
    orderType: "subscription",
    title: "Basic Care Plan",
    pricePi: 15,
    usdtBenchmark: 29,
    period: "monthly",
    memo: "RaPid Care Basic Plan (1 mo)",
  },
  "plus-care": {
    key: "plus-care",
    orderType: "subscription",
    title: "Plus Care Plan",
    pricePi: 29,
    usdtBenchmark: 59,
    period: "monthly",
    memo: "RaPid Care Plus Plan (1 mo)",
  },
  "pro-fleet": {
    key: "pro-fleet",
    orderType: "subscription",
    title: "Pro Fleet & Priority",
    pricePi: 49,
    usdtBenchmark: 99,
    period: "monthly",
    memo: "RaPid Care Pro Fleet Plan (1 mo)",
  },
  "obd-scan": {
    key: "obd-scan",
    orderType: "ondemand",
    title: "Full OBD Diagnostic Scan",
    pricePi: 7,
    usdtBenchmark: 25,
    period: "one-time",
    memo: "RaPid Care OBD Diagnostic Scan",
  },
  "eco-wash": {
    key: "eco-wash",
    orderType: "ondemand",
    title: "Mobile Eco Car Wash",
    pricePi: 9,
    usdtBenchmark: 28,
    period: "one-time",
    memo: "RaPid Care Mobile Eco Car Wash",
  },
};

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 2500) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function getPiUsdtRate() {
  if (cachedRate && Date.now() - cachedRate.ts < RATE_TTL_MS) {
    return cachedRate.value;
  }

  const providers = [
    async () => {
      const data = await fetchJsonWithTimeout(
        "https://www.okx.com/api/v5/market/ticker?instId=PI-USDT",
        { headers: { Accept: "application/json" } }
      );
      const last = Number(data?.data?.[0]?.last);
      if (Number.isFinite(last) && last > 0) return { piUsdt: last, source: "OKX", live: true };
      throw new Error("Invalid OKX rate");
    },
    async () => {
      const data = await fetchJsonWithTimeout(
        "https://api.gateio.ws/api/v4/spot/tickers?currency_pair=PI_USDT",
        { headers: { Accept: "application/json" } }
      );
      const last = Number(data?.[0]?.last);
      if (Number.isFinite(last) && last > 0) return { piUsdt: last, source: "Gate.io", live: true };
      throw new Error("Invalid Gate.io rate");
    },
    async () => {
      const data = await fetchJsonWithTimeout(
        "https://api.coingecko.com/api/v3/simple/price?ids=pi-network&vs_currencies=usd",
        { headers: { Accept: "application/json" } }
      );
      const usd = Number(data?.["pi-network"]?.usd);
      if (Number.isFinite(usd) && usd > 0) return { piUsdt: usd, source: "CoinGecko", live: true };
      throw new Error("Invalid CoinGecko rate");
    },
  ];

  for (const probe of providers) {
    try {
      const result = await probe();
      const value = {
        piUsdt: Number(result.piUsdt.toFixed(4)),
        source: result.source,
        live: true,
        updatedAt: new Date().toISOString(),
      };
      cachedRate = { ts: Date.now(), value };
      return value;
    } catch {
      // Try next exchange feed
    }
  }

  const fallback = Number(process.env.PI_FALLBACK_USDT) || 0.60;
  const value = {
    piUsdt: Number(fallback.toFixed(4)),
    source: "Reference",
    live: false,
    updatedAt: new Date().toISOString(),
  };
  cachedRate = { ts: Date.now() - RATE_TTL_MS + 20000, value };
  return value;
}

function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function geocodeAddress(address) {
  const q = String(address || "").trim();
  if (!q || q.length < 2) return null;
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
  const data = await fetchJsonWithTimeout(
    url,
    { headers: { "User-Agent": "RaPidPi/1.0 (https://rapid-pi-silk.vercel.app)" } },
    3500
  );
  const first = Array.isArray(data) ? data[0] : null;
  if (!first) return null;
  const lat = Number(first.lat);
  const lng = Number(first.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, displayName: first.display_name || q };
}

async function routeOsrm(from, to) {
  const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false`;
  const data = await fetchJsonWithTimeout(url, { headers: { Accept: "application/json" } }, 3500);
  const route = data?.routes?.[0];
  if (!route || !Number.isFinite(route.distance)) throw new Error("No route found");
  return {
    distanceKm: Math.max(0.3, Number((route.distance / 1000).toFixed(2))),
    durationMin: Math.max(2, Math.round((route.duration || 0) / 60)),
  };
}

async function calculateQuote({
  serviceType = "taxi",
  vehicleClass = "standard",
  scheduleTime = "now",
  pickup = "",
  destination = "",
  pickupLat,
  pickupLng,
  destLat,
  destLng,
}) {
  const svc = SERVICE_CONFIG[serviceType] || SERVICE_CONFIG.taxi;
  const cls = VEHICLE_CLASSES[vehicleClass] || VEHICLE_CLASSES.standard;
  const sched = SCHEDULE_OPTIONS[scheduleTime] || SCHEDULE_OPTIONS.now;

  let from =
    Number.isFinite(Number(pickupLat)) && Number.isFinite(Number(pickupLng))
      ? { lat: Number(pickupLat), lng: Number(pickupLng) }
      : null;
  let to =
    Number.isFinite(Number(destLat)) && Number.isFinite(Number(destLng))
      ? { lat: Number(destLat), lng: Number(destLng) }
      : null;

  const rate = await getPiUsdtRate();
  let distanceKm = 4.2;
  let durationMin = 9;
  let approximate = false;
  let routeSource = "OSRM Live Route";

  try {
    if (!from && pickup) from = await geocodeAddress(pickup);
    if (!to && destination) to = await geocodeAddress(destination);

    if (from && to) {
      try {
        const routed = await routeOsrm(from, to);
        distanceKm = routed.distanceKm;
        durationMin = routed.durationMin;
      } catch {
        const straight = haversineKm(from, to);
        distanceKm = Math.max(0.5, Number((straight * 1.28).toFixed(2)));
        durationMin = Math.max(3, Math.round((distanceKm / 34) * 60));
        approximate = true;
        routeSource = "Estimated Distance Fallback";
      }
    } else {
      approximate = true;
      routeSource = "Address Fallback Estimate";
    }
  } catch {
    approximate = true;
    routeSource = "Fallback Estimate";
  }

  // Real-world operating cost in USDT converted at live Pi/USDT rate, floored by Pi start fare
  const variableUsdt = distanceKm * svc.usdtPerKm + durationMin * svc.usdtPerMin;
  const variablePi = variableUsdt / rate.piUsdt;
  const rawFarePi = Math.max(svc.basePi * cls.mult, (svc.basePi + variablePi) * cls.mult);
  const farePi = Number(rawFarePi.toFixed(2));
  const fareUsdt = Number((farePi * rate.piUsdt).toFixed(2));

  return {
    serviceType: Object.keys(SERVICE_CONFIG).find((k) => SERVICE_CONFIG[k] === svc) || "taxi",
    serviceLabel: svc.label,
    vehicleClass: Object.keys(VEHICLE_CLASSES).find((k) => VEHICLE_CLASSES[k] === cls) || "standard",
    vehicleLabel: cls.label,
    multiplier: cls.mult,
    scheduleTime,
    scheduleLabel: sched.label,
    basePi: svc.basePi,
    distanceKm,
    durationMin,
    farePi,
    fareUsdt,
    piUsdt: rate.piUsdt,
    rateSource: rate.source,
    rateLive: rate.live,
    approximate,
    routeSource,
    fromCoords: from,
    toCoords: to,
  };
}

module.exports = {
  SERVICE_CONFIG,
  VEHICLE_CLASSES,
  SCHEDULE_OPTIONS,
  SOS_CATALOG,
  CARE_CATALOG,
  getPiUsdtRate,
  calculateQuote,
};
