const CATEGORIES = {
  garage: { label: "Garage", color: "#d938ff" },
  tires: { label: "Tire Center", color: "#ffb32c" },
  parts: { label: "Auto Parts", color: "#1eeeff" },
  food: { label: "Food & Takeaway", color: "#ff7b54" },
  supermarket: { label: "Supermarket", color: "#38e59a" },
  carwash: { label: "Car Wash", color: "#38bdf8" },
  ev: { label: "EV Charge", color: "#a3e635" },
  rental: { label: "Car Share", color: "#f472b6" },
};

const SOS_SERVICES = {
  "dead-battery": { title: "Dead Battery", price: 6, usdtBenchmark: 35, eta: "15–25 min", memo: "RaPid SOS dead battery" },
  "flat-tire": { title: "Flat Tire", price: 8, usdtBenchmark: 45, eta: "20–30 min", memo: "RaPid SOS flat tire" },
  lockout: { title: "Lockout Help", price: 9, usdtBenchmark: 50, eta: "20–30 min", memo: "RaPid SOS lockout help" },
  "fuel-boost": { title: "Fuel / EV Boost", price: 10, usdtBenchmark: 55, eta: "20–35 min", memo: "RaPid SOS fuel or EV boost" },
  "urgent-part": { title: "Urgent Part", price: 12, usdtBenchmark: 65, eta: "30–45 min", memo: "RaPid SOS urgent part" },
  towing: { title: "Towing Service", price: 25, usdtBenchmark: 110, eta: "25–45 min", memo: "RaPid SOS towing" },
};

const DEMOS = [
  { name: "Helix Motor Works", category: "garage", dlat: 0.0062, dlng: 0.0041, note: "Diagnostics & brakes. Sample pin." },
  { name: "Aurora Tire Atelier", category: "tires", dlat: -0.0048, dlng: 0.0072, note: "Mobile tire fitment. Sample pin." },
  { name: "Circuit Parts Depot", category: "parts", dlat: 0.0033, dlng: -0.0065, note: "Same-hour OEM parts. Sample pin." },
  { name: "VoltGrid Supercharger", category: "ev", dlat: -0.0055, dlng: -0.0045, note: "150 kW DC fast charge. Sample pin." },
  { name: "FreshMart Express", category: "supermarket", dlat: 0.0071, dlng: -0.0029, note: "Groceries & pickup in Pi. Sample pin." },
  { name: "AquaJet Eco Wash", category: "carwash", dlat: -0.0024, dlng: 0.0086, note: "Waterless detailing. Sample pin." },
];

const state = {
  user: null,
  pioneer: null,
  rate: { piUsdt: 0.6, source: "Reference", live: false },
  coords: null,
  map: null,
  userMarker: null,
  pinsLayer: null,
  socialLayer: null,
  businesses: [],
  drivers: [],
  socialPioneers: [],
  alerts: [],
  demos: [],
  demoOrigin: null,
  filter: "all",
  serviceMode: "taxi",
  quote: null,
  quoteKey: "",
  useGpsPickup: false,
  sos: null,
  tipStars: 5,
  tipAmount: 1,
  paying: false,
  incompletePromise: null,
};

const $ = (id) => document.getElementById(id);

function toast(message, isError = false) {
  const el = document.createElement("div");
  el.className = isError ? "toast error" : "toast";
  el.textContent = message;
  $("toasts").appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 250);
  }, 4000);
}

function setStatus(elOrId, text, tone = "") {
  const el = typeof elOrId === "string" ? $(elOrId) : elOrId;
  if (!el) return;
  el.textContent = text || "";
  el.classList.remove("error", "ok");
  if (tone) el.classList.add(tone);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char]));
}

