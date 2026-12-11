const CATEGORIES = {
  garage: { label: "Garage", color: "#b026ff" },
  tires: { label: "Tire center", color: "#f5c542" },
  parts: { label: "Auto parts", color: "#22f0ff" },
  food: { label: "Food & Takeaway", color: "#ff7b54" },
  supermarket: { label: "Supermarket", color: "#4ade80" },
  carwash: { label: "Car Wash", color: "#38bdf8" },
  ev: { label: "EV Charge", color: "#a3e635" },
  rental: { label: "Car Share", color: "#f472b6" },

};

const SOS_SERVICES = {
  "flat-tire": { title: "Flat Tire", price: 8, memo: "RaPid SOS flat tire" },
  "dead-battery": { title: "Dead Battery", price: 6, memo: "RaPid SOS dead battery" },
  towing: { title: "Towing", price: 25, memo: "RaPid SOS towing" },
  "urgent-part": { title: "Urgent Part Delivery", price: 12, memo: "RaPid SOS urgent part" },
  "fuel-boost": { title: "Fuel / EV Boost", price: 10, memo: "RaPid SOS fuel or EV boost" },
  lockout: { title: "Lockout Help", price: 9, memo: "RaPid SOS lockout help" },

};

const DEMOS = [
  { name: "Helix Motor Works", category: "garage", dlat: 0.0062, dlng: 0.0041, note: "Diagnostics and brakes. Sample pin." },
  { name: "Aurora Tire Atelier", category: "tires", dlat: -0.0048, dlng: 0.0072, note: "Mobile tire fitment. Sample pin." },
  { name: "Circuit Parts Depot", category: "parts", dlat: 0.0033, dlng: -0.0065, note: "Same-hour parts counter. Sample pin." },
  { name: "Violet Street Garage", category: "garage", dlat: -0.0071, dlng: -0.0024, note: "Night bay. Sample pin." },
  { name: "Goldline Tire Bay", category: "tires", dlat: 0.0084, dlng: -0.0038, note: "Balancing and run-flats. Sample pin." },
  { name: "Northline Auto Parts", category: "parts", dlat: -0.0022, dlng: 0.0091, note: "OEM and aftermarket. Sample pin." },
];

const state = {
  user: null,
  coords: null,
  map: null,
  userMarker: null,
  pinsLayer: null,
  businesses: [],
  demos: [],
  demoOrigin: null,
  filter: "all",
  quote: null,
  quoteKey: "",
  useGpsPickup: false,
  sos: null,
  paying: false,
};

const $ = (id) => document.getElementById(id);

function toast(message) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  $("toasts").appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 250);
  }, 3800);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char]));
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
  if (!coords) return "Location unavailable. Allow GPS to use the radar, taxi pickup, and SOS.";
  const ns = coords.lat >= 0 ? "N" : "S";
  const ew = coords.lng >= 0 ? "E" : "W";
  const acc = Number.isFinite(coords.accuracy) ? ` · ±${Math.round(coords.accuracy)} m` : "";
  return `${Math.abs(coords.lat).toFixed(5)}° ${ns}, ${Math.abs(coords.lng).toFixed(5)}° ${ew}${acc}`;
}

function piReady() {
  return window.Pi && typeof Pi.authenticate === "function" && typeof Pi.createPayment === "function";
}

async function onIncompletePaymentFound(payment) {
  const paymentId = payment && (payment.identifier || payment.paymentId);
  const txid = payment && payment.transaction && payment.transaction.txid;
  try {
    if (paymentId && txid) {
      await postJson("/api/payments/complete", { paymentId, txid });
      toast("Incomplete Pi payment completed.");
    } else if (paymentId) {
      await postJson("/api/payments/approve", { paymentId });
      toast("Incomplete Pi payment submitted for approval.");
    }
  } catch (error) {
    toast(error.message);
  }
}

