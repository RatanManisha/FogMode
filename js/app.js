/* Fog Mode frontend. Plain JavaScript, no build step. */
const CONFIG = { API_URL: "https://tnt8s91lkj.execute-api.eu-north-1.amazonaws.com/check" }; // Paste your API Gateway URL here later. Empty = calculate locally.
const KEY = { hist: "fogmode_history", notif: "fogmode_notifs" };
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- Core calculation (mirrors backend/lambda_function.py) ---------- */
const toMin = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const fmt = m => { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mm = m % 60;
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
function calculateRisk({ scheduledArrival, delay, departure, minTransfer }) {
  const sched = toMin(scheduledArrival);
  const expected = sched + delay;                 // Expected Arrival = Scheduled + Delay
  let dep = toMin(departure);
  if (dep < sched) dep += 1440;                   // departure is after midnight
  const available = dep - expected;               // Available Transfer Time
  const buffer = available - minTransfer;         // Safety Buffer
  const risk = buffer < 0 ? "HIGH" : buffer < 15 ? "MEDIUM" : "LOW";
  return { sched, expected, dep, available, required: minTransfer, buffer, risk };
}
async function getRisk(input) {
  if (!CONFIG.API_URL) { await new Promise(r => setTimeout(r, 700)); return calculateRisk(input); }
  const res = await fetch(CONFIG.API_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  if (!res.ok) throw new Error("Server error " + res.status);
  return res.json();
}

/* ---------- Storage ---------- */
const load = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const ago = mins => new Date(Date.now() - mins * 60000).toISOString();
const DEMO_HISTORY = [
  { demo: true, from: "Secunderabad Junction", via: "Vijayawada Junction", to: "Chennai Central", t1: "12713", t2: "12711", delay: 40, risk: "MEDIUM", at: ago(60 * 26) },
  { demo: true, from: "Nagpur Junction", via: "Itarsi Junction", to: "Howrah Junction", t1: "12626", t2: "12809", delay: 95, risk: "HIGH", at: ago(60 * 72) },
  { demo: true, from: "Howrah Junction", via: "Vijayawada Junction", to: "Secunderabad Junction", t1: "12839", t2: "12714", delay: 5, risk: "LOW", at: ago(60 * 120) },
];
const DEMO_NOTIFS = [
  { demo: true, risk: "HIGH", msg: "Warning! Your first train is delayed by 95 minutes. Your connecting train may be missed. Please check your journey.", detail: "Expected arrival changed 6:10 PM → 7:45 PM · Status: Connection at risk", at: ago(60 * 72) },
  { demo: true, risk: "MEDIUM", msg: "Train delay update: first train is running 40 minutes late. Your safety buffer is 10 minutes.", detail: "Expected arrival changed 10:00 AM → 10:40 AM · Status: Tight connection", at: ago(60 * 26) },
];
let history = load(KEY.hist, DEMO_HISTORY), notifs = load(KEY.notif, DEMO_NOTIFS);

/* ---------- Navigation ---------- */
function show() {
  const v = (location.hash.slice(1) || "home");
  const view = $("#view-" + v) ? v : "home";
  $$(".view").forEach(el => el.classList.toggle("active", el.id === "view-" + view));
  $$("#navLinks a[data-view]").forEach(a => a.classList.toggle("active", a.dataset.view === view));
  $("#navLinks").classList.remove("open");
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", show);
$("#menuBtn").onclick = () => $("#navLinks").classList.toggle("open");
function openTab(name) {
  $$(".tab").forEach(t => t.classList.toggle("active", t.dataset.tab === name));
  $$(".tabpane").forEach(p => p.classList.toggle("active", p.id === "tab-" + name));
}
$$(".tab").forEach(t => t.onclick = () => openTab(t.dataset.tab));

/* ---------- Validation ---------- */
function setErr(input, msg) {
  const f = input.closest(".field"); f.classList.toggle("bad", !!msg); $(".err", f).textContent = msg || "";
}
function validateJourney() {
  const v = id => $("#" + id).value.trim();
  const rules = {
    startStation: () => v("startStation") ? "" : "Enter the starting station.",
    connStation: () => v("connStation") ? "" : "Enter the connecting station.",
    destStation: () => v("destStation") ? "" : "Enter the final destination.",
    train1: () => /^\d{5}$/.test(v("train1")) ? "" : "Train numbers have 5 digits, like 12713.",
    arrTime: () => v("arrTime") ? "" : "Choose the scheduled arrival time.",
    delay: () => v("delay") !== "" && +v("delay") >= 0 && +v("delay") <= 1440 ? "" : "Enter a delay from 0 to 1440 minutes.",
    train2: () => /^\d{5}$/.test(v("train2")) ? "" : "Train numbers have 5 digits, like 12711.",
    depTime: () => v("depTime") ? "" : "Choose the connecting train's departure time.",
    minTransfer: () => v("minTransfer") !== "" && +v("minTransfer") >= 0 && +v("minTransfer") <= 240 ? "" : "Enter 0 to 240 minutes.",
  };
  let ok = true;
  for (const id in rules) { const m = rules[id](); setErr($("#" + id), m); if (m) ok = false; }
  if (ok && v("startStation").toLowerCase() === v("connStation").toLowerCase()) { setErr($("#connStation"), "Connecting station must differ from the starting station."); ok = false; }
  return ok;
}

/* ---------- Journey form ---------- */
const msg = (el, text, type) => { el.textContent = text; el.className = "form-msg " + (type || ""); };
$("#sampleBtn").onclick = () => {
  Object.entries({ startStation: "Secunderabad Junction", connStation: "Vijayawada Junction", destStation: "Chennai Central",
    train1: "12713", arrTime: "10:00", delay: 40, train2: "12711", depTime: "11:00", minTransfer: 10 }).forEach(([k, v]) => { $("#" + k).value = v; setErr($("#" + k), ""); });
  msg($("#formMsg"), "Sample values loaded. Train numbers and times are for demonstration only.", "ok");
};
$("#journeyForm").addEventListener("submit", async e => {
  e.preventDefault();
  const out = $("#formMsg"), btn = $("#submitBtn");
  if (!validateJourney()) { msg(out, "Please fix the highlighted fields.", "error"); return; }
  const val = id => $("#" + id).value.trim();
  const input = {
  scheduledArrival: val("arrTime"),
  delay: +val("delay"),
  departure: val("depTime"),
  minTransfer: +val("minTransfer"),

  from: val("startStation"),
  via: val("connStation"),
  to: val("destStation"),
  train1: val("train1"),
  train2: val("train2")
};
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Checking…'; msg(out, "");
  try {
    const r = await getRisk(input);
    const j = { from: val("startStation"), via: val("connStation"), to: val("destStation"), t1: val("train1"), t2: val("train2"), delay: input.delay, risk: r.risk, at: new Date().toISOString() };
    renderResult(j, r);
    history.unshift(j); save(KEY.hist, history.slice(0, 30)); renderHistory();
    notifs.unshift(buildNotif(j, r)); save(KEY.notif, notifs.slice(0, 30)); renderNotifs();
    msg(out, "Analysis complete. Saved to your history.", "ok");
  } catch (err) {
    msg(out, "Could not check the connection: " + err.message + ". Try again.", "error");
  } finally { btn.disabled = false; btn.textContent = "Check Connection Risk"; }
});

/* ---------- Result dashboard ---------- */
const RISK_TEXT = { HIGH: ["HIGH RISK", "You will probably miss the connection. Look for the next train."],
  MEDIUM: ["MEDIUM RISK", "You can make it, but there is little room for further delay."],
  LOW: ["LOW RISK", "You have a comfortable buffer for this transfer."] };
function renderResult(j, r) {
  const stat = (l, v) => `<div class="stat"><span>${l}</span><b>${v}</b></div>`;
  const start = r.sched, end = Math.max(r.dep, r.expected) + 20, span = end - start;
  const pos = m => ((m - start) / span * 100).toFixed(1);
  const segColor = r.risk === "HIGH" ? "var(--red)" : r.risk === "MEDIUM" ? "#E8890C" : "var(--green)";
  $("#result").innerHTML = `
    <div class="risk ${r.risk}"><h3>${RISK_TEXT[r.risk][0]}</h3><p>${RISK_TEXT[r.risk][1]}</p></div>
    <div class="stats">
      ${stat("First train scheduled arrival", fmt(r.sched))}${stat("Current delay", j.delay + " min")}
      ${stat("Expected arrival", fmt(r.expected))}${stat("Connecting departure", fmt(r.dep))}
      ${stat("Available transfer time", r.available + " min")}${stat("Required transfer time", r.required + " min")}
      ${stat("Remaining safety buffer", r.buffer + " min")}${stat("Overall risk", r.risk)}
    </div>
    <div class="card timeline"><h3>Timeline · ${j.t1} → ${j.t2} at ${j.via}</h3>
      <div class="track">
        <div class="seg" style="left:${pos(r.expected)}%;width:${Math.max(pos(r.dep) - pos(r.expected), 0)}%;background:${segColor}"></div>
        <div class="mark up" style="left:${pos(r.sched)}%"><em>Scheduled ${fmt(r.sched)}</em></div>
        <div class="mark down" style="left:${pos(r.expected)}%"><em>Expected ${fmt(r.expected)}</em></div>
        <div class="mark up" style="left:${pos(r.dep)}%"><em>Departs ${fmt(r.dep)}</em></div>
      </div>
      <p class="muted">The coloured bar is your available transfer time. Calculated from the values you entered, not live data.</p>
    </div>`;
  $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- Notifications ---------- */
function buildNotif(j, r) {
  const m = r.risk === "HIGH" ? `Warning! Your first train is delayed by ${j.delay} minutes. Your connecting train may be missed. Please check your journey.`
    : r.risk === "MEDIUM" ? `Your first train is delayed by ${j.delay} minutes. Your safety buffer is only ${r.buffer} minutes.`
    : `Your first train is delayed by ${j.delay} minutes, but your connection looks safe (${r.buffer} minute buffer).`;
  return { risk: r.risk, msg: m, detail: `Expected arrival ${fmt(r.sched)} → ${fmt(r.expected)} · ${j.t1} to ${j.t2} · Status: ${RISK_TEXT[r.risk][0].toLowerCase()}`, at: j.at };
}
const when = iso => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const demoTag = d => d ? '<span class="demo">Demo</span>' : "";
function renderNotifs() {
  $("#notifList").innerHTML = notifs.length ? notifs.map(n => `
    <div class="notif ${n.risk}"><div><span class="pill ${n.risk}">${n.risk}</span>${demoTag(n.demo)}
    <p><b>${esc(n.msg)}</b></p><small>${esc(n.detail)}<br>Notified ${when(n.at)}</small></div></div>`).join("")
    : '<p class="muted">No notifications yet. Check a journey to see alerts here.</p>';
  const c = notifs.filter(n => n.risk !== "LOW" && !n.demo).length;
  $("#notifCount").textContent = c; $("#notifCount").style.display = c ? "" : "none";
}
$("#clearNotifs").onclick = () => { notifs = []; save(KEY.notif, notifs); renderNotifs(); };

/* ---------- History ---------- */
function renderHistory() {
  $("#historyTable tbody").innerHTML = history.map(h => `<tr>
    <td><b>${esc(h.from)}</b> → ${esc(h.via)} → ${esc(h.to)}${demoTag(h.demo)}</td>
    <td>${esc(h.t1)} / ${esc(h.t2)}</td><td>${h.delay} min</td>
    <td><span class="pill ${h.risk}">${h.risk}</span></td><td>${when(h.at)}</td></tr>`).join("")
    || '<tr><td colspan="5" class="muted">No journeys checked yet.</td></tr>';
}
$("#clearHistory").onclick = () => { history = DEMO_HISTORY; notifs = DEMO_NOTIFS; save(KEY.hist, history); save(KEY.notif, notifs); renderHistory(); renderNotifs(); };

/* ---------- Contact form (demo only) ---------- */
$("#contactForm").addEventListener("submit", e => {
  e.preventDefault();
  const n = $("#cName"), m = $("#cEmail"), t = $("#cMsg");
  setErr(n, n.value.trim() ? "" : "Enter your name.");
  setErr(m, /^\S+@\S+\.\S+$/.test(m.value) ? "" : "Enter a valid email address.");
  setErr(t, t.value.trim().length >= 10 ? "" : "Write at least 10 characters.");
  if ($$("#contactForm .bad").length) return msg($("#contactMsg"), "Please fix the highlighted fields.", "error");
  msg($("#contactMsg"), "Thanks! This is a demo, so your message was not sent.", "ok"); e.target.reset();
});

show(); renderHistory(); renderNotifs();


/* ---------- FOG MODE: TWO ROUTE MAP ---------- */

const locationBtn = document.getElementById("locationBtn");
const mapSection = document.getElementById("journeyMapSection");
const locationStatus = document.getElementById("locationStatus");

let journeyMap = null;
let railwayLayer = null;

let stationMarkers = [];
let userMarker = null;

let accessRouteLine = null;
let liveWatchId = null;

let selectedStations = [];
let lastRoadRouteTime = 0;
let lastRoutedPosition = null;
let roadRouteBusy = false;


// 1. Validate all journey details

function journeyReady() {

    const get = id =>
        document.getElementById(id)?.value.trim() || "";

    return (
        get("startStation") !== "" &&
        get("connStation") !== "" &&
        get("destStation") !== "" &&
        /^\d{5}$/.test(get("train1")) &&
        /^\d{2}:\d{2}$/.test(get("arrTime")) &&
        get("delay") !== "" &&
        Number(get("delay")) >= 0 &&
        Number(get("delay")) <= 1440 &&
        /^\d{5}$/.test(get("train2")) &&
        /^\d{2}:\d{2}$/.test(get("depTime")) &&
        get("minTransfer") !== "" &&
        Number(get("minTransfer")) >= 0 &&
        Number(get("minTransfer")) <= 240 &&
        get("startStation").toLowerCase() !==
        get("connStation").toLowerCase()
    );
}


// 2. Enable Check Location only after full details

function updateLocationButton() {

    locationBtn.disabled = !journeyReady();
}

const journeyForm = document.getElementById("journeyForm");

journeyForm.addEventListener("input", updateLocationButton);
journeyForm.addEventListener("change", updateLocationButton);

document.getElementById("sampleBtn")
    .addEventListener("click", updateLocationButton);


// 3. Geocode railway stations

async function findStation(name) {

    const query = encodeURIComponent(name + ", India");

    const url =
        "https://nominatim.openstreetmap.org/search" +
        "?format=jsonv2&limit=1&q=" + query;

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error("Station search failed. Try again.");
    }

    const data = await response.json();

    if (!data.length) {
        throw new Error("Station not found: " + name);
    }

    return {
        name: name,
        lat: Number(data[0].lat),
        lng: Number(data[0].lon),
        address: data[0].display_name
    };
}


// Respect public Nominatim request limits
function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}


// 4. Create map with actual railway infrastructure

function createJourneyMap() {

    if (journeyMap) {
        journeyMap.invalidateSize();
        return;
    }

    journeyMap = L.map("journeyMap");

    // Normal geographical map
    L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
            maxZoom: 19,
            attribution: "&copy; OpenStreetMap contributors"
        }
    ).addTo(journeyMap);

    // Actual railway tracks overlay
    railwayLayer = L.tileLayer(
        "https://{s}.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png",
        {
            maxZoom: 19,
            opacity: 0.9,
            subdomains: ["a", "b", "c"],
            attribution: "&copy; OpenRailwayMap contributors"
        }
    ).addTo(journeyMap);

    // Layer visibility control
    L.control.layers(
        null,
        {
            "Railway Tracks": railwayLayer
        }
    ).addTo(journeyMap);
}