async function fetchJson(url) {
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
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

function formatDistance(km) {
  if (!Number.isFinite(km)) return "";
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1)} km`;
}

function formatFix(coords) {
  if (!coords) return "Location unavailable. Enable GPS to use the radar, rides, and SOS.";
  const ns = coords.lat >= 0 ? "N" : "S";
  const ew = coords.lng >= 0 ? "E" : "W";
  const acc = Number.isFinite(coords.accuracy) ? ` · ±${Math.round(coords.accuracy)} m` : "";
  return `${Math.abs(coords.lat).toFixed(5)}° ${ns}, ${Math.abs(coords.lng).toFixed(5)}° ${ew}${acc}`;
}

function updateRateUI(rate) {
  if (!rate || !Number.isFinite(Number(rate.piUsdt))) return;
  state.rate = rate;
  const px = Number(rate.piUsdt);
  $("rate-text").textContent = `1 π ≈ $${px.toFixed(px < 1 ? 4 : 2)} ${rate.live ? rate.source : "Ref"}`;

  document.querySelectorAll("[data-usdt-for]").forEach((el) => {
    const piAmt = Number(el.dataset.usdtFor);
    if (!Number.isFinite(piAmt)) return;
    const usdt = (piAmt * px).toFixed(2);
    if (el.classList.contains("usdt-sub")) {
      const card = el.closest(".sos-card");
      const svc = card ? SOS_SERVICES[card.dataset.service] : null;
      if (svc) {
        const marketPi = Math.max(svc.price, Math.round(svc.usdtBenchmark / px));
        el.textContent = `${svc.eta} · Deposit ≈ $${usdt} (Real $${svc.usdtBenchmark} ≈ ${marketPi} π)`;
      } else {
        const etaPrefix = el.textContent.split("·")[0].trim();
        el.textContent = `${etaPrefix} · ≈ $${usdt}`;
      }
    } else {
      el.textContent = `(≈ $${usdt})`;
    }
  });
}

/* Pi SDK & Unified Payment Flow */
function piReady() {
  return Boolean(
    window.Pi &&
      typeof Pi.authenticate === "function" &&
      typeof Pi.createPayment === "function"
  );
}

async function onIncompletePaymentFound(payment) {
  const paymentId = payment && (payment.identifier || payment.paymentId);
  const txid = payment && payment.transaction && payment.transaction.txid;
  if (!paymentId) return;
  const run = (async () => {
    try {
      const res = await postJson("/api/payments/incomplete", {
        paymentId,
        txid,
        username: state.user?.username || payment.user_uid || "",
        amount: payment.amount,
      });
      if (res.action === "completed") {
        toast("Pending Pi payment completed.");
        if (state.user?.username) await loadPioneer(state.user.username);
      } else if (res.action === "cancelled") {
        toast("Cleared stale incomplete Pi payment.");
      } else {
        toast("Incomplete Pi payment processed.");
      }
    } catch (error) {
      toast(`Incomplete payment error: ${error.message}`, true);
    }
  })();
  state.incompletePromise = run;
  return run;
}

function renderWallet() {
  const button = $("connect-btn");
  const status = $("wallet-status");
  if (state.user && state.user.username) {
    button.textContent = `Connected: @${state.user.username}`;
    button.classList.add("connected");
    status.textContent = `Connected as @${state.user.username}`;
  } else {
    button.textContent = "Connect Pi Wallet";
    button.classList.remove("connected");
    status.textContent = "";
  }
}

async function connectWallet() {
  if (!piReady()) {
    throw new Error("Open RaPid Pi inside Pi Browser to connect your Pi Wallet.");
  }
  state.incompletePromise = null;
  const auth = await Pi.authenticate(["username", "payments"], onIncompletePaymentFound);
  state.user = auth.user || null;
  renderWallet();
  if (state.incompletePromise) {
    await state.incompletePromise.catch(() => {});
    state.incompletePromise = null;
  }
  if (state.user?.username) {
    toast(`Connected as @${state.user.username}`);
    await Promise.allSettled([
      loadPioneer(state.user.username),
      loadActivity(state.user.username),
    ]);
  }
  return auth;
}

async function payWithPi({ amount, memo, purpose, metadata, statusEl }) {
  if (!piReady()) {
    throw new Error("Open RaPid Pi in the Pi Browser to complete Pi payments.");
  }
  if (!state.user) await connectWallet();
  if (state.incompletePromise) {
    setStatus(statusEl, "Resolving previous incomplete Pi payment…");
    await state.incompletePromise.catch(() => {});
    state.incompletePromise = null;
  }

  const numericAmount = Number(Number(amount).toFixed(2));
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("Invalid Pi payment amount.");
  }

  setStatus(statusEl, `Opening Pi Wallet for ${numericAmount} π…`);
  const username = state.user?.username || "";

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      const err = error instanceof Error ? error : new Error(String(error || "Pi payment failed."));
      setStatus(statusEl, err.message, "error");
      if (err.code !== "cancel") toast(err.message, true);
      reject(err);
    };
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    try {
      Pi.createPayment(
        {
          amount: numericAmount,
          memo: String(memo || "RaPid Pi service").slice(0, 120),
          metadata: { ...(metadata || {}), purpose, username },
        },
        {
          onReadyForServerApproval: async (paymentId) => {
            setStatus(statusEl, `Approving ${paymentId.slice(0, 8)}… on server`);
            try {
              await postJson("/api/payments/approve", {
                paymentId,
                username,
                amount: numericAmount,
                purpose,
                metadata,
              });
              setStatus(statusEl, "Approved! Confirm payment in Pi Wallet…");
            } catch (error) {
              fail(new Error(`Server approval failed: ${error.message}`));
            }
          },
          onReadyForServerCompletion: async (paymentId, txid) => {
            setStatus(statusEl, "Completing payment on Pi blockchain…");
            try {
              const result = await postJson("/api/payments/complete", {
                paymentId,
                txid,
                username,
                amount: numericAmount,
                purpose,
                metadata,
              });
              if (result.pioneer) renderPioneer(result.pioneer);
              if (username) loadActivity(username).catch(() => {});
              succeed({ paymentId, txid, result });
            } catch (error) {
              fail(new Error(`Server completion failed: ${error.message}`));
            }
          },
          onCancel: () => {
            fail(Object.assign(new Error("Payment cancelled in Pi Wallet."), { code: "cancel" }));
          },
          onError: (error, payment) => {
            const detail = (error && error.message) || "Pi Wallet payment error.";
            if (payment && payment.identifier) {
              postJson("/api/payments/incomplete", { paymentId: payment.identifier, username }).catch(() => {});
            }
            fail(new Error(detail));
          },
        }
      );
    } catch (error) {
      fail(error);
    }
  });
}

/* Navigation & Map */
function showTab(id) {
  document.querySelectorAll(".panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `panel-${id}`);
  });
  document.querySelectorAll(".tab").forEach((tab) => {
    const on = tab.dataset.tab === id;
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
  });
  if (id === "radar") {
    ensureMap();
    setTimeout(() => state.map && state.map.invalidateSize(), 80);
  }
}

function ensureMap() {
  if (state.map || typeof L === "undefined") {
    if (typeof L === "undefined" && $("gps-radar")) {
      $("gps-radar").textContent = "Map library failed to load. Check your connection.";
    }
    return;
  }
  state.map = L.map("map", { zoomControl: true, attributionControl: true }).setView([52.3676, 4.9041], 11);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap",
    subdomains: "abc",
    maxZoom: 19,
  }).addTo(state.map);

  state.pinsLayer = L.layerGroup().addTo(state.map);
  state.socialLayer = L.layerGroup().addTo(state.map);
  if (state.coords) placeUser(state.coords, true);
  renderPins();
  renderSocial();
}

function placeUser(coords, fly) {
  if (!state.map) return;
  const latlng = [coords.lat, coords.lng];
  if (!state.userMarker) {
    const icon = L.divIcon({
      className: "user-pin",
      html: '<span class="pulse"></span>',
      iconSize: [16, 16],
      iconAnchor: [8, 8],
    });
    state.userMarker = L.marker(latlng, { icon, zIndexOffset: 800, title: "You" }).addTo(state.map);
  } else {
    state.userMarker.setLatLng(latlng);
  }
  if (fly) state.map.flyTo(latlng, 13, { duration: 0.7 });
}

function rebuildDemos(coords) {
  if (state.demoOrigin && haversineKm(state.demoOrigin, coords) < 2) return;
  state.demoOrigin = { lat: coords.lat, lng: coords.lng };
  state.demos = DEMOS.map((demo, index) => ({
    id: `demo-${index}`,
    name: demo.name,
    category: demo.category,
    lat: coords.lat + demo.dlat,
    lng: coords.lng + demo.dlng,
    note: demo.note,
    demo: true,
  }));
}

function visiblePlaces() {
  const realIds = new Set(state.businesses.map((b) => b.name.toLowerCase()));
  const filteredDemos = state.demos.filter((d) => !realIds.has(d.name.toLowerCase()));
  const all = state.businesses.concat(filteredDemos);
  const filtered = state.filter === "all" ? all : all.filter((p) => p.category === state.filter);
  return filtered
    .map((p) => ({
      ...p,
      distanceKm: state.coords ? haversineKm(state.coords, p) : null,
    }))
    .sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9));
}

function popupHtml(place) {
  const category = CATEGORIES[place.category];
  return `<div class="pop">
    <strong>${escapeHtml(place.name)}</strong>
    <div class="pop-cat">${escapeHtml(category ? category.label : place.category)}</div>
    <div class="pop-pi">Accepts Pi${place.piUsername ? ` · @${escapeHtml(place.piUsername.replace(/^@/, ""))}` : ""}</div>
    <p>${escapeHtml(place.note || place.address || "")}</p>
    <small>${place.demo ? "Sample preview pin" : "Verified on RaPid Pi"}</small>
  </div>`;
}

function renderPins() {
  const places = visiblePlaces();
  $("partner-count").textContent = String(places.length);

  if (state.pinsLayer) {
    state.pinsLayer.clearLayers();
    places.forEach((place) => {
      const color = (CATEGORIES[place.category] || {}).color || "#1eeeff";
      const icon = L.divIcon({
        className: "pin",
        html: `<span style="--pin:${color}"></span>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
        popupAnchor: [0, -8],
      });
      const marker = L.marker([place.lat, place.lng], { icon, title: place.name })
        .bindPopup(popupHtml(place))
        .addTo(state.pinsLayer);
      place.marker = marker;
    });
  }

  const list = $("biz-list");
  list.replaceChildren();
  if (!places.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No partners match this filter yet. Register a business in Join / Register.";
    list.appendChild(empty);
    return;
  }

  places.forEach((place) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "biz-card";
    const category = CATEGORIES[place.category];
    button.innerHTML = `
      <div class="biz-main">
        <strong>${escapeHtml(place.name)}</strong>
        <em>${escapeHtml(category ? category.label : place.category)}${place.demo ? " · Sample" : " · Verified"}</em>
      </div>
      <span class="distance">${escapeHtml(formatDistance(place.distanceKm))}</span>
    `;
    button.addEventListener("click", () => {
      if (!state.map) return;
      state.map.flyTo([place.lat, place.lng], 15);
      if (place.marker) place.marker.openPopup();
    });
    list.appendChild(button);
  });
}