function renderWallet() {
  const button = $("connect-btn");
  const status = $("wallet-status");
  if (state.user && state.user.username) {
    button.textContent = `@${state.user.username}`;
    button.classList.add("connected");
    button.setAttribute("aria-label", `Connected Pi wallet @${state.user.username}. Connect again`);
    status.textContent = `Connected as @${state.user.username}`;
  } else {
    button.textContent = "Connect Pi Wallet";
    button.classList.remove("connected");
    button.removeAttribute("aria-label");
    status.textContent = "";
  }
}

async function connectWallet() {
  if (!piReady()) {
    throw new Error("Open RaPid in the Pi Browser to connect a wallet. The sandbox SDK is not available in this browser.");
  }
  const auth = await Pi.authenticate(["username", "payments"], onIncompletePaymentFound);
  state.user = auth.user || null;
  renderWallet();
  toast(state.user && state.user.username ? `Connected as @${state.user.username}` : "Pi wallet connected.");
  return auth;
}

async function payWithPi({ amount, memo, metadata, statusEl }) {
  if (!piReady()) {
    throw new Error("Open RaPid in the Pi Browser. Pi.createPayment is only available there.");
  }
  if (!state.user) await connectWallet();
  const setStatus = (text) => {
    if (statusEl) statusEl.textContent = text;
  };
  setStatus("Confirm the payment in Pi…");
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error(String(error || "Pi payment failed.")));
    };
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      Pi.createPayment(
        { amount: Number(amount), memo, metadata },
        {
          onReadyForServerApproval: async (paymentId) => {
            setStatus("Approving on RaPid…");
            try {
              await postJson("/api/payments/approve", { paymentId });
            } catch (error) {
              fail(error);
            }
          },
          onReadyForServerCompletion: async (paymentId, txid) => {
            setStatus("Completing payment…");
            try {
              const result = await postJson("/api/payments/complete", { paymentId, txid });
              succeed({ paymentId, txid, result });
            } catch (error) {
              fail(error);
            }
          },
          onCancel: () => fail(Object.assign(new Error("Payment cancelled."), { code: "cancel" })),
          onError: (error) => fail(new Error((error && error.message) || "Pi payment failed.")),
        }
      );
    } catch (error) {
      fail(error);
    }
  });
}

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
      $("gps-radar").textContent = "Map library failed to load. Check your connection and reload.";
    }
    return;
  }
  state.map = L.map("map", { zoomControl: true, attributionControl: true }).setView([20, 0], 2);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    subdomains: "abc",
    maxZoom: 19,
  }).addTo(state.map);

  state.pinsLayer = L.layerGroup().addTo(state.map);
  if (state.coords) placeUser(state.coords, true);
  renderPins();
}

function placeUser(coords, fly) {
  if (!state.map) return;
  const latlng = [coords.lat, coords.lng];
  if (!state.userMarker) {
    const icon = L.divIcon({
      className: "user-pin",
      html: '<span class="pulse"></span>',
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });
    state.userMarker = L.marker(latlng, { icon, zIndexOffset: 800, title: "You" }).addTo(state.map);
  } else {
    state.userMarker.setLatLng(latlng);
  }
  if (fly) state.map.flyTo(latlng, 14, { duration: 0.8 });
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
    acceptsPi: true,
  }));
}

function visiblePlaces() {
  const all = state.businesses.concat(state.demos);
  const filtered = state.filter === "all" ? all : all.filter((place) => place.category === state.filter);
  return filtered
    .map((place) => ({
      ...place,
      distanceKm: state.coords ? haversineKm(state.coords, place) : null,
    }))
    .sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9));
}

function popupHtml(place) {
  const category = CATEGORIES[place.category];
  return `<div class="pop">
    <strong>${escapeHtml(place.name)}</strong>
    <div class="pop-cat">${escapeHtml(category ? category.label : place.category)}</div>
    <div class="pop-pi">Accepts Pi</div>
    <p>${escapeHtml(place.note || place.address || "")}</p>
    <small>${place.demo ? "Sample pin near you — not a live business" : "Registered on RaPid"}</small>
  </div>`;
}