// 5. Add the three selected railway stations

function displayRailwayStations() {

    stationMarkers.forEach(marker => {
        journeyMap.removeLayer(marker);
    });

    stationMarkers = [];

    const stationStyles = [
        {
            color: "#16803C",
            label: "Starting Station"
        },
        {
            color: "#9333EA",
            label: "Connecting Station"
        },
        {
            color: "#DC2626",
            label: "Final Destination"
        }
    ];

    selectedStations.forEach((station, index) => {

        const style = stationStyles[index];

        const marker = L.circleMarker(
            [station.lat, station.lng],
            {
                radius: 9,
                color: style.color,
                fillColor: style.color,
                fillOpacity: 1,
                weight: 3
            }
        ).addTo(journeyMap);

        marker.bindPopup(
            "<b>" + style.label + "</b><br>" +
            station.name
        );

        stationMarkers.push(marker);
    });
}


// 6. Calculate distance between two coordinates

function distanceBetween(a, b) {

    const R = 6371;
    const rad = value => value * Math.PI / 180;

    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);

    const x =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(rad(a.lat)) *
        Math.cos(rad(b.lat)) *
        Math.sin(dLng / 2) ** 2;

    return 2 * R * Math.atan2(
        Math.sqrt(x),
        Math.sqrt(1 - x)
    );
}