function renderDrivers() {
  const list = $("driver-list");
  $("driver-count").textContent = String(state.drivers.length);
  list.replaceChildren();
  if (!state.drivers.length) {
    list.innerHTML = '<p class="empty">No drivers registered yet. Sign up under Join / Register.</p>';
    return;
  }
  state.drivers.slice(0, 12).forEach((d) => {
    const card = document.createElement("div");
    card.className = "biz-card";
    card.innerHTML = `
      <div class="biz-main">
        <strong>${escapeHtml(d.name)} (@${escapeHtml(d.piUsername)})</strong>
        <em>${escapeHtml(d.vehicleType)} · ${escapeHtml(d.serviceRole)}${d.city ? ` · ${escapeHtml(d.city)}` : ""}</em>
      </div>
      <span class="distance">Online</span>
    `;
    list.appendChild(card);
  });
}

function renderSocial() {
  if (state.socialLayer) {
    state.socialLayer.clearLayers();
    state.socialPioneers.forEach((p) => {
      const icon = L.divIcon({
        className: "pin",
        html: `<span style="--pin:#38e59a"></span>`,
        iconSize: [12, 12],
        iconAnchor: [6, 6],
      });
      L.marker([p.lat, p.lng], { icon })
        .bindPopup(`<div class="pop"><strong>@${escapeHtml(p.username)}</strong><p>${escapeHtml(p.statusText || "Cruising nearby")}</p></div>`)
        .addTo(state.socialLayer);
    });
    state.alerts.forEach((a) => {
      const icon = L.divIcon({
        className: "pin",
        html: `<span style="--pin:#ff5b6e"></span>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });
      L.marker([a.lat, a.lng], { icon })
        .bindPopup(`<div class="pop"><strong>${escapeHtml(a.kind)}</strong><p>${escapeHtml(a.note || "")}</p><small>By @${escapeHtml(a.username)}</small></div>`)
        .addTo(state.socialLayer);
    });
  }

  const list = $("social-list");
  list.replaceChildren();
  if (!state.socialPioneers.length && !state.alerts.length) {
    list.innerHTML = '<p class="empty">No active road alerts or visible Pioneers nearby yet.</p>';
    return;
  }

  state.socialPioneers.forEach((p) => {
    const el = document.createElement("div");
    el.className = "biz-card";
    const dist = state.coords ? formatDistance(haversineKm(state.coords, p)) : "";
    el.innerHTML = `
      <div class="biz-main">
        <strong>Pioneer @${escapeHtml(p.username)}</strong>
        <em>${escapeHtml(p.statusText || "Active on Radar (~180m privacy offset)")}</em>
      </div>
      <span class="distance">${escapeHtml(dist)}</span>
    `;
    list.appendChild(el);
  });

  state.alerts.slice(0, 25).forEach((a) => {
    const el = document.createElement("div");
    el.className = "biz-card";
    const dist = state.coords ? formatDistance(haversineKm(state.coords, a)) : "";
    el.innerHTML = `
      <div class="biz-main">
        <strong>${escapeHtml(a.kind)}</strong>
        <em>${escapeHtml(a.note || "Reported on road")} · @${escapeHtml(a.username)}</em>
      </div>
      <span class="distance">${escapeHtml(dist)}</span>
    `;
    list.appendChild(el);
  });
}

/* GPS */
function onPosition(position) {
  const firstFix = !state.coords;
  state.coords = {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: position.coords.accuracy,
  };
  const text = formatFix(state.coords);
  $("gps-radar").innerHTML = `<strong>Live GPS:</strong> ${escapeHtml(text)}`;
  $("gps-sos").textContent = text;
  $("register-gps").textContent = `Business pin will be placed at ${text}.`;
  rebuildDemos(state.coords);
  ensureMap();
  if (state.map) placeUser(state.coords, firstFix);
  renderPins();
  renderSocial();
}

function onGpsError(error) {
  const message =
    error && error.code === 1
      ? "Location permission denied. Enable GPS to see nearby pins and dispatch SOS."
      : "Waiting for GPS lock…";
  $("gps-radar").textContent = message;
  $("gps-sos").textContent = message;
}

function startGps() {
  if (!navigator.geolocation) {
    $("gps-radar").textContent = "Geolocation is not supported in this browser.";
    $("gps-sos").textContent = "Geolocation unavailable.";
    return;
  }
  navigator.geolocation.watchPosition(onPosition, onGpsError, {
    enableHighAccuracy: true,
    maximumAge: 4000,
    timeout: 15000,
  });
}

/* Data Loading */
async function loadBusinesses() {
  const data = await fetchJson("/api/businesses");
  state.businesses = Array.isArray(data.businesses) ? data.businesses : [];
  state.drivers = Array.isArray(data.drivers) ? data.drivers : [];
  renderPins();
  renderDrivers();
}

async function loadSocial() {
  const data = await fetchJson("/api/radar/social");
  state.socialPioneers = Array.isArray(data.pioneers) ? data.pioneers : [];
  state.alerts = Array.isArray(data.alerts) ? data.alerts : [];
  renderSocial();
}

/* Rides & Quotes */
function quoteKey() {
  const pickup = state.useGpsPickup ? "gps" : $("pickup").value.trim();
  return [
    state.serviceMode,
    $("vehicle-class").value,
    $("schedule-time").value,
    pickup,
    $("destination").value.trim(),
    $("ride-voucher").value.trim().toUpperCase(),
  ].join("|");
}

async function refreshQuote() {
  const pickup = $("pickup").value.trim();
  const destination = $("destination").value.trim();
  const key = quoteKey();

  if (destination.length < 2 || (pickup.length < 2 && !(state.useGpsPickup && state.coords))) {
    state.quote = null;
    state.quoteKey = "";
    $("fare-amount").innerHTML = "— <small>Pi</small>";
    $("quote-usdt").textContent = "≈ $0.00 USDT";
    $("fare-detail").textContent = "Enter pickup and destination to calculate real route distance & time.";
    return null;
  }

  $("fare-detail").textContent = "Calculating real route & Pi/USDT fare…";
  const body = {
    serviceType: state.serviceMode,
    vehicleClass: $("vehicle-class").value,
    scheduleTime: $("schedule-time").value,
    pickup: pickup || "Current GPS Location",
    destination,
    username: state.user?.username || "",
    voucherCode: $("ride-voucher").value.trim(),
  };
  if (state.useGpsPickup && state.coords) {
    body.pickupLat = state.coords.lat;
    body.pickupLng = state.coords.lng;
  }

  const quote = await postJson("/api/taxi/quote", body);
  if (quoteKey() !== key) return null;

  state.quote = quote;
  state.quoteKey = key;
  updateRateUI({ piUsdt: quote.piUsdt, source: quote.rateSource, live: quote.rateLive });

  $("fare-amount").innerHTML = `${quote.farePi.toFixed(2)} <small>Pi</small>`;
  $("quote-usdt").textContent = `≈ $${quote.fareUsdt.toFixed(2)} USDT`;

  const discountTxt = quote.appliedVoucher
    ? ` · Voucher -${quote.discountPi.toFixed(2)} π applied`
    : "";
  $("fare-detail").textContent = `${quote.distanceKm} km · ~${quote.durationMin} min (${quote.routeSource})${discountTxt}`;
  return quote;
}

let quoteTimer = 0;
function scheduleQuote() {
  state.quote = null;
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(() => {
    refreshQuote().catch((error) => {
      $("fare-detail").textContent = error.message;
    });
  }, 550);
}

function renderRideTicket(ride) {
  const box = $("ride-ticket");
  if (!ride) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = `
    <div class="row-between">
      <strong>Ride #${escapeHtml(ride.id)} Confirmed</strong>
      <span class="price-tag">${Number(ride.farePi).toFixed(2)} π</span>
    </div>
    <p class="fine">Assigned Driver: <strong>${escapeHtml(ride.driverName || "Dispatch Pool")}</strong>${ride.driverPi ? ` (@${escapeHtml(ride.driverPi)})` : ""}</p>
    <p class="fine">Vehicle: ${escapeHtml(ride.driverVehicle || ride.vehicleClass)} · ${escapeHtml(ride.pickup)} → ${escapeHtml(ride.destination)}</p>
    ${ride.driverPi ? `<button type="button" class="ghost-btn full-btn" id="prefill-tip-btn">Rate &amp; Tip @${escapeHtml(ride.driverPi)}</button>` : ""}
  `;
  const btn = $("prefill-tip-btn");
  if (btn && ride.driverPi) {
    btn.addEventListener("click", () => {
      $("tip-driver").value = `@${ride.driverPi}`;
      $("tip-driver").focus();
      toast(`Prefilled @${ride.driverPi} for rating & tip.`);
    });
  }
}

function renderSosTicket(sos) {
  const box = $("sos-ticket");
  if (!sos) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = `
    <div class="row-between">
      <strong>SOS #${escapeHtml(sos.id)} Dispatched${sos.priority ? " · PRIORITY" : ""}</strong>
      <span class="price-tag">${Number(sos.amountPi).toFixed(2)} π</span>
    </div>
    <p class="fine">Service: <strong>${escapeHtml(sos.serviceTitle)}</strong></p>
    <p class="fine">Assigned Unit: <strong>${escapeHtml(sos.assignedProvider || "RaPid Dispatch")}</strong></p>
  `;
}

/* Pi Miles & Activity */
function renderPioneer(pioneer) {
  if (!pioneer) return;
  state.pioneer = pioneer;
  $("miles-balance").innerHTML = `${pioneer.miles} <small>Miles</small>`;
  $("miles-tier").textContent = `${pioneer.tier} · ${pioneer.multiplier}x`;
  $("my-ref-code").value = `@${pioneer.username}`;

  const progress = pioneer.nextTier
    ? Math.min(100, Math.max(8, Math.round((pioneer.miles / (pioneer.miles + pioneer.milesToNextTier)) * 100)))
    : 100;
  $("tier-progress").style.width = `${progress}%`;
  $("miles-next").textContent = pioneer.nextTier
    ? `${pioneer.milesToNextTier} Miles to ${pioneer.nextTier} · Current perk: ${pioneer.tierPerk}`
    : `Max Tier Unlocked · ${pioneer.tierPerk}`;

  const passCount = Number(pioneer.prioritySosPasses || 0);
  $("sos-pass-count").textContent = String(passCount);
  $("sos-priority-row").hidden = passCount <= 0;
  if (passCount <= 0) $("sos-use-priority").checked = false;

  const badgeList = $("badge-list");
  badgeList.replaceChildren();
  (pioneer.badges || ["Early Pioneer"]).forEach((b) => {
    const span = document.createElement("span");
    span.className = "badge-pill";
    span.textContent = b;
    badgeList.appendChild(span);
  });

  const voucherList = $("voucher-list");
  voucherList.replaceChildren();
  const activeVouchers = (pioneer.vouchers || []).filter((v) => v.status === "active");
  if (!activeVouchers.length) {
    voucherList.innerHTML = '<p class="empty">No active vouchers yet. Redeem Pi Miles above.</p>';
  } else {
    activeVouchers.forEach((v) => {
      const card = document.createElement("div");
      card.className = "card-box compact-card";
      card.innerHTML = `
        <div class="row-between">
          <strong>${escapeHtml(v.title)}</strong>
          <span class="price-tag">${escapeHtml(v.code)}</span>
        </div>
        ${v.discountPi > 0 && v.rewardType === "ride_discount_2pi"
          ? `<button type="button" class="ghost-btn full-btn">Apply ${v.discountPi} π to Next Ride</button>`
          : `<span class="fine">Active on your Pioneer account</span>`}
      `;
      const applyBtn = card.querySelector("button");
      if (applyBtn) {
        applyBtn.addEventListener("click", () => {
          $("ride-voucher").value = v.code;
          showTab("taxi");
          scheduleQuote();
          toast(`Applied voucher ${v.code}`);
        });
      }
      voucherList.appendChild(card);
    });
  }

  const historyList = $("miles-history");
  historyList.replaceChildren();
  const history = pioneer.history || [];
  if (!history.length) {
    historyList.innerHTML = '<p class="empty">No Pi Miles activity yet.</p>';
  } else {
    history.forEach((h) => {
      const item = document.createElement("div");
      item.className = "biz-card";
      const sign = h.delta >= 0 ? "+" : "";
      item.innerHTML = `
        <div class="biz-main">
          <strong>${escapeHtml(h.reason)}</strong>
          <em>${new Date(h.createdAt).toLocaleString()}</em>
        </div>
        <span class="distance">${sign}${h.delta}</span>
      `;
      historyList.appendChild(item);
    });
  }
}

async function loadPioneer(username) {
  if (!username) return;
  const data = await fetchJson(`/api/miles/${encodeURIComponent(username)}`);
  if (data.pioneer) renderPioneer(data.pioneer);
}

async function loadActivity(username) {
  if (!username) return;
  const data = await fetchJson(`/api/activity/${encodeURIComponent(username)}`);
  const careBox = $("care-active");
  careBox.replaceChildren();
  const careOrders = Array.isArray(data.care) ? data.care : [];
  if (careOrders.length) {
    const label = document.createElement("h3");
    label.className = "section-label";
    label.textContent = "Your Care Plans & Bookings";
    careBox.appendChild(label);
    careOrders.slice(0, 5).forEach((c) => {
      const el = document.createElement("div");
      el.className = "biz-card";
      el.innerHTML = `
        <div class="biz-main">
          <strong>${escapeHtml(c.planTitle)}</strong>
          <em>${c.expiresAt ? `Active until ${new Date(c.expiresAt).toLocaleDateString()}` : "Booked on-demand"}</em>
        </div>
        <span class="distance">${Number(c.amountPi).toFixed(0)} π</span>
      `;
      careBox.appendChild(el);
    });
  }
  if (Array.isArray(data.rides) && data.rides.length) {
    renderRideTicket(data.rides[0]);
  }
  if (Array.isArray(data.sos) && data.sos.length) {
    renderSosTicket(data.sos[0]);
  }
}

/* Legal Modal */
async function openLegal(name) {
  const title = name === "terms" ? "Terms of Service" : "Privacy Policy";
  const file = name === "terms" ? "/terms.html" : "/privacy.html";
  const dialog = $("legal-dialog");
  $("legal-title").textContent = title;
  $("legal-body").textContent = "Loading…";
  if (!dialog.open) dialog.showModal();
  try {
    const response = await fetch(file);
    if (!response.ok) throw new Error("Could not load legal document.");
    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const card = doc.querySelector(".card") || doc.body;
    $("legal-body").innerHTML = card.innerHTML;
  } catch (error) {
    $("legal-body").textContent = error.message;
  }
}

/* Event Bindings */
function bind() {
  // Main bottom tabs
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => showTab(tab.dataset.tab));
  });

  // Subtabs
  document.querySelectorAll(".subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const panel = btn.closest(".panel");
      panel.querySelectorAll(".subtab").forEach((b) => b.classList.toggle("active", b === btn));
      panel.querySelectorAll(".subpanel").forEach((s) => s.classList.toggle("active", s.id === `sub-${btn.dataset.sub}`));
      if (btn.dataset.sub === "radar-map") {
        setTimeout(() => state.map && state.map.invalidateSize(), 60);
      }
    });
  });

  // Connect Pi Wallet
  $("connect-btn").addEventListener("click", async () => {
    const button = $("connect-btn");
    button.disabled = true;
    try {
      await connectWallet();
    } catch (error) {
      toast(error.message || "Could not connect Pi Wallet.", true);
    } finally {
      button.disabled = false;
    }
  });

  // Radar filters
  document.querySelectorAll("[data-filter]").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.filter = chip.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach((c) => c.classList.toggle("active", c === chip));
      renderPins();
    });
  });

  $("recenter").addEventListener("click", () => {
    if (!state.coords) return toast("Waiting for GPS lock…");
    ensureMap();
    placeUser(state.coords, true);
  });

  // Presence Opt-In
  async function savePresence() {
    const visible = $("presence-toggle").checked;
    if (visible && !state.user?.username) {
      $("presence-toggle").checked = false;
      toast("Connect your Pi Wallet to share presence.", true);
      return;
    }
    if (visible && !state.coords) {
      $("presence-toggle").checked = false;
      toast("GPS lock required before enabling Pioneer Presence.", true);
      return;
    }
    try {
      const data = await postJson("/api/radar/presence", {
        username: state.user?.username,
        visible,
        statusText: $("presence-status").value.trim(),
        lat: state.coords?.lat,
        lng: state.coords?.lng,
      });
      setStatus(
        "presence-info",
        data.visible ? "Presence active (~180m privacy offset applied)." : "Ghost Mode active (hidden).",
        data.visible ? "ok" : ""
      );
      await loadSocial();
    } catch (error) {
      setStatus("presence-info", error.message, "error");
      toast(error.message, true);
    }
  }
  $("presence-toggle").addEventListener("change", savePresence);
  $("presence-save").addEventListener("click", savePresence);

  // Road Alerts (+10 Pi Miles)
  $("post-alert-btn").addEventListener("click", async () => {
    if (!state.coords) {
      toast("GPS lock is required to pin a road alert.", true);
      return;
    }
    const btn = $("post-alert-btn");
    btn.disabled = true;
    try {
      const data = await postJson("/api/radar/alerts", {
        username: state.user?.username || "",
        kind: $("alert-kind").value,
        note: $("alert-note").value.trim(),
        lat: state.coords.lat,
        lng: state.coords.lng,
      });
      $("alert-note").value = "";
      if (data.milesAwarded > 0) {
        toast(`Alert posted! +${data.milesAwarded} Pi Miles credited.`);
        setStatus("alert-status", `Alert live · +${data.milesAwarded} Pi Miles earned.`, "ok");
        if (state.user?.username) await loadPioneer(state.user.username);
      } else {
        toast("Alert posted on Radar.");
        setStatus("alert-status", "Alert live (connect Pi Wallet to earn +10 Pi Miles).", "ok");
      }
      await loadSocial();
    } catch (error) {
      setStatus("alert-status", error.message, "error");
      toast(error.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Business Registration
  $("register-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!state.coords) return toast("Allow GPS so your business can be pinned.", true);
    const btn = $("register-btn");
    btn.disabled = true;
    try {
      const data = await postJson("/api/businesses", {
        name: $("biz-name").value,
        category: $("biz-category").value,
        address: $("biz-address").value,
        piUsername: $("biz-pi").value,
        note: $("biz-note").value,
        lat: state.coords.lat,
        lng: state.coords.lng,
      });
      state.businesses.unshift(data.business);
      renderPins();
      event.target.reset();
      toast(`${data.business.name} pinned on RaPid Radar.`);
    } catch (error) {
      toast(error.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Driver Registration
  $("driver-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const btn = $("driver-btn");
    btn.disabled = true;
    try {
      const data = await postJson("/api/drivers", {
        name: $("drv-name").value,
        piUsername: $("drv-pi").value,
        vehicleType: $("drv-vehicle").value,
        serviceRole: $("drv-role").value,
        city: $("drv-city").value,
      });
      state.drivers.unshift(data.driver);
      renderDrivers();
      event.target.reset();
      toast(`Driver @${data.driver.piUsername} registered for dispatch.`);
    } catch (error) {
      toast(error.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Ride Modes & Quote Inputs
  document.querySelectorAll("[data-service-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.serviceMode = btn.dataset.serviceMode;
      document.querySelectorAll("[data-service-mode]").forEach((b) => b.classList.toggle("active", b === btn));
      scheduleQuote();
    });
  });

  $("use-gps").addEventListener("click", () => {
    if (!state.coords) return toast("GPS is not locked yet.", true);
    state.useGpsPickup = true;
    $("pickup").value = "My GPS Location";
    scheduleQuote();
  });

  $("pickup").addEventListener("input", () => {
    if ($("pickup").value.trim() !== "My GPS Location") state.useGpsPickup = false;
    scheduleQuote();
  });
  $("destination").addEventListener("input", scheduleQuote);
  $("vehicle-class").addEventListener("change", scheduleQuote);
  $("schedule-time").addEventListener("change", scheduleQuote);
  $("apply-voucher-btn").addEventListener("click", () => {
    refreshQuote().catch((err) => toast(err.message, true));
  });

  // Book & Pay Ride
  $("taxi-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.paying) return;
    const btn = $("book-btn");
    const status = $("taxi-status");
    state.paying = true;
    btn.disabled = true;
    try {
      setStatus(status, "Calculating final Pi fare…");
      const quote = await refreshQuote();
      if (!quote) {
        setStatus(status, "Enter pickup and destination first.", "error");
        return;
      }
      const payment = await payWithPi({
        amount: quote.farePi,
        memo: `RaPid ${quote.serviceLabel}`,
        purpose: "taxi",
        metadata: {
          type: "taxi",
          serviceType: quote.serviceType,
          vehicleClass: quote.vehicleClass,
          scheduleTime: quote.scheduleTime,
          pickup: $("pickup").value.trim(),
          destination: $("destination").value.trim(),
          distanceKm: quote.distanceKm,
          durationMin: quote.durationMin,
          voucherCode: quote.appliedVoucher?.code || "",
        },
        statusEl: status,
      });
      const ride = payment.result?.fulfillment?.ride;
      if (ride) renderRideTicket(ride);
      setStatus(status, `Confirmed & Dispatched · Tx ${String(payment.txid).slice(0, 10)}…`, "ok");
      toast("Ride paid with Pi & driver assigned!");
    } catch (error) {
      if (error.code !== "cancel") setStatus(status, error.message, "error");
    } finally {
      state.paying = false;
      btn.disabled = false;
    }
  });

  // Rating & Tip
  document.querySelectorAll(".star-btn").forEach((s) => {
    s.addEventListener("click", () => {
      state.tipStars = Number(s.dataset.stars || 5);
      document.querySelectorAll(".star-btn").forEach((x) => {
        x.classList.toggle("active", Number(x.dataset.stars) <= state.tipStars);
      });
    });
  });

  document.querySelectorAll(".tip-chip").forEach((c) => {
    c.addEventListener("click", () => {
      state.tipAmount = Number(c.dataset.tip || 1);
      document.querySelectorAll(".tip-chip").forEach((x) => x.classList.toggle("active", x === c));
    });
  });

  $("tip-btn").addEventListener("click", async () => {
    if (state.paying) return;
    const drv = $("tip-driver").value.trim();
    const btn = $("tip-btn");
    state.paying = true;
    btn.disabled = true;
    try {
      const payment = await payWithPi({
        amount: state.tipAmount,
        memo: `RaPid ${state.tipStars}★ tip${drv ? ` for ${drv}` : ""}`,
        purpose: "tip",
        metadata: { type: "tip", driver: drv, stars: state.tipStars },
        statusEl: $("tip-status"),
      });
      setStatus("tip-status", `Sent ${state.tipAmount} π tip (${state.tipStars}★). Tx ${String(payment.txid).slice(0, 10)}…`, "ok");
      toast("Rating & Pi tip sent!");
    } catch (error) {
      if (error.code !== "cancel") setStatus("tip-status", error.message, "error");
    } finally {
      state.paying = false;
      btn.disabled = false;
    }
  });

  // SOS Cards & Dispatch
  function getSelectedSosAmount(svc) {
    if (!svc) return 0;
    if ($("sos-market-mode")?.checked) {
      return Math.max(svc.price, Math.round(svc.usdtBenchmark / state.rate.piUsdt));
    }
    return svc.price;
  }

  function refreshSosSelectionText() {
    const svc = state.sos ? SOS_SERVICES[state.sos] : null;
    if (!svc) return;
    const payPi = getSelectedSosAmount(svc);
    const payUsdt = (payPi * state.rate.piUsdt).toFixed(2);
    setStatus(
      "sos-status",
      `${svc.title} · Pay ${payPi} π (≈ $${payUsdt} USDT) · Real job value ~$${svc.usdtBenchmark} · ETA ${svc.eta}`
    );
  }

  document.querySelectorAll(".sos-card").forEach((card) => {
    card.addEventListener("click", () => {
      state.sos = card.dataset.service;
      document.querySelectorAll(".sos-card").forEach((c) => c.classList.toggle("active", c === card));
      refreshSosSelectionText();
    });
  });

  $("sos-market-mode")?.addEventListener("change", refreshSosSelectionText);

  $("sos-btn").addEventListener("click", async () => {
    if (state.paying) return;
    const svc = state.sos ? SOS_SERVICES[state.sos] : null;
    if (!svc) {
      setStatus("sos-status", "Select an SOS roadside service first.", "error");
      return;
    }
    if (!state.coords) {
      setStatus("sos-status", "Live GPS coordinates are required for SOS dispatch.", "error");
      return;
    }
    const payAmount = getSelectedSosAmount(svc);
    const btn = $("sos-btn");
    state.paying = true;
    btn.disabled = true;
    try {
      const payment = await payWithPi({
        amount: payAmount,
        memo: svc.memo,
        purpose: "sos",
        metadata: {
          type: "sos",
          kind: state.sos,
          lat: state.coords.lat,
          lng: state.coords.lng,
          vehicleInfo: $("sos-vehicle").value.trim(),
          issueNote: $("sos-note").value.trim(),
          usePriorityPass: $("sos-use-priority").checked,
          marketRateMode: Boolean($("sos-market-mode")?.checked),
        },
        statusEl: $("sos-status"),
      });
      const sos = payment.result?.fulfillment?.sos;
      if (sos) renderSosTicket(sos);
      setStatus("sos-status", `${svc.title} dispatched! Tx ${String(payment.txid).slice(0, 10)}…`, "ok");
      toast("SOS dispatched & paid in Pi!");
    } catch (error) {
      if (error.code !== "cancel") setStatus("sos-status", error.message, "error");
    } finally {
      state.paying = false;
      btn.disabled = false;
    }
  });

  // Care Plans & On-Demand Jobs
  document.querySelectorAll(".plan-buy").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (state.paying) return;
      state.paying = true;
      btn.disabled = true;
      try {
        const price = Number(btn.dataset.price);
        const plan = btn.dataset.plan;
        const planKey = btn.dataset.planKey;
        const payment = await payWithPi({
          amount: price,
          memo: `RaPid ${plan}`,
          purpose: "care",
          metadata: {
            type: "care",
            planKey,
            plan,
            vehicleInfo: $("care-vehicle").value.trim(),
          },
          statusEl: $("plan-status"),
        });
        setStatus("plan-status", `${plan} activated! Tx ${String(payment.txid).slice(0, 10)}…`, "ok");
        toast(`${plan} confirmed in Pi!`);
      } catch (error) {
        if (error.code !== "cancel") setStatus("plan-status", error.message, "error");
      } finally {
        state.paying = false;
        btn.disabled = false;
      }
    });
  });

  // Pi Miles: Copy Referral, Claim Referral, Redeem Rewards
  $("copy-ref-btn").addEventListener("click", async () => {
    const val = $("my-ref-code").value;
    if (!state.user?.username) return toast("Connect your Pi Wallet first.", true);
    try {
      await navigator.clipboard.writeText(val);
      toast(`Copied referral code ${val}`);
    } catch {
      toast(`Your referral code is ${val}`);
    }
  });

  $("claim-ref-btn").addEventListener("click", async () => {
    if (!state.user?.username) return toast("Connect your Pi Wallet first.", true);
    const btn = $("claim-ref-btn");
    btn.disabled = true;
    try {
      const res = await postJson("/api/miles/referral", {
        username: state.user.username,
        referrer: $("claim-ref-input").value.trim(),
      });
      renderPioneer(res.pioneer);
      $("claim-ref-input").value = "";
      setStatus("ref-status", `Claimed! +250 Miles added to both accounts.`, "ok");
      toast("+250 Pi Miles referral bonus credited!");
    } catch (error) {
      setStatus("ref-status", error.message, "error");
      toast(error.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  document.querySelectorAll(".redeem-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.user?.username) return toast("Connect your Pi Wallet first.", true);
      btn.disabled = true;
      try {
        const res = await postJson("/api/miles/redeem", {
          username: state.user.username,
          offerKey: btn.dataset.offer,
        });
        renderPioneer(res.pioneer);
        setStatus("redeem-status", `Redeemed ${res.reward}! Code: ${res.code}`, "ok");
        toast(`Redeemed ${res.reward} (${res.code})`);
      } catch (error) {
        setStatus("redeem-status", error.message, "error");
        toast(error.message, true);
      } finally {
        btn.disabled = false;
      }
    });
  });

  // Legal modal
  document.querySelectorAll("[data-legal]").forEach((link) => {
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      openLegal(link.dataset.legal);
    });
  });
  $("legal-close").addEventListener("click", () => $("legal-dialog").close());
  $("legal-dialog").addEventListener("click", (event) => {
    if (event.target === $("legal-dialog")) $("legal-dialog").close();
  });

  if (location.pathname === "/privacy" || location.pathname === "/privacy.html") openLegal("privacy");
  if (location.pathname === "/terms" || location.pathname === "/terms.html") openLegal("terms");
}

async function boot() {
  bind();
  ensureMap();
  startGps();

  try {
    const health = await fetchJson("/api/health");
    if (health.rate) updateRateUI(health.rate);
    if (!health.hasApiKey) {
      $("config-banner").hidden = false;
    } else if (!health.dbConfigured) {
      $("config-banner").hidden = false;
      $("config-banner").innerHTML =
        "<strong>Database Notice:</strong> Set <code>DATABASE_URL</code> or <code>POSTGRES_URL</code> in Vercel to persist data.";
    } else {
      $("config-banner").hidden = true;
    }
  } catch {
    $("config-banner").hidden = false;
    $("config-banner").textContent = "RaPid API is currently unreachable.";
  }

  await Promise.allSettled([loadBusinesses(), loadSocial()]);
}

boot();
