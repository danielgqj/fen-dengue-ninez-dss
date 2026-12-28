const DEPT_CENTERS = {
  ALL: { center: [-75.0152, -9.19], zoom: 5.2 },
  AMAZONAS: { center: [-78.1, -5.2], zoom: 7.2 },
  ANCASH: { center: [-77.5, -9.5], zoom: 7.4 },
  APURIMAC: { center: [-73.0, -14.0], zoom: 8.0 },
  AREQUIPA: { center: [-71.9, -15.8], zoom: 7.0 },
  AYACUCHO: { center: [-74.2, -13.9], zoom: 7.3 },
  CAJAMARCA: { center: [-78.5, -6.5], zoom: 7.3 },
  CALLAO: { center: [-77.13, -12.05], zoom: 11.2 },
  CUSCO: { center: [-71.97, -13.53], zoom: 7.2 },
  HUANCAVELICA: { center: [-74.9, -12.9], zoom: 8.0 },
  HUANUCO: { center: [-76.0, -9.5], zoom: 7.5 },
  ICA: { center: [-75.7, -14.1], zoom: 8.0 },
  JUNIN: { center: [-75.2, -11.5], zoom: 7.5 },
  LA_LIBERTAD: { center: [-78.5, -7.9], zoom: 7.5 },
  LAMBAYEQUE: { center: [-79.84, -6.7], zoom: 8.5 },
  LIMA: { center: [-76.9, -11.9], zoom: 7.5 },
  LORETO: { center: [-74.2, -4.5], zoom: 6.2 },
  MADRE_DE_DIOS: { center: [-70.2, -12.0], zoom: 7.0 },
  MOQUEGUA: { center: [-70.9, -16.8], zoom: 8.2 },
  PASCO: { center: [-75.6, -10.4], zoom: 8.0 },
  PIURA: { center: [-80.6328, -5.1945], zoom: 7.8 },
  PUNO: { center: [-70.0, -15.2], zoom: 7.2 },
  SAN_MARTIN: { center: [-76.8, -7.0], zoom: 7.2 },
  TACNA: { center: [-70.25, -17.8], zoom: 8.3 },
  TUMBES: { center: [-80.45, -3.57], zoom: 8.8 },
  UCAYALI: { center: [-73.5, -9.5], zoom: 6.8 }
};

const ALL_DEPARTMENTS = [
  "AMAZONAS", "ANCASH", "APURIMAC", "AREQUIPA", "AYACUCHO",
  "CAJAMARCA", "CALLAO", "CUSCO", "HUANCAVELICA", "HUANUCO",
  "ICA", "JUNIN", "LA LIBERTAD", "LAMBAYEQUE", "LIMA",
  "LORETO", "MADRE DE DIOS", "MOQUEGUA", "PASCO", "PIURA",
  "PUNO", "SAN MARTIN", "TACNA", "TUMBES", "UCAYALI"
];

const map = new maplibregl.Map({
  container: "map",
  style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  center: DEPT_CENTERS.ALL.center,
  zoom: DEPT_CENTERS.ALL.zoom
});

let distritosData = [];
let mapaGeoJSON = null;
let denguePuntosGeoJSON = null;
let selectedDepartamento = "ALL";
let drillProvincia = null;
let drillDistritoUbigeo = null;
let heatmapVisible = true;
let distritosVisible = true;
let mapEventsBound = false;