// 7. Find the nearest selected station

function findNearestStation(position) {

    return selectedStations.reduce((nearest, station) => {

        const distance = distanceBetween(position, station);

        if (!nearest || distance < nearest.distance) {
            return {
                station: station,
                distance: distance
            };
        }

        return nearest;

    }, null);
}


// 8. Draw road-like passenger access route

async function drawAccessRoute(position, nearest) {

    if (roadRouteBusy) return;

    roadRouteBusy = true;

    try {

        const url =
            "https://router.project-osrm.org/route/v1/driving/" +
            `${position.lng},${position.lat};` +
            `${nearest.lng},${nearest.lat}` +
            "?overview=full&geometries=geojson";

        const response = await fetch(url);

        if (!response.ok) {
            throw new Error("Access route unavailable.");
        }

        const data = await response.json();

        if (data.code !== "Ok" || !data.routes.length) {
            throw new Error("No road route found.");
        }

        const coordinates =
            data.routes[0].geometry.coordinates.map(point => [
                point[1],
                point[0]
            ]);

        if (accessRouteLine) {
            journeyMap.removeLayer(accessRouteLine);
        }

        accessRouteLine = L.polyline(
            coordinates,
            {
                color: "#F59E0B",
                weight: 5,
                opacity: 0.9
            }
        ).addTo(journeyMap);

        accessRouteLine.bindPopup(
            "<b>Passenger Access Route</b><br>" +
            "Your location to " + nearest.name
        );

        locationStatus.textContent =
            "Road route found to " + nearest.name +
            ". Distance: " +
            (data.routes[0].distance / 1000).toFixed(1) +
            " km. This is a road-access estimate, not a train route.";

    } catch (error) {

        locationStatus.textContent =
            "Railway map is available, but the road route could not be loaded.";

    } finally {

        roadRouteBusy = false;
    }
}


