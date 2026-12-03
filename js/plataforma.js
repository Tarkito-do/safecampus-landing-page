"use strict";
/* SafeCampus — interfaz académica. Demo sin servidor; datos de prueba guardados localmente. */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const views = [
  "map",
  "report-new",
  "reports",
  "detail",
  "community",
  "profile",
  "security",
];
let me = null,
  prefs = null,
  reports = [],
  mine = [],
  notices = [],
  alerts = [],
  secReports = [],
  selected = null,
  editing = null;
let map = null,
  pickMap = null,
  picked = null,
  layer = null,
  heatLayer = null,
  geoMarker = null,
  nearOn = false,
  locationNow = null,
  geoWatch = null,
  eventStream = null,
  formPhoto = null;
const centerLima = [-12.0464, -77.0428];
const escapeHtml = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const dateText = (v) => new Date(v).toLocaleString("es-PE");
const riskText = (v) =>
  ({ bajo: "Bajo", medio: "Medio", alto: "Alto" })[v] || v;
const kmBetween = (a, b) => {
  const R = 6371000,
    rad = (x) => (x * Math.PI) / 180,
    dl = rad(b.lat - a.lat),
    dn = rad(b.lon - a.lon),
    q =
      Math.sin(dl / 2) ** 2 +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dn / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q));
};
async function api(p, options = {}) {
  return window.SafeCampusDemo.request(p, options);
}
const send = (p, method, b = {}) => api(p, { method, body: JSON.stringify(b) });
function feedback(msg, error = false) {
  const el = $("#feedback");
  el.textContent = msg;
  el.classList.toggle("error", error);
}
function reportCard(r, kind = "view") {
  const state = r.withdrawn ? "retirado" : r.verification;
  const own = kind === "mine" && !r.withdrawn && r.verification === "pendiente";
  return `<article class="item"><div class="item-top"><strong>${escapeHtml(r.category)} · ${escapeHtml(r.id)}</strong><span class="badge ${state}">${state.toUpperCase()}</span></div><p class="meta">${escapeHtml(r.district)} · ${dateText(r.created_at)} · Riesgo ${riskText(r.risk)} · ${r.confirmations} confirmación(es)</p><p>${escapeHtml(r.description)}</p><div class="actions"><button class="outline" data-detail="${escapeHtml(r.id)}">Ver detalle</button>${own ? `<button class="outline" data-edit="${escapeHtml(r.id)}">Editar</button><button class="outline" data-withdraw="${escapeHtml(r.id)}">Retirar</button>` : ""}</div></article>`;
}
function noticeCard(n) {
  return `<article class="item"><strong>Comunicado para ${escapeHtml(n.district)}</strong><p>${escapeHtml(n.message)}</p><p class="meta">${dateText(n.created_at)} · ${escapeHtml(n.author)}</p></article>`;
}
function nav(section) {
  if (section === "security" && me?.role !== "seguridad") section = "map";
  views.forEach((v) => ($("#view-" + v).hidden = v !== section));
  $$("[data-nav]", $("#bottom-nav")).forEach((b) =>
    b.classList.toggle("selected", b.dataset.nav === section),
  );
  window.scrollTo(0, 0);
  history.replaceState(
    {},
    "",
    section === "map" ? "plataforma.html" : "plataforma.html#" + section,
  );
  if (section === "map") {
    setTimeout(() => map?.invalidateSize(), 40);
    renderMap();
  }
  if (section === "report-new") setTimeout(() => pickMap?.invalidateSize(), 60);
  if (section === "security") loadSecurity();
  if (section === "community") renderCommunity();
  if (section === "reports") renderMine();
  if (section === "profile") renderPrefs();
}
async function loggedIn() {
  const out = await api("/me");
  me = out.user;
  prefs = out.preferences;
  $("#login-view").hidden = true;
  $("#app").hidden = false;
  $("#bottom-nav").hidden = false;
  $("#nav-security").hidden = me.role !== "seguridad";
  $("#account").innerHTML =
    '<label class="role-label">Vista de demostración <select id="demo-role" aria-label="Elegir rol de demostración"><option value="estudiante">Estudiante</option><option value="seguridad">Personal de seguridad</option></select></label>';
  $("#demo-role").value = window.SafeCampusDemo.getRole();
  $("#demo-role").onchange = async (e) => {
    window.SafeCampusDemo.setRole(e.target.value);
    await loggedIn();
    feedback(
      "Vista simulada actualizada. No existe autenticación ni autorización real.",
    );
  };
  $("#profile-name").textContent = me.name + " · Perfil ficticio local";
  await refresh();
  initMaps();
  connectEvents();
  const section = location.hash.slice(1);
  nav(views.includes(section) ? section : "map");
}
async function refresh() {
  const [all, own, ns, as] = await Promise.all([
    api("/reports"),
    api("/reports?mine=1"),
    api("/notices"),
    api("/alerts"),
  ]);
  reports = all.reports;
  mine = own.reports;
  notices = ns.notices;
  alerts = as.alerts;
  renderLists();
  if (me?.role === "seguridad") await loadSecurity();
}
function renderLists() {
  const filtered = filteredReports();
  $("#report-count").textContent = `${filtered.length} reporte(s) visible(s)`;
  $("#map-report-list").innerHTML = filtered.length
    ? filtered.map((r) => reportCard(r)).join("")
    : "<p>No hay reportes que coincidan con la consulta.</p>";
  $("#my-reports").innerHTML = mine.length
    ? mine.map((r) => reportCard(r, "mine")).join("")
    : "<p>Todavía no publicaste reportes.</p>";
  renderCommunity();
  renderMap();
  renderRoutes();
}
function renderRoutes() {
  const el = $("#route-feedback");
  if (!el || !prefs) return;
  const routes = prefs.routes
    .toLowerCase()
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (!routes.length) {
    el.textContent =
      "Configura tus zonas habituales en Perfil para recibir avisos preventivos personalizados.";
    return;
  }
  const hits = reports.filter((r) =>
    routes.some((z) => r.district.toLowerCase().includes(z)),
  );
  el.textContent = `Zonas habituales: ${prefs.routes}. ${hits.length} reporte(s) coincidentes que debes revisar.`;
}
function renderMine() {
  /* Render actualizado por refresh(). */
}
function renderCommunity() {
  const active = reports.filter((r) => r.verification !== "descartado");
  $("#community-reports").innerHTML = active.length
    ? active.map((r) => reportCard(r)).join("")
    : "<p>No hay reportes disponibles.</p>";
  $("#community-notices").innerHTML = notices.length
    ? notices.map(noticeCard).join("")
    : "<p>Sin comunicados.</p>";
  $("#my-alerts").innerHTML = alerts.length
    ? alerts
        .map(
          (a) =>
            `<article class="item"><strong>${a.read ? "Leído" : "Nuevo aviso"}</strong><p>${escapeHtml(a.message)}</p><span class="meta">${dateText(a.created_at)}</span></article>`,
        )
        .join("")
    : "<p>Sin notificaciones personales.</p>";
}
function filteredReports() {
  const cat = $("#filter-category").value,
    days = Number($("#filter-age").value),
    word = $("#filter-place").value.trim().toLocaleLowerCase("es");
  const min = days ? Date.now() - days * 86400000 : 0;
  return reports.filter(
    (r) =>
      (!cat || r.category === cat) &&
      r.created_at >= min &&
      (!word ||
        `${r.district} ${r.description}`
          .toLocaleLowerCase("es")
          .includes(word)),
  );
}
function initMaps() {
  if (map || typeof L === "undefined") {
    if (typeof L === "undefined") {
      $("#map-fallback").hidden = false;
      feedback(
        "Leaflet no se cargó. Los reportes pueden consultarse en las listas.",
        true,
      );
    }
    return;
  }
  map = L.map("risk-map").setView(centerLima, 12);
  const tiles = {
    maxZoom: 19,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  };
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", tiles).addTo(
    map,
  );
  layer = L.layerGroup().addTo(map);
  heatLayer = L.layerGroup().addTo(map);
  map.on("click", (e) => {
    if (!$("#view-report-new").hidden) {
      picked = e.latlng;
      feedback("Ubicación del mapa seleccionada. Confírmala en el formulario.");
    }
  });
  renderMap();
  if (navigator.permissions?.query) {
    navigator.permissions
      .query({ name: "geolocation" })
      .then((s) => {
        if (s.state === "granted")
          locate()
            .then(showPosition)
            .catch(() => {});
      })
      .catch(() => {});
  }
}
function renderMap() {
  if (!map) return;
  layer.clearLayers();
  heatLayer.clearLayers();
  const filtered = filteredReports();
  const heat = $("#heat-toggle").dataset.active === "1";
  for (const r of filtered) {
    const risk = ["bajo", "medio", "alto"].includes(r.risk)
      ? r.risk
      : "";
    const letter = { bajo: "B", medio: "M", alto: "A" }[risk] || "?";
    const mark = L.marker([r.lat, r.lon], {
      icon: L.divIcon({
        className: "risk-marker",
        html: `<span class="risk-symbol risk-${risk}">${letter}</span>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
      title: `Riesgo ${riskText(r.risk)}`,
    }).addTo(layer);
    const summary = `<strong>${escapeHtml(r.category)}</strong><br>${escapeHtml(r.description.slice(0, 150))}<br>${escapeHtml(r.district)}<br>${dateText(r.created_at)}<br>Riesgo ${riskText(r.risk)} · ${r.verification}<br>${r.confirmations} confirmaciones`;
    const btn = document.createElement("button");
    btn.className = "outline";
    btn.textContent = "Ver detalle";
    btn.addEventListener("click", () => showDetail(r.id));
    const popup = document.createElement("div");
    popup.innerHTML = summary;
    popup.append(document.createElement("br"), btn);
    mark.bindPopup(popup);
    if (heat) {
      const near = filtered.filter((q) => kmBetween(q, r) < 500).length,
        diameter = Math.min(150, 75 + near * 12);
      L.marker([r.lat, r.lon], {
        interactive: false,
        icon: L.divIcon({
          className: "heat-dot",
          html: "",
          iconSize: [diameter, diameter],
          iconAnchor: [diameter / 2, diameter / 2],
        }),
      }).addTo(heatLayer);
    }
  }
}
function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(Error("GPS no disponible"));
    navigator.geolocation.getCurrentPosition(
      (p) => {
        locationNow = { lat: p.coords.latitude, lon: p.coords.longitude };
        resolve(locationNow);
      },
      () => reject(Error("No se pudo obtener permiso o señal GPS")),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 },
    );
  });
}
function showPosition(pos) {
  if (!map) return;
  if (geoMarker) map.removeLayer(geoMarker);
  geoMarker = L.circleMarker([pos.lat, pos.lon], {
    radius: 11,
    color: "white",
    weight: 3,
    fillColor: "#377cab",
    fillOpacity: 1,
  })
    .addTo(map)
    .bindPopup("Tu ubicación aproximada (no es un incidente)");
  map.setView([pos.lat, pos.lon], 15);
}
async function searchLocation() {
  const place = $("#filter-place").value.trim();
  if (!place) return feedback("Escribe un distrito o avenida.", true);
  const presets = {
    lima: centerLima,
    "centro de lima": centerLima,
    miraflores: [-12.1211, -77.0297],
    barranco: [-12.1494, -77.0212],
    "san miguel": [-12.0785, -77.0881],
    "pueblo libre": [-12.0765, -77.0641],
    "san isidro": [-12.0977, -77.0363],
    "jesús maría": [-12.0751, -77.0469],
    surco: [-12.145, -76.991],
  };
  let coords = presets[place.toLowerCase()];
  if (!coords) {
    const searchButton = $("#search-place");
    searchButton.disabled = true;
    searchButton.textContent = "Buscando...";
    searchButton.setAttribute("aria-busy", "true");
    feedback("Buscando ubicación...");

    try {
      const result = await fetch(
        "https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=pe&q=" +
          encodeURIComponent(place + ", Lima"),
        { headers: { Accept: "application/json" } },
      );
      const data = await result.json();
      if (data[0]) coords = [Number(data[0].lat), Number(data[0].lon)];
    } catch {
      // Se conserva el tratamiento de ubicaciones no encontradas.
    } finally {
      searchButton.disabled = false;
      searchButton.textContent = "Buscar zona";
      searchButton.removeAttribute("aria-busy");
    }
  }
  if (coords && map) {
    map.setView(coords, 14);
    feedback("Mapa centrado en " + place);
  } else
    feedback("Ubicación no encontrada. Prueba con un distrito de Lima.", true);
  renderLists();
}
function initMapInteractions() {
  for (const id of ["filter-category", "filter-age"])
    $("#" + id).addEventListener("change", renderLists);
  $("#filter-place").addEventListener("input", renderLists);
  $("#search-place").onclick = searchLocation;
  $("#reset-map").onclick = () => {
    $("#filter-category").value = "";
    $("#filter-age").value = "0";
    $("#filter-place").value = "";
    $("#heat-toggle").dataset.active = "0";
    $("#heat-toggle").textContent = "Mostrar mapa de calor";
    map?.setView(centerLima, 12);
    renderLists();
    feedback("Vista y filtros restablecidos");
  };
  $("#center-lima").onclick = () => map?.setView(centerLima, 12);
  $("#center-me").onclick = async () => {
    try {
      showPosition(await locate());
      feedback("Mapa centrado en tu ubicación aproximada");
    } catch (e) {
      feedback(e.message, true);
    }
  };
  $("#heat-toggle").onclick = () => {
    const on = $("#heat-toggle").dataset.active === "1";
    $("#heat-toggle").dataset.active = on ? "0" : "1";
    $("#heat-toggle").textContent = on
      ? "Mostrar mapa de calor"
      : "Ocultar mapa de calor";
    renderMap();
  };
  $("#alerts-near").onclick = () => {
    if (!navigator.geolocation) return feedback("GPS no disponible", true);
    if (nearOn) {
      navigator.geolocation.clearWatch(geoWatch);
      nearOn = false;
      $("#alerts-near").textContent = "Activar avisos por proximidad";
      feedback("Avisos de proximidad desactivados");
      return;
    }
    nearOn = true;
    $("#alerts-near").textContent = "Desactivar avisos por proximidad";
    geoWatch = navigator.geolocation.watchPosition(
      (p) => {
        locationNow = { lat: p.coords.latitude, lon: p.coords.longitude };
        checkProximity(false);
      },
      () => feedback("No se pudo actualizar la ubicación", true),
      { enableHighAccuracy: false, maximumAge: 30000 },
    );
    feedback("Avisos activos mientras la página permanezca abierta");
  };
  $("#simulate-near").onclick = () => checkProximity(true);
  $("#quick-mute").onclick = async () => {
    const m = Number($("#quick-mute-duration").value);
    try {
      prefs = await send("/preferences", "PATCH", {
        mute_until: Date.now() + m * 60000,
      });
      feedback(`Alertas silenciadas por ${m} minutos`);
      renderPrefs();
    } catch (e) {
      feedback(e.message, true);
    }
  };
}
let alertedIds = new Set();
function timeAllowed() {
  if (!prefs || Date.now() < prefs.mute_until) return false;
  const time = new Date().toTimeString().slice(0, 5);
  const { hour_start: s, hour_end: e } = prefs;
  return s <= e ? time >= s && time <= e : time >= s || time <= e;
}
function notify(title, body) {
  feedback(body);
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(title, { body });
    } catch {}
  }
}
function checkProximity(simulated) {
  if (!timeAllowed())
    return feedback("Las alertas están silenciadas o fuera de tu horario.");
  const pos = simulated
    ? reports.length
      ? { lat: reports[0].lat, lon: reports[0].lon }
      : null
    : locationNow;
  if (!pos)
    return feedback("No hay ubicación o reportes para comprobar.", true);
  const routes = (prefs.routes || "")
    .toLowerCase()
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const near = reports.filter(
    (r) =>
      kmBetween(pos, r) <= prefs.radius &&
      (!routes.length ||
        routes.some((z) => r.district.toLowerCase().includes(z))),
  );
  if (!near.length)
    return feedback(`Sin reportes cercanos dentro de ${prefs.radius} m.`);
  const unseen = near.filter((r) => simulated || !alertedIds.has(r.id));
  near.forEach((r) => alertedIds.add(r.id));
  if (unseen.length)
    notify(
      "SafeCampus · aviso preventivo",
      `${unseen.length} reporte(s) dentro de ${prefs.radius} metros. Revisa los detalles antes de desplazarte.`,
    );
}
function reportFormData() {
  const f = $("#report-form"),
    data = Object.fromEntries(new FormData(f));
  data.photo = formPhoto;
  data.lat = String(data.lat ?? "").trim() === "" ? NaN : Number(data.lat);
  data.lon = String(data.lon ?? "").trim() === "" ? NaN : Number(data.lon);
  return data;
}
function resetForm() {
  editing = null;
  formPhoto = null;
  $("#report-form").reset();
  $("#photo-preview").hidden = true;
  $("#report-review").hidden = true;
  $("#report-form").hidden = false;
  $("#pick-container").hidden = true;
  $("#report-form-title").textContent = "Nuevo reporte";
}
function fillForm(r) {
  resetForm();
  editing = r.id;
  const f = $("#report-form");
  for (const prop of [
    "category",
    "description",
    "risk",
    "district",
    "lat",
    "lon",
  ])
    f.elements[prop].value = r[prop];
  $("#report-form-title").textContent = "Editar reporte " + r.id;
}
async function previewPhoto(file) {
  if (!file) {
    formPhoto = null;
    $("#photo-preview").hidden = true;
    return;
  }
  if (file.size > 200 * 1024) return feedback("La imagen excede 200 KB.", true);
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    return feedback("Formato de imagen no permitido.", true);
  const reader = new FileReader();
  reader.onload = () => {
    formPhoto = reader.result;
    $("#photo-preview").src = formPhoto;
    $("#photo-preview").hidden = false;
    feedback("Vista previa de la evidencia lista");
  };
  reader.readAsDataURL(file);
}
function setupReportForm() {
  const f = $("#report-form");
  $("#report-photo").onchange = (e) => previewPhoto(e.target.files[0]);
  $("#report-gps").onclick = async () => {
    try {
      const g = await locate();
      f.elements.lat.value = g.lat.toFixed(6);
      f.elements.lon.value = g.lon.toFixed(6);
      f.elements.district.value = "Ubicación GPS aproximada";
      feedback("Coordenadas GPS copiadas al formulario");
    } catch (e) {
      feedback(e.message, true);
    }
  };
  $("#choose-map").onclick = () => {
    $("#pick-container").hidden = false;
    setTimeout(() => {
      if (typeof L === "undefined") {
        feedback("Leaflet no está disponible", true);
        return;
      }
      if (!pickMap) {
        pickMap = L.map("pick-map").setView(centerLima, 12);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: "© OpenStreetMap",
        }).addTo(pickMap);
        let pickedMark = null;
        pickMap.on("click", (e) => {
          picked = e.latlng;
          if (pickedMark) pickMap.removeLayer(pickedMark);
          pickedMark = L.marker(picked).addTo(pickMap);
          feedback("Punto elegido: confirma la ubicación");
        });
      }
      pickMap.invalidateSize();
    }, 50);
  };
  $("#confirm-point").onclick = () => {
    if (!picked)
      return feedback("Selecciona un punto antes de confirmar.", true);
    f.elements.lat.value = picked.lat.toFixed(6);
    f.elements.lon.value = picked.lng.toFixed(6);
    f.elements.district.value =
      f.elements.district.value || "Punto seleccionado manualmente";
    $("#pick-container").hidden = true;
    feedback("Ubicación incorporada al reporte");
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    const b = reportFormData();
    if (!Number.isFinite(b.lat) || !Number.isFinite(b.lon))
      return feedback("Coordenadas inválidas", true);
    const review = $("#report-review");
    review.innerHTML = `<h2>Revisar reporte</h2><p><strong>Categoría:</strong> ${escapeHtml(b.category)}</p><p><strong>Descripción:</strong> ${escapeHtml(b.description)}</p><p><strong>Riesgo:</strong> ${riskText(b.risk)}</p><p><strong>Lugar:</strong> ${escapeHtml(b.district)}</p><p><strong>Coordenadas:</strong> ${b.lat.toFixed(5)}, ${b.lon.toFixed(5)}</p><p><strong>Estado inicial:</strong> Pendiente · 0 confirmaciones</p><div class="toolbar"><button id="save-report" class="btn">Confirmar publicación</button><button id="correct-report" class="outline">Corregir</button></div>`;
    review.hidden = false;
    f.hidden = true;
    $("#correct-report").onclick = () => {
      review.hidden = true;
      f.hidden = false;
    };
    $("#save-report").onclick = async () => {
      try {
        const data = editing
          ? await send("/reports/" + encodeURIComponent(editing), "PATCH", b)
          : await send("/reports", "POST", b);
        const previous = editing;
        resetForm();
        feedback(
          previous
            ? "Reporte " + data.report.id + " actualizado"
            : "Reporte " + data.report.id + " publicado con estado pendiente",
        );
        await refresh();
        nav("reports");
      } catch (x) {
        feedback(x.message, true);
      }
    };
  };
}
async function showDetail(id) {
  try {
    selected = (await api("/reports/" + encodeURIComponent(id))).report;
    const r = selected,
      div = $("#report-detail");
    const state = r.withdrawn ? "retirado" : r.verification;
    div.innerHTML = `<h2>${escapeHtml(r.category)} · ${escapeHtml(r.id)}</h2><p><strong>Ubicación:</strong> ${escapeHtml(r.district)}</p><p><strong>Fecha:</strong> ${dateText(r.created_at)}</p><p><strong>Verificación:</strong> <span class="badge ${state}">${state.toUpperCase()}</span></p><p><strong>Riesgo:</strong> ${riskText(r.risk)}</p><p><strong>Coordenadas:</strong> ${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}</p><p><strong>Confirmaciones comunitarias:</strong> ${r.confirmations}</p><p>${escapeHtml(r.description)}</p><div class="toolbar"><button class="btn" id="confirm-report">Confirmar información</button><button class="outline" id="view-evidence">Ver evidencia, si existe</button></div><div id="evidence-slot"></div>`;
    $("#confirm-report").disabled =
      r.withdrawn || r.verification === "descartado" || r.owner_id === me.id;
    $("#confirm-report").onclick = async () => {
      try {
        const p = await send(
          "/reports/" + encodeURIComponent(id) + "/confirm",
          "POST",
        );
        feedback(
          "Confirmación simulada registrada. Total: " + p.report.confirmations,
        );
        await refresh();
        showDetail(id);
      } catch (e) {
        feedback(e.message, true);
      }
    };
    $("#view-evidence").onclick = async () => {
      try {
        const p = await api("/reports/" + encodeURIComponent(id) + "/photo");
        const img = document.createElement("img");
        img.src = p.photo;
        img.alt = "Evidencia aportada por el reportante";
        img.style.maxWidth = "100%";
        $("#evidence-slot").replaceChildren(img);
      } catch (e) {
        feedback(e.message, true);
      }
    };
    const history = (
      await api("/reports/" + encodeURIComponent(id) + "/history")
    ).history;
    $("#report-history").innerHTML = history.length
      ? "<h2>Historial del incidente</h2>" +
        history
          .map(
            (h) =>
              `<article class="item"><strong>${escapeHtml(h.action)}</strong> · ${dateText(h.created_at)}<p>${escapeHtml(h.details)} · ${escapeHtml(h.actor)}</p></article>`,
          )
          .join("")
      : "";
    nav("detail");
  } catch (e) {
    feedback(e.message, true);
  }
}
async function loadSecurity() {
  if (me?.role !== "seguridad") return;
  try {
    const [data, history] = await Promise.all([
      api("/security/reports"),
      api("/security/history"),
    ]);
    secReports = data.reports;
    $("#security-pending").innerHTML =
      secReports
        .filter((r) => r.verification === "pendiente")
        .map((r) => reportCard(r))
        .join("") || "<p>No hay reportes pendientes.</p>";
    const el = $("#security-report");
    const old = el.value;
    el.innerHTML = secReports
      .map(
        (r) =>
          `<option value="${escapeHtml(r.id)}">${escapeHtml(r.id)} · ${escapeHtml(r.category)} (${r.verification})</option>`,
      )
      .join("");
    if (secReports.some((r) => r.id === old)) el.value = old;
    syncSecurityForm();
    $("#security-history").innerHTML = history.history.length
      ? `<div class="table-wrap"><table><thead><tr><th>Reporte</th><th>Acción</th><th>Resultado registrado</th><th>Fecha</th><th>Agente</th></tr></thead><tbody>${history.history.map((h) => `<tr><td>${escapeHtml(h.report_id)}</td><td>${escapeHtml(h.action)}</td><td>${escapeHtml(h.details)}</td><td>${dateText(h.created_at)}</td><td>${escapeHtml(h.actor)}</td></tr>`).join("")}</tbody></table></div>`
      : "<p>Historial vacío.</p>";
  } catch (e) {
    feedback(e.message, true);
  }
}
function syncSecurityForm() {
  const r = secReports.find((x) => x.id === $("#security-report").value);
  if (!r) return;
  const f = $("#security-form");
  f.elements.assignee.value = r.assignee;
  f.elements.attention.value = r.attention;
  f.elements.verification.value = r.verification;
}
function renderPrefs() {
  if (!prefs) return;
  const f = $("#settings-form");
  f.elements.routes.value = prefs.routes;
  f.elements.hour_start.value = prefs.hour_start;
  f.elements.hour_end.value = prefs.hour_end;
  f.elements.radius.value = prefs.radius;
  f.elements.mute.value = "0";
  $("#settings-status").textContent =
    prefs.mute_until > Date.now()
      ? "Alertas silenciadas hasta " + dateText(prefs.mute_until)
      : "Alertas activas según el horario configurado";
}
function setupOtherForms() {
  $("#reset-demo").onclick = () => {
    if (
      !confirm(
        "¿Restablecer todos los datos ficticios de esta demostración local?",
      )
    )
      return;
    window.SafeCampusDemo.reset();
    feedback("Datos de prueba restablecidos");
    loggedIn();
  };
  const pf = $("#settings-form");
  pf.onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(pf)),
      minutes = Number(d.mute);
    try {
      prefs = await send("/preferences", "PATCH", {
        routes: d.routes,
        hour_start: d.hour_start,
        hour_end: d.hour_end,
        radius: Number(d.radius),
        mute_until: minutes ? Date.now() + minutes * 60000 : 0,
      });
      renderPrefs();
      feedback("Preferencias simuladas guardadas en este navegador");
    } catch (x) {
      feedback(x.message, true);
    }
  };
  $("#security-report").onchange = syncSecurityForm;
  $("#security-form").onsubmit = async (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target));
    const id = b.report;
    delete b.report;
    if (!confirm("¿Confirmas actualizar el incidente " + id + "?")) return;
    try {
      await send("/reports/" + encodeURIComponent(id) + "/manage", "POST", b);
      feedback(
        "Gestión ficticia de " + id + " registrada en el historial local",
      );
      await refresh();
    } catch (x) {
      feedback(x.message, true);
    }
  };
  $("#notice-form").onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    try {
      const r = await send("/notices", "POST", data);
      feedback(
        `Comunicado ficticio guardado localmente. Avisos simulados generados: ${r.recipients}`,
      );
      e.target.reset();
      await refresh();
      nav("community");
    } catch (x) {
      feedback(x.message, true);
    }
  };
  $("#read-alerts").onclick = async () => {
    await send("/alerts/read", "POST");
    await refresh();
  };
  $("#permission-notifications").onclick = async () => {
    if (!("Notification" in window))
      return feedback("Notificaciones del navegador no compatibles", true);
    const p = await Notification.requestPermission();
    feedback("Permiso de notificaciones: " + p);
  };
}
function connectEvents() {
  // Se actualiza la vista al cambiar los datos locales o al editar en otra pestaña.
  // No son eventos en tiempo real entre equipos ni notificaciones push.
  if (window.__safeCampusDemoListening) return;
  window.__safeCampusDemoListening = true;
  window.addEventListener("safecampus:change", async () => {
    try {
      await refresh();
    } catch (err) {
      feedback(err.message, true);
    }
  });
}
function handleActions() {
  document.addEventListener("click", async (e) => {
    const go = e.target.closest("[data-nav]");
    if (go) {
      if (go.dataset.nav === "report-new") resetForm();
      nav(go.dataset.nav);
      return;
    }
    const detail = e.target.closest("[data-detail]");
    if (detail) return showDetail(detail.dataset.detail);
    const edit = e.target.closest("[data-edit]");
    if (edit) {
      try {
        const r = (
          await api("/reports/" + encodeURIComponent(edit.dataset.edit))
        ).report;
        fillForm(r);
        nav("report-new");
      } catch (x) {
        feedback(x.message, true);
      }
      return;
    }
    const wd = e.target.closest("[data-withdraw]");
    if (wd) {
      if (
        !confirm(
          "¿Retirar tu reporte pendiente? Dejará de aparecer en el mapa.",
        )
      )
        return;
      try {
        await send(
          "/reports/" + encodeURIComponent(wd.dataset.withdraw) + "/withdraw",
          "POST",
        );
        feedback("Reporte retirado del mapa activo");
        await refresh();
      } catch (x) {
        feedback(x.message, true);
      }
    }
  });
}

async function start() {
  initMapInteractions();
  setupReportForm();
  setupOtherForms();
  handleActions();
  try {
    await loggedIn();
    feedback(
      "Demostración local activa. Todos los incidentes iniciales son ficticios.",
    );
  } catch (err) {
    feedback("No se pudo iniciar la demostración: " + err.message, true);
  }
}
document.addEventListener("DOMContentLoaded", start);