function normDepa(val) {
  return String(val || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");
}

function campoEscenario(escenario) {
  if (escenario === "bueno_6s") return "proy_bueno_6s";
  if (escenario === "malo_6s") return "proy_malo_6s";
  return "proy_regular_6s";
}

function labelEscenario(escenario) {
  if (escenario === "bueno_6s") return "Bueno (6 sem)";
  if (escenario === "malo_6s") return "Malo (6 sem)";
  return "Regular (6 sem)";
}

function setHeatmapVisibility(visible) {
  heatmapVisible = visible;
  const vis = visible ? "visible" : "none";
  if (map.getLayer("dengue-heatmap")) {
    map.setLayoutProperty("dengue-heatmap", "visibility", vis);
  }
  if (map.getLayer("dengue-pts-circle")) {
    map.setLayoutProperty("dengue-pts-circle", "visibility", vis);
  }
  const checkbox = document.getElementById("toggle-heatmap");
  if (checkbox && checkbox.checked !== visible) {
    checkbox.checked = visible;
  }
}

function setDistritosVisibility(visible) {
  distritosVisible = visible;
  const vis = visible ? "visible" : "none";
  if (map.getLayer("distritos-fill")) {
    map.setLayoutProperty("distritos-fill", "visibility", vis);
  }
  if (map.getLayer("distritos-line")) {
    map.setLayoutProperty("distritos-line", "visibility", vis);
  }
  const checkbox = document.getElementById("toggle-distritos");
  if (checkbox && checkbox.checked !== visible) {
    checkbox.checked = visible;
  }
}

function getGeoLookup() {
  const lookup = new Map();
  for (const f of mapaGeoJSON?.features || []) {
    const p = f.properties || {};
    const ubigeo = String(p.ubigeo || p.UBIGEO || "").trim().padStart(6, "0");
    if (ubigeo) {
      lookup.set(ubigeo, {
        departamento: normDepa(p.departamento || p.nombdep || ""),
        provincia: String(p.provincia || p.nombprov || "").trim(),
        distrito: String(p.distrito || p.nombdist || ubigeo).trim()
      });
    }
  }
  return lookup;
}

function getEnrichedDistritos() {
  const lookup = getGeoLookup();
  return (distritosData || []).map(d => {
    const ubigeo = String(d.ubigeo || "").trim().padStart(6, "0");
    const geo = lookup.get(ubigeo) || {};
    const depCode = normDepa(d.departamento || geo.departamento || "");
    const prov = String(d.provincia || geo.provincia || "Sin provincia").trim();
    const dist = String(d.distrito || geo.distrito || ubigeo).trim();
    return {
      ...d,
      ubigeo,
      _depCode: depCode,
      _prov: prov,
      _dist: dist,
      _casos: Number(d.casos_domicilio || 0),
      _colegios: Number(d.colegios_afectados || 0),
      _pctGeo: Number(d.pct_geo_domicilio || 0)
    };
  });
}

async function ensureControls() {
  const escenarioSelect = document.getElementById("escenario");
  const host = escenarioSelect?.parentElement || document.body;

  let cachedSet = new Set();
  try {
    const r = await fetch("/api/departamentos");
    if (r.ok) {
      const info = await r.json();
      cachedSet = new Set((info.cacheados || []).map(normDepa));
    }
  } catch (_) {}

  let depSelect = document.getElementById("departamento");
  if (!depSelect) {
    const wrap = document.createElement("div");
    wrap.style.marginTop = "8px";

    const lbl = document.createElement("label");
    lbl.htmlFor = "departamento";
    lbl.textContent = "Ámbito territorial:";
    lbl.style.display = "block";
    lbl.style.fontSize = "0.85rem";
    lbl.style.marginBottom = "4px";

    depSelect = document.createElement("select");
    depSelect.id = "departamento";
    depSelect.style.width = "100%";

    const optAll = document.createElement("option");
    optAll.value = "ALL";
    optAll.textContent = "Todo el Perú (25 deptos)";
    depSelect.appendChild(optAll);

    for (const d of ALL_DEPARTMENTS) {
      const code = normDepa(d);
      const opt = document.createElement("option");
      opt.value = code;
      opt.textContent = cachedSet.has(code) ? `${d} (caché)` : d;
      depSelect.appendChild(opt);
    }

    wrap.appendChild(lbl);
    wrap.appendChild(depSelect);
    if (escenarioSelect && escenarioSelect.nextSibling) {
      host.insertBefore(wrap, escenarioSelect.nextSibling);
    } else {
      host.appendChild(wrap);
    }
  }

  selectedDepartamento = "ALL";
  depSelect.value = "ALL";

  depSelect.onchange = async (e) => {
    selectedDepartamento = e.target.value || "ALL";
    drillProvincia = null;
    drillDistritoUbigeo = null;
    await Promise.all([loadMeta(), loadDistritos(), loadMapa(), loadDengueHeatmap()]);
    const cam = DEPT_CENTERS[selectedDepartamento] || DEPT_CENTERS.ALL;
    map.flyTo({ center: cam.center, zoom: cam.zoom, duration: 700 });
  };

  let checkbox = document.getElementById("toggle-heatmap");
  if (!checkbox) {
    const label = document.createElement("label");
    label.style.display = "flex";
    label.style.alignItems = "center";
    label.style.gap = "6px";
    label.style.marginTop = "8px";
    label.style.fontSize = "0.9rem";
    label.style.cursor = "pointer";

    checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = "toggle-heatmap";
    checkbox.checked = heatmapVisible;

    const span = document.createElement("span");
    span.textContent = "Mapa de calor dengue (geo_pts)";

    label.appendChild(checkbox);
    label.appendChild(span);
    depSelect.parentElement.insertAdjacentElement("afterend", label);
  }
  checkbox.checked = heatmapVisible;
  checkbox.onchange = (e) => setHeatmapVisibility(Boolean(e.target.checked));

  let distCheckbox = document.getElementById("toggle-distritos");
  if (!distCheckbox) {
    const label = document.createElement("label");
    label.style.display = "flex";
    label.style.alignItems = "center";
    label.style.gap = "6px";
    label.style.marginTop = "6px";
    label.style.fontSize = "0.9rem";
    label.style.cursor = "pointer";

    distCheckbox = document.createElement("input");
    distCheckbox.type = "checkbox";
    distCheckbox.id = "toggle-distritos";
    distCheckbox.checked = distritosVisible;

    const span = document.createElement("span");
    span.textContent = "Límites y relleno distrital (IPI)";

    label.appendChild(distCheckbox);
    label.appendChild(span);
    checkbox.parentElement.insertAdjacentElement("afterend", label);
  }
  distCheckbox.checked = distritosVisible;
  distCheckbox.onchange = (e) => setDistritosVisibility(Boolean(e.target.checked));
}

async function loadMeta() {
  const qs = encodeURIComponent(selectedDepartamento || "ALL");
  let el = document.getElementById("fecha-corte");
  if (!el) {
    const anchor = document.querySelector("#sidebar .subtitle, #sidebar h2, h2, h1");
    el = document.createElement("p");
    el.id = "fecha-corte";
    el.className = "metric";
    anchor?.insertAdjacentElement("afterend", el);
  }

  try {
    const res = await fetch(`/api/meta?departamento=${qs}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const meta = await res.json();

    if (!meta.fecha_corte && !meta.semana_situacional) {
      el.textContent = "Corte CDC: sin dato en caché";
      return;
    }

    const seTxt = meta.semana_situacional ? `<strong>${meta.semana_situacional}</strong>` : "SE sin dato";
    const corteTxt = meta.fecha_corte ? ` · ${meta.fecha_corte}` : "";
    const rango =
      meta.rango_inicio && meta.fecha_corte && meta.rango_inicio !== meta.fecha_corte
        ? ` (${meta.rango_inicio} a ${meta.fecha_corte})`
        : "";
    const deptosTxt =
      selectedDepartamento === "ALL" && typeof meta.departamentos_cacheados === "number"
        ? ` · ${meta.departamentos_cacheados} deptos`
        : "";

    const alertas = [];
    if (meta.cortes_disparos) alertas.push("cortes mixtos");
    if (meta.se_disparos) alertas.push("SE distintas");
    const alertaHtml = alertas.length
      ? ` · <span style="color:#b45309;font-weight:600;">⚠ ${alertas.join(" · ")}</span>`
      : "";

    el.innerHTML = `Corte CDC: ${seTxt}${corteTxt}${rango}${deptosTxt}${alertaHtml}`;
  } catch (err) {
    console.warn("Error cargando /api/meta:", err);
    el.textContent = "Corte CDC: no disponible";
  }
}

async function loadDistritos() {
  try {
    const qs = selectedDepartamento !== "ALL"
      ? `?departamento=${encodeURIComponent(selectedDepartamento)}`
      : "";
    const res = await fetch(`/api/distritos${qs}`);
    distritosData = await res.json();
  } catch (err) {
    console.error("Error cargando /api/distritos:", err);
    distritosData = [];
  }
  renderPanel();
}

function aggregateBy(rows, keyFn) {
  const mapAcc = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!k) continue;
    const prev = mapAcc.get(k) || { key: k, casos: 0, colegios: 0, distritos: 0, geoOk: 0 };
    prev.casos += r._casos;
    prev.colegios += r._colegios;
    prev.distritos += 1;
    if (r._pctGeo >= 0.5) prev.geoOk += 1;
    mapAcc.set(k, prev);
  }
  return Array.from(mapAcc.values()).sort((a, b) => b.casos - a.casos);
}

function renderPanel() {
  const escenario = document.getElementById("escenario").value;
  const panel = document.getElementById("analytics-panel");
  if (!panel) return;

  const rows = getEnrichedDistritos();
  if (!rows.length) {
    const ambito = selectedDepartamento === "ALL" ? "Perú" : selectedDepartamento;
    panel.innerHTML = `<p class="metric">Sin datos DSS para ${ambito}.</p>`;
    return;
  }

  const activeDep = selectedDepartamento !== "ALL" ? selectedDepartamento : null;
  let scoped = rows;
  if (activeDep) scoped = scoped.filter(r => r._depCode === activeDep);
  if (drillProvincia) scoped = scoped.filter(r => r._prov === drillProvincia);

  const totalCasos = scoped.reduce((acc, r) => acc + r._casos, 0);
  const totalColegios = scoped.reduce((acc, r) => acc + r._colegios, 0);
  const totalProy = scoped.reduce((acc, r) => acc + Number(r.escenarios?.[escenario] || 0), 0);
  const geoOkCount = scoped.filter(r => r._pctGeo >= 0.5).length;
  const geoOkPct = scoped.length ? Math.round((geoOkCount / scoped.length) * 100) : 0;

  let nivel = "departamento";
  let tituloGraf = "Casos por departamento (clic para abrir provincias)";
  let items = aggregateBy(scoped, r => r._depCode);

  if (activeDep && !drillProvincia) {
    nivel = "provincia";
    tituloGraf = `Provincias de ${activeDep.replace(/_/g, " ")} (clic para distritos)`;
    items = aggregateBy(scoped, r => r._prov);
  } else if (drillProvincia) {
    nivel = "distrito";
    tituloGraf = `Distritos de ${drillProvincia} — Proy. ${labelEscenario(escenario)}`;
    items = scoped
      .slice()
      .sort((a, b) => b._casos - a._casos)
      .map(r => ({
        key: r._dist,
        ubigeo: r.ubigeo,
        casos: r._casos,
        proy: Number(r.escenarios?.[escenario] || 0),
        pctGeo: r._pctGeo
      }));
  }

  const maxVal = Math.max(1, ...items.map(i => i.casos));
  const barsHtml = items.slice(0, 12).map(it => {
    const pct = Math.max(2, Math.round((it.casos / maxVal) * 100));
    const leafClass = nivel === "distrito" ? "leaf" : "";
    const extra = nivel === "distrito"
      ? ` title="Proy: ${it.proy} · Geo: ${Math.round(it.pctGeo * 100)}%"`
      : ` data-key="${encodeURIComponent(it.key)}"`;
    return `
      <div class="bar-row ${leafClass}"${extra}>
        <div class="bar-label" title="${it.key}">${it.key.replace(/_/g, " ")}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <div class="bar-val">${it.casos}</div>
      </div>
    `;
  }).join("");

  panel.innerHTML = `
    <div class="crumb-bar">
      <button type="button" class="crumb-btn ${!activeDep ? "active" : ""}" id="crumb-peru">Perú</button>
      ${activeDep ? `<button type="button" class="crumb-btn ${!drillProvincia ? "active" : ""}" id="crumb-dep">${activeDep.replace(/_/g, " ")}</button>` : ""}
      ${drillProvincia ? `<button type="button" class="crumb-btn active" id="crumb-prov">${drillProvincia}</button>` : ""}
    </div>

    <div class="summary-strip">
      <div class="kpi-box"><div class="lbl">Casos SE</div><div class="val">${totalCasos}</div></div>
      <div class="kpi-box"><div class="lbl">Proy. 6s</div><div class="val">${totalProy}</div></div>
      <div class="kpi-box"><div class="lbl">Colegios</div><div class="val">${totalColegios}</div></div>
    </div>

    <div class="chart-card">
      <p class="chart-title">${tituloGraf}</p>
      ${barsHtml || `<p class="metric">Sin registros en este nivel.</p>`}
    </div>

    <div class="chart-card">
      <p class="chart-title">Cobertura geo domicilio ≥ 50% (${geoOkPct}% distritos)</p>
      <div class="geo-stack">
        <div class="geo-ok" style="width:${geoOkPct}%"></div>
        <div class="geo-low" style="width:${100 - geoOkPct}%"></div>
      </div>
    </div>
  `;

  document.getElementById("crumb-peru")?.addEventListener("click", async () => {
    selectedDepartamento = "ALL";
    drillProvincia = null;
    drillDistritoUbigeo = null;
    const depSelect = document.getElementById("departamento");
    if (depSelect) depSelect.value = "ALL";
    await Promise.all([loadMeta(), loadDistritos(), loadMapa(), loadDengueHeatmap()]);
    map.flyTo({ ...DEPT_CENTERS.ALL, duration: 700 });
  });

  document.getElementById("crumb-dep")?.addEventListener("click", () => {
    drillProvincia = null;
    drillDistritoUbigeo = null;
    renderPanel();
  });

  if (nivel !== "distrito") {
    panel.querySelectorAll(".bar-row[data-key]").forEach(el => {
      el.addEventListener("click", async () => {
        const key = decodeURIComponent(el.dataset.key);
        if (nivel === "departamento") {
          selectedDepartamento = key;
          drillProvincia = null;
          const depSelect = document.getElementById("departamento");
          if (depSelect) depSelect.value = key;
          await Promise.all([loadMeta(), loadDistritos(), loadMapa(), loadDengueHeatmap()]);
          const cam = DEPT_CENTERS[key] || DEPT_CENTERS.ALL;
          map.flyTo({ center: cam.center, zoom: cam.zoom, duration: 700 });
        } else if (nivel === "provincia") {
          drillProvincia = key;
          renderPanel();
        }
      });
    });
  }
}

function bindMapEvents() {
  if (mapEventsBound) return;
  mapEventsBound = true;

  map.on("mouseenter", "distritos-fill", () => {
    map.getCanvas().style.cursor = "pointer";
  });

  map.on("mouseleave", "distritos-fill", () => {
    map.getCanvas().style.cursor = "";
  });

  map.on("click", "distritos-fill", (e) => {
    const p = e.features?.[0]?.properties || {};
    const esc = document.getElementById("escenario").value;
    const proy = p[campoEscenario(esc)] ?? "-";
    const nombre = p.distrito || p.nombdist || p.ubigeo || "Distrito";
    const titulo = p.ubigeo && nombre !== p.ubigeo ? `${nombre} (${p.ubigeo})` : nombre;
    const ubicacionTxt = [p.provincia, p.departamento].filter(Boolean).join(" — ");
    const pctGeo = Number(p.pct_geo_domicilio || 0);
    const alertaGeo = pctGeo < 0.5
      ? `<br/><span style="color:#b45309;font-weight:600;">⚠ Geo domicilio: ${(pctGeo * 100).toFixed(0)}%</span>`
      : "";

    new maplibregl.Popup()
      .setLngLat(e.lngLat)
      .setHTML(
        `<strong>${titulo}</strong>` +
        (ubicacionTxt ? `<br/><small>${ubicacionTxt}</small>` : "") +
        `<br/>IPI: ${(Number(p.ipi || 0) * 100).toFixed(0)} / 100` +
        `<br/>Proy. ${labelEscenario(esc)}: <strong>${proy}</strong> casos` +
        `<br/>Colegios afectados: ${p.colegios_afectados ?? 0}` +
        alertaGeo
      )
      .addTo(map);
  });
}

async function loadMapa() {
  try {
    const qs = selectedDepartamento !== "ALL"
      ? `?departamento=${encodeURIComponent(selectedDepartamento)}`
      : "";
    const res = await fetch(`/api/mapa${qs}`);
    mapaGeoJSON = await res.json();
  } catch (err) {
    console.error("Error cargando /api/mapa:", err);
    return;
  }

  if (!mapaGeoJSON || !Array.isArray(mapaGeoJSON.features)) return;

  if (map.getSource("distritos")) {
    map.getSource("distritos").setData(mapaGeoJSON);
    setDistritosVisibility(distritosVisible);
    renderPanel();
    return;
  }

  map.addSource("distritos", { type: "geojson", data: mapaGeoJSON });
  map.addLayer({
    id: "distritos-fill",
    type: "fill",
    source: "distritos",
    layout: { visibility: distritosVisible ? "visible" : "none" },
    paint: {
      "fill-color": [
        "interpolate", ["linear"], ["coalesce", ["get", "ipi"], 0],
        0, "#e2e8f0", 0.4, "#f59e0b", 0.75, "#ea580c", 1, "#991b1b"
      ],
      "fill-opacity": 0.45
    }
  });
  map.addLayer({
    id: "distritos-line",
    type: "line",
    source: "distritos",
    layout: { visibility: distritosVisible ? "visible" : "none" },
    paint: { "line-color": "#334155", "line-width": 1.1 }
  });
  bindMapEvents();
  renderPanel();
}

async function loadDengueHeatmap() {
  try {
    const qs = encodeURIComponent(selectedDepartamento || "ALL");
    const res = await fetch(`/api/dengue-puntos?departamento=${qs}`);
    if (!res.ok) {
      denguePuntosGeoJSON = { type: "FeatureCollection", features: [] };
      if (map.getSource("dengue-geo-pts")) map.getSource("dengue-geo-pts").setData(denguePuntosGeoJSON);
      return;
    }
    denguePuntosGeoJSON = await res.json();
  } catch (err) {
    console.error("Error cargando /api/dengue-puntos:", err);
    return;
  }

  if (!denguePuntosGeoJSON || !Array.isArray(denguePuntosGeoJSON.features)) return;

  if (map.getSource("dengue-geo-pts")) {
    map.getSource("dengue-geo-pts").setData(denguePuntosGeoJSON);
    setHeatmapVisibility(heatmapVisible);
    return;
  }

  map.addSource("dengue-geo-pts", { type: "geojson", data: denguePuntosGeoJSON });
  const beforeId = map.getLayer("distritos-line") ? "distritos-line" : undefined;

  map.addLayer(
    {
      id: "dengue-heatmap",
      type: "heatmap",
      source: "dengue-geo-pts",
      maxzoom: 14,
      layout: { visibility: heatmapVisible ? "visible" : "none" },
      paint: {
        "heatmap-weight": ["interpolate", ["linear"], ["coalesce", ["get", "peso"], 1], 1, 0.25, 10, 1],
        "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 5, 0.75, 12, 1.9],
        "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 5, 8, 12, 26],
        "heatmap-color": [
          "interpolate", ["linear"], ["heatmap-density"],
          0, "rgba(0, 0, 0, 0)",
          0.2, "rgba(103, 169, 207, 0.55)",
          0.45, "rgba(253, 187, 132, 0.75)",
          0.7, "rgba(239, 101, 72, 0.88)",
          1, "rgba(153, 0, 13, 0.96)"
        ],
        "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0.85, 14, 0.15]
      }
    },
    beforeId
  );

  map.addLayer(
    {
      id: "dengue-pts-circle",
      type: "circle",
      source: "dengue-geo-pts",
      minzoom: 12,
      layout: { visibility: heatmapVisible ? "visible" : "none" },
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "peso"], 1], 1, 3.5, 10, 9],
        "circle-color": "#b30000",
        "circle-opacity": 0.75,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1
      }
    },
    beforeId
  );
}

document.getElementById("escenario").addEventListener("change", () => {
  renderPanel();
});

map.on("load", async () => {
  await ensureControls();
  await Promise.all([loadMeta(), loadDistritos(), loadMapa(), loadDengueHeatmap()]);
});