// 9. Show live passenger location

function showUserLocation(position) {

    const current = {
        lat: position.coords.latitude,
        lng: position.coords.longitude
    };

    if (!userMarker) {

        userMarker = L.circleMarker(
            [current.lat, current.lng],
            {
                radius: 10,
                color: "#1565C0",
                fillColor: "#38BDF8",
                fillOpacity: 1,
                weight: 3
            }
        ).addTo(journeyMap);

        userMarker.bindPopup(
            "<b>Your Current GPS Location</b>"
        );

    } else {

        userMarker.setLatLng([
            current.lat,
            current.lng
        ]);
    }

    const nearest = findNearestStation(current);

    const now = Date.now();

    const movedEnough = !lastRoutedPosition ||
        distanceBetween(current, lastRoutedPosition) >= 0.3;

    // Avoid excessive calls to the public routing service
    if (
        !roadRouteBusy &&
        (lastRoadRouteTime === 0 ||
         (now - lastRoadRouteTime >= 30000 && movedEnough))
    ) {

        lastRoadRouteTime = now;
        lastRoutedPosition = current;

        drawAccessRoute(current, nearest);
    }
}


// 10. GPS error handling

function locationError(error) {

    const messages = {
        1: "Please allow location permission in your browser.",
        2: "Your current GPS location is unavailable.",
        3: "GPS request timed out. Please try again."
    };

    locationStatus.textContent =
        messages[error.code] || "Unable to access your location.";
}