function renderPins() {
  const places = visiblePlaces();
  if (state.pinsLayer) {
    state.pinsLayer.clearLayers();
    places.forEach((place) => {
      const color = (CATEGORIES[place.category] || {}).color || "#22f0ff";
      const icon = L.divIcon({
        className: "pin",
        html: `<span style="--pin:${color}"></span>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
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
    empty.textContent = state.coords
      ? "No places for this filter."
      : "Allow location to drop sample partners around you, or register a business once GPS locks.";
    list.appendChild(empty);
    return;
  }
  places.forEach((place) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "biz-card";
    const category = CATEGORIES[place.category];
    const title = document.createElement("strong");
    title.textContent = place.name;
    const meta = document.createElement("em");
    meta.textContent = `${category ? category.label : place.category}${place.demo ? " · Sample" : ""}`;
    const distance = document.createElement("span");
    distance.className = "distance";
    distance.textContent = formatDistance(place.distanceKm);
    button.append(title, distance, meta);
    button.addEventListener("click", () => {
      if (!state.map) return;
      state.map.flyTo([place.lat, place.lng], 16);
      if (place.marker) place.marker.openPopup();
    });
    list.appendChild(button);
  });
}

function onPosition(position) {
  state.coords = {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: position.coords.accuracy,
  };
  const text = formatFix(state.coords);
  $("gps-radar").innerHTML = `<strong>Live GPS</strong> ${escapeHtml(text)}`;
  $("gps-sos").textContent = text;
  $("register-gps").textContent = `Pin will be placed at ${text}.`;
  rebuildDemos(state.coords);
  ensureMap();
  if (state.map) placeUser(state.coords, !state.userMarker);
  renderPins();
}

function onGpsError(error) {
  const message = error && error.code === 1
    ? "Location permission denied. Enable GPS to see nearby pins and request SOS help."
    : "Still searching for GPS…";
  $("gps-radar").textContent = message;
  $("gps-sos").textContent = message;
}

function startGps() {
  if (!navigator.geolocation) {
    onGpsError({ code: 0 });
    $("gps-radar").textContent = "This browser does not provide geolocation.";
    return;
  }
  navigator.geolocation.watchPosition(onPosition, onGpsError, {
    enableHighAccuracy: true,
    maximumAge: 4000,
    timeout: 15000,
  });
}

async function loadBusinesses() {
  const response = await fetch("/api/businesses");
  const data = await response.json();
  state.businesses = Array.isArray(data.businesses) ? data.businesses : [];
  renderPins();
}

function quoteKey() {
  const pickup = state.useGpsPickup ? "gps" : $("pickup").value.trim();
  return `${pickup}|${$("destination").value.trim()}`;
}

async function refreshQuote() {
  const pickup = $("pickup").value.trim();
  const destination = $("destination").value.trim();
  const key = quoteKey();
  if (destination.length < 2 || (pickup.length < 2 && !(state.useGpsPickup && state.coords))) {
    state.quote = null;
    state.quoteKey = "";
    $("fare-amount").innerHTML = "— <small>Pi</small>";
    $("fare-detail").textContent = "Enter both places to estimate distance and fare.";
    return null;
  }
  $("fare-detail").textContent = "Estimating route…";
  const body = { pickup: pickup || "My location", destination };
  if (state.useGpsPickup && state.coords) {
    body.pickupLat = state.coords.lat;
    body.pickupLng = state.coords.lng;
  }
  const quote = await postJson("/api/taxi/quote", body);
  if (quoteKey() !== key) return null;
  state.quote = quote;
  state.quoteKey = key;
  $("fare-amount").innerHTML = `${quote.farePi.toFixed(2)} <small>Pi</small>`;
  const duration = quote.durationMin ? ` · about ${quote.durationMin} min` : "";
  const approx = quote.approximate ? " Approximate straight-line route." : "";
  $("fare-detail").textContent = `${quote.distanceKm} km${duration}.${approx}`;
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
  }, 700);
}

function selectedSos() {
  return state.sos ? SOS_SERVICES[state.sos] : null;
}

async function openLegal(name) {
  const title = name === "terms" ? "Terms of Service" : "Privacy Policy";
  const file = name === "terms" ? "terms.html" : "privacy.html";
  const dialog = $("legal-dialog");
  $("legal-title").textContent = title;
  $("legal-body").textContent = "Loading…";
  if (!dialog.open) dialog.showModal();
  try {
    const response = await fetch(`/legal/${file}`);
    if (!response.ok) throw new Error("Could not load this page.");
    $("legal-body").innerHTML = await response.text();
  } catch (error) {
    $("legal-body").textContent = error.message;
  }
}

function bind() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => showTab(tab.dataset.tab));
  });

  document.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.filter = chip.dataset.filter;
      document.querySelectorAll(".chip").forEach((item) => {
        const on = item === chip;
        item.classList.toggle("active", on);
        item.setAttribute("aria-pressed", on ? "true" : "false");
      });
      renderPins();
    });
  });

  $("connect-btn").addEventListener("click", async () => {
    const button = $("connect-btn");
    button.disabled = true;
    try {
      await connectWallet();
    } catch (error) {
      toast(error.message || "Could not connect Pi.");
    } finally {
      button.disabled = false;
    }
  });

  $("recenter").addEventListener("click", () => {
    if (!state.coords) {
      toast("Waiting for GPS.");
      return;
    }
    ensureMap();
    placeUser(state.coords, true);
  });

  $("register-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!state.coords) {
      toast("Allow location so the business can be pinned.");
      return;
    }
    const button = $("register-btn");
    button.disabled = true;
    try {
      const payload = {
        name: $("biz-name").value,
        category: $("biz-category").value,
        address: $("biz-address").value,
        piUsername: $("biz-pi").value,
        note: $("biz-note").value,
        lat: state.coords.lat,
        lng: state.coords.lng,
      };
      const data = await postJson("/api/businesses", payload);
      state.businesses.push(data.business);
      renderPins();
      event.target.reset();
      toast(`${data.business.name} is on the radar.`);
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
    }
  });

  $("use-gps").addEventListener("click", () => {
    if (!state.coords) {
      toast("GPS is not ready yet.");
      return;
    }
    state.useGpsPickup = true;
    $("pickup").value = "My location";
    scheduleQuote();
  });
  $("pickup").addEventListener("input", () => {
    if ($("pickup").value.trim() !== "My location") state.useGpsPickup = false;
    scheduleQuote();
  });
  $("destination").addEventListener("input", scheduleQuote);

  $("taxi-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.paying) return;
    const button = $("book-btn");
    const status = $("taxi-status");
    state.paying = true;
    button.disabled = true;
    try {
      status.textContent = "Checking the fare…";
      const quote = await refreshQuote();
      if (!quote) {
        status.textContent = "Add a pickup and destination first.";
        return;
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const payment = await payWithPi({
        amount: quote.farePi,
        memo: "RaPid taxi",
        metadata: {
          service: "taxi",
          pickup: $("pickup").value.trim(),
          destination: $("destination").value.trim(),
          distanceKm: quote.distanceKm,
          approximate: quote.approximate,
        },
        statusEl: status,
      });
      status.textContent = `Booked. Tx ${String(payment.txid).slice(0, 10)}…`;
      toast("Taxi paid with Pi.");
    } catch (error) {
      status.textContent = error.code === "cancel" ? "Payment cancelled." : error.message;
      if (error.code !== "cancel") toast(error.message);
    } finally {
      state.paying = false;
      button.disabled = false;
    }
  });

  document.querySelectorAll(".sos-card").forEach((card) => {
    card.addEventListener("click", () => {
      state.sos = card.dataset.service;
      document.querySelectorAll(".sos-card").forEach((item) => {
        item.classList.toggle("active", item === card);
      });
      const service = selectedSos();
      $("sos-status").textContent = service ? `${service.title} selected · ${service.price} Pi` : "";
    });
  });

  $("sos-btn").addEventListener("click", async () => {
    if (state.paying) return;
    const service = selectedSos();
    const status = $("sos-status");
    if (!service) {
      status.textContent = "Choose Flat Tire, Dead Battery, Towing, or Urgent Part Delivery.";
      return;
    }
    if (!state.coords) {
      status.textContent = "Live GPS is required so help can find you.";
      return;
    }
    const button = $("sos-btn");
    state.paying = true;
    button.disabled = true;
    try {
      const payment = await payWithPi({
        amount: service.price,
        memo: service.memo,
        metadata: {
          service: "sos",
          kind: state.sos,
          lat: state.coords.lat,
          lng: state.coords.lng,
          accuracy: state.coords.accuracy,
        },
        statusEl: status,
      });
      status.textContent = `${service.title} requested. Tx ${String(payment.txid).slice(0, 10)}…`;
      toast("Help request paid with Pi.");
    } catch (error) {
      status.textContent = error.code === "cancel" ? "Payment cancelled." : error.message;
      if (error.code !== "cancel") toast(error.message);
    } finally {
      state.paying = false;
      button.disabled = false;
    }
  });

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

  if (location.hash === "#privacy" || location.pathname === "/privacy") openLegal("privacy");
  if (location.hash === "#terms" || location.pathname === "/terms") openLegal("terms");
}

async function boot() {
  bind();
  ensureMap();
  startGps();
  try {
    const health = await fetch("/api/health").then((response) => response.json());
    if (!health.piConfigured) $("config-banner").hidden = false;
  } catch {
    $("config-banner").hidden = false;
    $("config-banner").textContent = "RaPid API is unreachable.";
  }
  try {
    await loadBusinesses();
  } catch (error) {
    toast(error.message);
  }
}

boot();
document.querySelectorAll(".subtab").forEach((b) => {
  b.addEventListener("click", () => {
    const p = b.closest(".panel");
    p.querySelectorAll(".subtab").forEach((x) => x.classList.toggle("active", x === b));
    p.querySelectorAll(".subpanel").forEach((s) => s.classList.toggle("active", s.id === `sub-${b.dataset.sub}`));
  });
});
let tipAmount = 1;
document.querySelectorAll(".tip-chip").forEach((c) => {
  c.addEventListener("click", () => {
    tipAmount = Number(c.dataset.tip || 1);
    document.querySelectorAll(".tip-chip").forEach((x) => x.classList.toggle("active", x === c));
  });
});

document.querySelectorAll(".star-btn").forEach((s) => {
  s.addEventListener("click", () => {
    const n = Number(s.dataset.stars || 5);
    document.querySelectorAll(".star-btn").forEach((x) => x.classList.toggle("active", Number(x.dataset.stars) <= n));
  });
});

document.getElementById("tip-btn")?.addEventListener("click", () => {
  const drv = document.getElementById("tip-driver")?.value.trim() || "RaPid Driver";
  runPiPayment({ amount: tipAmount, memo: `Tip for ${drv}`, metadata: { type: "tip", driver: drv } }, "tip-status");
});

document.querySelectorAll(".plan-buy").forEach((btn) => {
  btn.addEventListener("click", () => {
    runPiPayment({ amount: Number(btn.dataset.price), memo: btn.dataset.plan, metadata: { type: "care", plan: btn.dataset.plan } }, "plan-status");
  });
});
window.addEventListener("error", (e) => {
  const el = document.getElementById("sos-status");
  if (el) el.textContent = "JS error: " + (e.message || "unknown");
});
window.addEventListener("unhandledrejection", (e) => {
  const el = document.getElementById("sos-status");
  if (el) el.textContent = "Promise error: " + (e.reason?.message || e.reason || "unknown");
});