// 11. Check Location button

locationBtn.addEventListener("click", async function () {

    if (!journeyReady()) return;

    locationBtn.disabled = true;
    locationBtn.textContent = "Loading Map...";

    mapSection.hidden = false;

    try {

        locationStatus.textContent =
            "Finding your three railway stations...";

        // Get station details one at a time
        const start = await findStation(
            document.getElementById("startStation").value.trim()
        );

        await wait(1100);

        const connecting = await findStation(
            document.getElementById("connStation").value.trim()
        );

        await wait(1100);

        const destination = await findStation(
            document.getElementById("destStation").value.trim()
        );

        selectedStations = [
            start,
            connecting,
            destination
        ];

        // Initialize map and tracks
        createJourneyMap();

        displayRailwayStations();

        // Fit the selected journey stations
        const stationBounds = L.latLngBounds(
            selectedStations.map(station => [
                station.lat,
                station.lng
            ])
        );

        journeyMap.fitBounds(stationBounds, {
            padding: [45, 45],
            maxZoom: 9
        });

        mapSection.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });

        // Reset previous GPS tracking and road route
        if (liveWatchId !== null) {
            navigator.geolocation.clearWatch(liveWatchId);
            liveWatchId = null;
        }

        if (userMarker) {
            journeyMap.removeLayer(userMarker);
            userMarker = null;
        }

        if (accessRouteLine) {
            journeyMap.removeLayer(accessRouteLine);
            accessRouteLine = null;
        }

        lastRoadRouteTime = 0;
        lastRoutedPosition = null;

        if (!navigator.geolocation) {

            locationStatus.textContent =
                "Railway map loaded. GPS is not supported by your browser.";

        } else {

            locationStatus.textContent =
                "Allow GPS permission to find your nearest selected station.";

            liveWatchId = navigator.geolocation.watchPosition(
                showUserLocation,
                locationError,
                {
                    enableHighAccuracy: true,
                    maximumAge: 10000,
                    timeout: 20000
                }
            );
        }

    } catch (error) {

        locationStatus.textContent = error.message;

    } finally {

        locationBtn.textContent = "Check Location";
        locationBtn.disabled = !journeyReady();
    }
});
function checkAlternativeTrains(
    expectedArrival,
    connectingDeparture
) {
    const buffer =
        connectingDeparture - expectedArrival;

    const section =
        document.getElementById("alternativeTrains");

    if (buffer < 10) {
        section.hidden = false;

        document.getElementById(
            "alternativeTrainResults"
        ).innerHTML = `
            <p>
              Your connection is at risk.
              Search for alternative trains.
            </p>
        `;
    } else {
        section.hidden = true;
    }
}

// ===================================
// ALTERNATIVE TRAIN OPTIONS
// ===================================

function getMinutes(time) {
    if (!time || !time.includes(":")) return null;

    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
}

function formatTime(totalMinutes) {
    const minutes = ((totalMinutes % 1440) + 1440) % 1440;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;

    return String(hours).padStart(2, "0") + ":" +
           String(mins).padStart(2, "0");
}

// Show alternative trains
document.getElementById("findAlternativeBtn")
    ?.addEventListener("click", function () {

    const start = document.getElementById("startStation").value;
    const connecting = document.getElementById("connStation").value;
    const destination = document.getElementById("destStation").value;

    const arrival = document.getElementById("arrTime").value;
    const delay = Number(document.getElementById("delay").value) || 0;
    const minimumTransfer =
        Number(document.getElementById("minTransfer").value) || 30;

    const results = document.getElementById("alternativeTrainResults");

    if (!start || !connecting || !destination || !arrival) {
        results.innerHTML =
            "<p>Please complete your journey details in Plan Journey first.</p>";
        return;
    }

    const arrivalMinutes = getMinutes(arrival);

    if (arrivalMinutes === null) {
        results.innerHTML = "<p>Please enter a valid arrival time.</p>";
        return;
    }

    // Expected arrival + delay + required transfer time
    const earliestDeparture =
        arrivalMinutes + delay + minimumTransfer;

    // DEMO ONLY: These are example time slots, not real train schedules.
    const demoOptions = [
        { name: "Demo Alternative 1", extraWait: 15, duration: 90 },
        { name: "Demo Alternative 2", extraWait: 30, duration: 105 },
        { name: "Demo Alternative 3", extraWait: 45, duration: 120 }
    ];

    results.innerHTML = `
        <h3>Alternative connection options</h3>

        <p>
            <strong>Route:</strong> ${connecting} to ${destination}
        </p>

        <p>
            <strong>Expected arrival at connecting station:</strong>
            ${formatTime(arrivalMinutes + delay)}
        </p>

        <p style="color:#b45309;">
            Demo results only. These are illustrative time slots,
            not verified railway services.
        </p>
    `;

    demoOptions.forEach(option => {
        const departure = earliestDeparture + option.extraWait;
        const arrivalTime = departure + option.duration;
        const waitingTime = departure - (arrivalMinutes + delay);

        results.innerHTML += `
            <div class="card" style="margin-top:15px;">
                <h3>🚆 ${option.name}</h3>

                <p><strong>From:</strong> ${connecting}</p>
                <p><strong>To:</strong> ${destination}</p>
                <p><strong>Departure:</strong> ${formatTime(departure)}</p>
                <p><strong>Arrival:</strong> ${formatTime(arrivalTime)}</p>
                <p><strong>Transfer waiting time:</strong> ${waitingTime} minutes</p>
            </div>
        `;
    });
});

// Connect Alternative Trains navigation tab
document.querySelector('[data-tab="alternative"]')
    ?.addEventListener("click", function () {

        document.querySelectorAll(".tabpane").forEach(pane => {
            pane.classList.remove("active");
        });

        document.getElementById("alternativeTrains").hidden = false;
    });

// Hide Alternative Trains when another tab is selected
document.querySelectorAll(".tabs .tab:not([data-tab='alternative'])")
    .forEach(tab => {
        tab.addEventListener("click", function () {
            document.getElementById("alternativeTrains").hidden = true;
        });
    });
