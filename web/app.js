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

const FALLBACK_OSM_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "© OpenStreetMap contributors"
    }
  },
  layers: [
    {
      id: "osm-base",
      type: "raster",
      source: "osm",
      minzoom: 0,
      maxzoom: 19
    }
  ]
};

const EMPTY_STYLE = {
  version: 8,
  sources: {},
  layers: []
};

const map = new maplibregl.Map({
  container: "map",
  style: FALLBACK_OSM_STYLE,
  center: DEPT_CENTERS.ALL.center,
  zoom: DEPT_CENTERS.ALL.zoom
});

let distritosData = [];
let mapaGeoJSON = null;
let denguePuntosGeoJSON = null;
let senamhiStaGeoJSON = null;
let selectedDepartamento = "ALL";
let drillProvincia = null;
let drillDistritoUbigeo = null;
let selectedDistrictUbigeo = "__ALL__";
let heatmapVisible = true;
let distritosVisible = true;
let senamhiVisible = true;
let senamhiAviso24hVisible = true;
let mapEventsBound = false;
let styleFallbackStage = 0; // 0 = OSM, 1 = EMPTY_STYLE
let initialDataLoaded = false;

// Estado de la línea temporal SE
let historyCortes = [];
let activeSe = null; // null = corte vigente / SE 51-2026
let timelineTimer = null;
let heatmapFetchSeq = 0;
let senamhiFetchSeq = 0;

// Caché global del historial observado por ubigeo
const districtHistoryCache = new Map();

// Rango de acumulado georreferenciado (SE 26 - SE 51) para todo el Perú
const SE_RANGE_MIN = 26;
const SE_RANGE_MAX = 51;
const districtRangeSumCache = new Map();
const deptRangeSumCache = new Map();
let rangeSumRefreshSeq = 0;

// Caché liviana del histórico infantil FEN/Yaku (35.1 KB)
let fenNinezCache = null;
let fenNinezLoadPromise = null;
let fenNinezSexo = "total"; // "total" | "F" | "M"

// Caché de proyección híbrida niñez 6s por sexo
let proyNinezHibridaCache = null;
let proyNinezHibridaLoadPromise = null;

function showMapNotice(message) {
  const host = document.getElementById("map");
  if (!host) return;
  let box = document.getElementById("map-status-notice");
  if (!box) {
    box = document.createElement("div");
    box.id = "map-status-notice";
    box.style.position = "absolute";
    box.style.top = "12px";
    box.style.right = "12px";
    box.style.zIndex = "5";
    box.style.background = "rgba(15, 23, 42, 0.9)";
    box.style.color = "#f8fafc";
    box.style.padding = "8px 12px";
    box.style.borderRadius = "8px";
    box.style.fontSize = "0.82rem";
    box.style.maxWidth = "340px";
    host.appendChild(box);
  }
  box.textContent = message;
}

function clearMapNotice() {
  document.getElementById("map-status-notice")?.remove();
}

function ensurePanelTooltip() {
  let tip = document.getElementById("proj-hover-tooltip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "proj-hover-tooltip";
    tip.style.position = "fixed";
    tip.style.zIndex = "50";
    tip.style.pointerEvents = "none";
    tip.style.display = "none";
    tip.style.background = "rgba(15, 23, 42, 0.94)";
    tip.style.color = "#f8fafc";
    tip.style.padding = "5px 8px";
    tip.style.borderRadius = "6px";
    tip.style.fontSize = "0.72rem";
    tip.style.lineHeight = "1.25";
    tip.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.2)";
    tip.style.whiteSpace = "nowrap";
    document.body.appendChild(tip);
  }
  return tip;
}

function bindSvgPointTooltips(containerEl) {
  if (!containerEl) return;
  const tip = ensurePanelTooltip();

  const showTip = (e, target) => {
    const text = target.getAttribute("data-tip");
    if (!text) return;
    tip.textContent = text;
    tip.style.display = "block";
    const offset = 12;
    const maxX = window.innerWidth - tip.offsetWidth - 8;
    const x = Math.min(maxX, Math.max(8, e.clientX + offset));
    const y = Math.max(8, e.clientY - tip.offsetHeight - 8);
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };

  containerEl.onpointermove = (e) => {
    const target = e.target.closest("[data-tip]");
    if (!target) {
      tip.style.display = "none";
      return;
    }
    showTip(e, target);
  };

  containerEl.onpointerleave = () => {
    tip.style.display = "none";
  };
}

function normDepa(val) {
  return String(val || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");
}

function cleanUtfLabel(txt) {
  return String(txt || "")
    .replace(/PARI\uFFFDAS/gi, "PARIÑAS")
    .replace(/\uFFFD/g, "Ñ")
    .trim();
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

function parseSeNumber(seStr) {
  const m = String(seStr || "").match(/SE\s*(\d+)/i);
  return m ? Number(m[1]) : null;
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

function setSenamhiVisibility(visible) {
  senamhiVisible = visible;
  const vis = visible ? "visible" : "none";
  if (map.getLayer("senamhi-sta-layer")) {
    map.setLayoutProperty("senamhi-sta-layer", "visibility", vis);
  }
  const checkbox = document.getElementById("toggle-senamhi-sta");
  if (checkbox && checkbox.checked !== visible) {
    checkbox.checked = visible;
  }
}

function setSenamhiAviso24hVisibility(visible) {
  senamhiAviso24hVisible = visible;
  const vis = visible ? "visible" : "none";
  if (map.getLayer("senamhi-aviso24h-wms")) {
    map.setLayoutProperty("senamhi-aviso24h-wms", "visibility", vis);
  }
  const btn = document.getElementById("toggle-senamhi-aviso24h");
  if (btn) {
    btn.setAttribute("aria-pressed", String(visible));
    btn.classList.toggle("active", visible);
    btn.textContent = visible ? "Senamhi aviso 24h: ON" : "Senamhi aviso 24h: OFF";
  }
}

function loadSenamhiAviso24hWms() {
  const sourceId = "senamhi-aviso24h-wms-src";
  const layerId = "senamhi-aviso24h-wms";

  const wmsTiles = [
    "/api/senamhi/aviso24h/wms" +
      "?srs=EPSG:3857" +
      "&width=256&height=256" +
      "&bbox={bbox-epsg-3857}"
  ];

  try {
    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: "raster",
        tiles: wmsTiles,
        tileSize: 256,
        attribution: "SENAMHI - Aviso de lluvias 24h"
      });
    }

    if (!map.getLayer(layerId)) {
      const beforeId = map.getLayer("distritos-fill") ? "distritos-fill" : undefined;
      map.addLayer(
        {
          id: layerId,
          type: "raster",
          source: sourceId,
          layout: { visibility: senamhiAviso24hVisible ? "visible" : "none" },
          paint: { "raster-opacity": 0.7 }
        },
        beforeId
      );
    } else {
      setSenamhiAviso24hVisibility(senamhiAviso24hVisible);
    }
  } catch (err) {
    console.warn("No se pudo cargar WMS Aviso 24h SENAMHI:", err);
  }
}

function setActiveSeLabel(txt) {
  const lbl = document.getElementById("timeline-se-label");
  if (lbl) lbl.textContent = txt;
}

function stopTimelinePlay() {
  if (timelineTimer) {
    clearInterval(timelineTimer);
    timelineTimer = null;
  }
  const btn = document.getElementById("timeline-play-btn");
  if (btn) btn.textContent = "Play";
}

function flyToDistrictFeature(ubigeo, fallbackDepCode) {
  const targetUb = String(ubigeo || "").trim().padStart(6, "0");
  const feat = (mapaGeoJSON?.features || []).find(f => {
    const p = f.properties || {};
    return String(p.ubigeo || p.UBIGEO || "").trim().padStart(6, "0") === targetUb;
  });

  if (feat?.geometry) {
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    const walkCoords = (coords) => {
      if (!Array.isArray(coords)) return;
      if (typeof coords[0] === "number" && typeof coords[1] === "number") {
        const [lng, lat] = coords;
        if (lng < minLng) minLng = lng;
        if (lat < minLat) minLat = lat;
        if (lng > maxLng) maxLng = lng;
        if (lat > maxLat) maxLat = lat;
        return;
      }
      coords.forEach(walkCoords);
    };
    walkCoords(feat.geometry.coordinates);

    if (Number.isFinite(minLng) && Number.isFinite(minLat)) {
      if (minLng === maxLng && minLat === maxLat) {
        map.flyTo({ center: [minLng, minLat], zoom: 11.5, duration: 700 });
      } else {
        map.fitBounds(
          [[minLng, minLat], [maxLng, maxLat]],
          { padding: 48, maxZoom: 12, duration: 700 }
        );
      }
      return;
    }
  }

  const cam = DEPT_CENTERS[fallbackDepCode] || DEPT_CENTERS.ALL;
  map.flyTo({ center: cam.center, zoom: Math.max(cam.zoom, 9.5), duration: 700 });
}

async function loadFenNinezData() {
  if (fenNinezCache) return fenNinezCache;
  if (!fenNinezLoadPromise) {
    const candidateUrls = ["/data/fen_ninez_historico.json", "data/fen_ninez_historico.json"];
    fenNinezLoadPromise = (async () => {
      for (const url of candidateUrls) {
        try {
          const res = await fetch(url);
          if (res.ok) {
            const data = await res.json();
            fenNinezCache = data || {};
            return fenNinezCache;
          }
        } catch (_) {}
      }
      fenNinezCache = {};
      return fenNinezCache;
    })();
  }
  return fenNinezLoadPromise;
}

function getFenNinezSeries(depCode, prov, distUbigeo) {
  const data = fenNinezCache || {};
  const depKey = depCode && depCode !== "ALL" ? depCode.replace(/_/g, " ") : null;
  const provKey = prov ? String(prov).trim().toUpperCase() : null;
  const targetUb = distUbigeo && distUbigeo !== "__ALL__"
    ? String(distUbigeo).trim().padStart(6, "0")
    : null;

  const acc = new Map();
  let distCount = 0;

  for (const [dep, provs] of Object.entries(data)) {
    if (depKey && dep.toUpperCase() !== depKey.toUpperCase()) continue;
    for (const [pName, dists] of Object.entries(provs || {})) {
      if (provKey && pName.toUpperCase() !== provKey) continue;
      for (const [, obj] of Object.entries(dists || {})) {
        const ub = String(obj.ubigeo || "").trim().padStart(6, "0");
        if (targetUb && ub !== targetUb) continue;
        distCount += 1;

        for (const [ano, s] of Object.entries(obj.series || {})) {
          if (!acc.has(ano)) acc.set(ano, new Map());
          const bySem = acc.get(ano);
          const sems = s.semanas || [];
          for (let i = 0; i < sems.length; i++) {
            const sem = Number(sems[i]);
            if (!bySem.has(sem)) bySem.set(sem, { total: 0, F: 0, M: 0 });
            const cur = bySem.get(sem);
            cur.total += Number(s.total?.[i] || 0);
            cur.F += Number(s.F?.[i] || 0);
            cur.M += Number(s.M?.[i] || 0);
          }
        }
      }
    }
  }

  return { distCount, acc };
}

function renderFenNinezSvg(acc, sexoKey = "total") {
  const anos = Array.from(acc.keys()).sort();
  if (!anos.length) {
    return `<div style="font-size:0.78rem;color:#64748b;padding:12px;text-align:center;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">Sin registros infantiles (0–11a) para este ámbito.</div>`;
  }

  const W = 330, H = 170, padL = 38, padR = 12, padT = 16, padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const colores = { "2017": "#1f77b4", "2023": "#ff7f0e", "2024": "#2ca02c", "2025": "#dc2626" };

  let maxV = 1;
  for (const ano of anos) {
    for (const v of acc.get(ano).values()) {
      maxV = Math.max(maxV, v[sexoKey] || 0);
    }
  }
  maxV = maxV * 1.12;

  const xAt = (sem) => padL + ((sem - 1) / 52) * plotW;
  const yAt = (val) => padT + plotH - (val / maxV) * plotH;

  const yTicks = [0, 0.5, 1].map(t => {
    const v = Math.round(t * maxV);
    const y = yAt(v);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />
      <text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#64748b">${v}</text>
    `;
  }).join("");

  const xTicks = [1, 13, 26, 39, 52].map(sem => `
    <text x="${xAt(sem).toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="8.5" fill="#64748b">SE ${sem}</text>
  `).join("");

  const lines = anos.map(ano => {
    const pts = Array.from(acc.get(ano).entries())
      .sort((a, b) => a[0] - b[0])
      .map(([sem, v]) => `${xAt(sem).toFixed(1)},${yAt(v[sexoKey] || 0).toFixed(1)}`)
      .join(" ");
    const c = colores[ano] || "#475569";
    return `<polyline fill="none" stroke="${c}" stroke-width="2" points="${pts}" />`;
  }).join("");

  const hoverPts = anos.map(ano => {
    const c = colores[ano] || "#475569";
    return Array.from(acc.get(ano).entries())
      .sort((a, b) => a[0] - b[0])
      .map(([sem, v]) => {
        const val = Math.round(v[sexoKey] || 0);
        const tipTxt = `${ano} · SE ${sem}: ${val}`;
        return `<circle cx="${xAt(sem).toFixed(1)}" cy="${yAt(val).toFixed(1)}" r="5.5" fill="transparent" stroke="${c}" stroke-opacity="0" data-tip="${tipTxt}" style="cursor:crosshair;" />`;
      })
      .join("");
  }).join("");

  const legend = anos.map(ano => {
    const c = colores[ano] || "#475569";
    return `<span style="display:inline-flex;align-items:center;gap:4px;font-size:0.7rem;color:#334155;"><span style="width:10px;height:3px;background:${c};display:inline-block;"></span>${ano}</span>`;
  }).join("");

  return `
    <svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
      ${yTicks}
      ${lines}
      ${hoverPts}
      ${xTicks}
    </svg>
    <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:6px;">${legend}</div>
  `;
}

async function renderFenNinezPanel() {
  const wrap = document.getElementById("fen-ninez-wrap");
  const kpis = document.getElementById("fen-ninez-kpis");
  if (!wrap) return;

  await loadFenNinezData();
  const { acc } = getFenNinezSeries(
    selectedDepartamento,
    drillProvincia,
    selectedDistrictUbigeo
  );

  wrap.innerHTML = renderFenNinezSvg(acc, fenNinezSexo);
  bindSvgPointTooltips(wrap);

  if (kpis) {
    let totF = 0, totM = 0, pico2023 = 0;
    for (const [ano, bySem] of acc.entries()) {
      for (const v of bySem.values()) {
        totF += v.F;
        totM += v.M;
        if (ano === "2023") pico2023 = Math.max(pico2023, v[fenNinezSexo] || 0);
      }
    }
    const tot = Math.round(totF + totM);
    kpis.innerHTML = `
      <div class="proj-pill"><span>Total 0–11a</span><strong>${tot}</strong></div>
      <div class="proj-pill"><span>Pico 2023</span><strong>${pico2023 ? Math.round(pico2023) : "—"}</strong></div>
      <div class="proj-pill"><span>F / M</span><strong>${Math.round(totF)} / ${Math.round(totM)}</strong></div>
    `;
  }
}

async function loadProyNinezHibrida() {
  if (proyNinezHibridaCache) return proyNinezHibridaCache;
  if (!proyNinezHibridaLoadPromise) {
    const urls = [
      "/data/proyeccion_ninez_6s_hibrida.json",
      "data/proyeccion_ninez_6s_hibrida.json"
    ];
    proyNinezHibridaLoadPromise = (async () => {
      for (const url of urls) {
        try {
          const res = await fetch(url);
          if (res.ok) {
            proyNinezHibridaCache = (await res.json()) || {};
            return proyNinezHibridaCache;
          }
        } catch (_) {}
      }
      proyNinezHibridaCache = {};
      return proyNinezHibridaCache;
    })();
  }
  return proyNinezHibridaLoadPromise;
}

function getProyNinezSexoItems(depCode, prov, distUbigeo) {
  const raw = proyNinezHibridaCache || {};
  const depFilter = depCode && depCode !== "ALL" ? normDepa(depCode) : null;
  const provFilter = prov ? String(prov).trim().toUpperCase() : null;
  const ubFilter =
    distUbigeo && distUbigeo !== "__ALL__"
      ? String(distUbigeo).trim().padStart(6, "0")
      : null;

  const filtered = [];
  for (const [ub, item] of Object.entries(raw)) {
    const ubPad = String(ub).trim().padStart(6, "0");
    const itemDep = normDepa(item.departamento || "");
    const itemProv = String(item.provincia || "").trim().toUpperCase();
    const itemDist = cleanUtfLabel(item.distrito || ubPad);
    if (depFilter && itemDep !== depFilter) continue;
    if (provFilter && itemProv !== provFilter) continue;
    if (ubFilter && ubPad !== ubFilter) continue;

    const fVal = Math.round(Number(item.proy_F_6s || 0));
    const mVal = Math.round(Number(item.proy_M_6s || 0));
    filtered.push({
      ubigeo: ubPad,
      departamento: itemDep,
      provincia: itemProv,
      distrito: itemDist,
      F: fVal,
      M: mVal,
      total: fVal + mVal
    });
  }

  if (!filtered.length) return { titulo: "", items: [], totF: 0, totM: 0 };

  const totF = filtered.reduce((a, r) => a + r.F, 0);
  const totM = filtered.reduce((a, r) => a + r.M, 0);

  if (ubFilter) {
    const r = filtered[0];
    return {
      titulo: `Proyección 6s por sexo · ${r.distrito}`,
      items: [{ label: `${r.distrito} (${r.provincia})`, F: r.F, M: r.M, total: r.total }],
      totF,
      totM
    };
  }

  const top5 = filtered
    .slice()
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)
    .map(r => ({
      label: `${r.distrito} (${r.provincia})`,
      F: r.F,
      M: r.M,
      total: r.total
    }));

  const scopeName = provFilter
    ? provFilter
    : depFilter
      ? depFilter.replace(/_/g, " ")
      : "Perú (ámbito cargado)";

  return {
    titulo: `Top ${top5.length} distritos con mayor proyección 6s · ${scopeName}`,
    items: top5,
    totF,
    totM
  };
}

function renderProyNinezSexoSvg(items) {
  if (!items || !items.length) {
    return `<div style="font-size:0.78rem;color:#64748b;padding:10px;text-align:center;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">Sin proyección híbrida (0–11a) disponible para este ámbito.</div>`;
  }

  const rowH = 30;
  const padT = 10;
  const padB = 22;
  const padL = 132;
  const padR = 44;
  const W = 340;
  const H = padT + padB + items.length * rowH;
  const plotW = W - padL - padR;
  const maxVal = Math.max(1, ...items.map(i => i.total));

  const gridLines = [0, 0.5, 1].map(t => {
    const x = padL + t * plotW;
    const val = Math.round(t * maxVal);
    return `
      <line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${H - padB}" stroke="#e2e8f0" stroke-dasharray="3 2" stroke-width="1" />
      <text x="${x.toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="8.5" fill="#64748b">${val.toLocaleString("en-US")}</text>
    `;
  }).join("");

  const bars = items.map((it, idx) => {
    const y = padT + idx * rowH + 5;
    const barH = 18;
    const wF = (it.F / maxVal) * plotW;
    const wM = (it.M / maxVal) * plotW;
    const shortLbl = it.label.length > 22 ? it.label.slice(0, 21) + "…" : it.label;
    const pctF = it.total > 0 ? ((it.F / it.total) * 100).toFixed(1) : "0.0";
    const pctM = it.total > 0 ? ((it.M / it.total) * 100).toFixed(1) : "0.0";

    const tipF = `${it.label} · Femenino (F): ${it.F.toLocaleString("en-US")} (${pctF}%)`;
    const tipM = `${it.label} · Masculino (M): ${it.M.toLocaleString("en-US")} (${pctM}%)`;

    return `
      <text x="${padL - 6}" y="${(y + barH / 2 + 3).toFixed(1)}" text-anchor="end" font-size="8.2" fill="#0f172a" font-weight="500">${shortLbl}</text>
      <rect x="${padL}" y="${y}" width="${wF.toFixed(1)}" height="${barH}" fill="#e11d48" data-tip="${tipF}" style="cursor:crosshair;" />
      <rect x="${(padL + wF).toFixed(1)}" y="${y}" width="${wM.toFixed(1)}" height="${barH}" fill="#0284c7" data-tip="${tipM}" style="cursor:crosshair;" />
      <text x="${(padL + wF + wM + 5).toFixed(1)}" y="${(y + barH / 2 + 3).toFixed(1)}" text-anchor="start" font-size="8.8" fill="#0f172a" font-weight="700">${it.total.toLocaleString("en-US")}</text>
    `;
  }).join("");

  return `
    <svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
      ${gridLines}
      ${bars}
    </svg>
    <div style="display:flex;justify-content:flex-end;gap:12px;margin-top:6px;font-size:0.7rem;color:#334155;">
      <span style="display:inline-flex;align-items:center;gap:4px;"><span style="width:10px;height:10px;background:#e11d48;display:inline-block;border-radius:2px;"></span>Femenino (F)</span>
      <span style="display:inline-flex;align-items:center;gap:4px;"><span style="width:10px;height:10px;background:#0284c7;display:inline-block;border-radius:2px;"></span>Masculino (M)</span>
    </div>
  `;
}

async function renderProyNinezSexoPanel() {
  const wrap = document.getElementById("proy-ninez-sexo-wrap");
  const titleEl = document.getElementById("proy-ninez-sexo-title");
  const kpis = document.getElementById("proy-ninez-sexo-kpis");
  if (!wrap) return;

  await loadProyNinezHibrida();
  const { titulo, items, totF, totM } = getProyNinezSexoItems(
    selectedDepartamento,
    drillProvincia,
    selectedDistrictUbigeo
  );

  if (titleEl && titulo) titleEl.textContent = titulo;
  wrap.innerHTML = renderProyNinezSexoSvg(items);
  bindSvgPointTooltips(wrap);

  if (kpis) {
    const tot = totF + totM;
    const pctF = tot > 0 ? ((totF / tot) * 100).toFixed(1) : "0.0";
    const pctM = tot > 0 ? ((totM / tot) * 100).toFixed(1) : "0.0";
    kpis.innerHTML = `
      <div class="proj-pill"><span>Niñas (F)</span><strong>${totF.toLocaleString("en-US")} (${pctF}%)</strong></div>
      <div class="proj-pill"><span>Niños (M)</span><strong>${totM.toLocaleString("en-US")} (${pctM}%)</strong></div>
      <div class="proj-pill"><span>Total 0–11a</span><strong>${tot.toLocaleString("en-US")}</strong></div>
    `;
  }
}

function ensureRightProjectionPanel() {
  let panel = document.getElementById("right-projection-panel");
  if (panel) return panel;

  panel = document.createElement("aside");
  panel.id = "right-projection-panel";
  panel.innerHTML = `
    <div class="proj-header">
      <div>
        <h3 class="proj-title" id="proj-district-title">Proyección</h3>
        <div class="proj-sub" id="proj-district-sub">Acumulado según filtro</div>
      </div>
      <button type="button" class="proj-close" id="proj-close-btn" title="Cerrar">✕</button>
    </div>

    <div class="proj-filters">
      <div>
        <label class="proj-filter-label" for="proj-dep-select">Departamento</label>
        <select id="proj-dep-select" class="proj-select"></select>
      </div>
      <div class="proj-filters-row">
        <div>
          <label class="proj-filter-label" for="proj-prov-select">Provincia</label>
          <select id="proj-prov-select" class="proj-select"></select>
        </div>
        <div>
          <label class="proj-filter-label" for="proj-district-select">Distrito</label>
          <select id="proj-district-select" class="proj-select"></select>
        </div>
      </div>
    </div>

    <div id="proj-chart-wrap"></div>
    <div class="proj-legend-grid" id="proj-kpis"></div>

    <hr style="border:none;border-top:1px solid #e2e8f0;margin:12px 0;" />
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px;">
      <div>
        <h4 style="margin:0;font-size:0.86rem;color:#0f172a;">Comportamiento histórico dengue FEN anteriores</h4>
        <div style="font-size:0.7rem;color:#64748b;">Niñez (0–11 años) · CDC Datos Abiertos</div>
      </div>
      <select id="fen-ninez-sexo" class="proj-select" style="width:auto;padding:2px 6px;font-size:0.72rem;">
        <option value="total">Total</option>
        <option value="F">Femenino</option>
        <option value="M">Masculino</option>
      </select>
    </div>
    <div id="fen-ninez-wrap"></div>
    <div class="proj-legend-grid" id="fen-ninez-kpis" style="margin-top:6px;"></div>

    <hr style="border:none;border-top:1px solid #e2e8f0;margin:12px 0;" />
    <div style="margin-bottom:6px;">
      <h4 id="proy-ninez-sexo-title" style="margin:0;font-size:0.86rem;color:#0f172a;">Top 5 distritos con mayor proyección 6s por sexo</h4>
      <div style="font-size:0.7rem;color:#64748b;">Modelo híbrido SE 25–51 × Histórico FEN suavizado (referencial)</div>
    </div>
    <div id="proy-ninez-sexo-wrap"></div>
    <div class="proj-legend-grid" id="proy-ninez-sexo-kpis" style="margin-top:6px;"></div>
  `;
  document.body.appendChild(panel);

  document.getElementById("proj-close-btn").onclick = () => {
    panel.classList.add("collapsed");
    const tip = document.getElementById("proj-hover-tooltip");
    if (tip) tip.style.display = "none";
  };

  document.getElementById("proj-dep-select").onchange = async (e) => {
    const depCode = e.target.value || "ALL";
    selectedDepartamento = depCode;
    drillProvincia = null;
    selectedDistrictUbigeo = "__ALL__";

    const depSelect = document.getElementById("departamento");
    if (depSelect) depSelect.value = depCode;

    await Promise.all([
      loadMeta(),
      loadDistritos(),
      loadMapa(),
      loadDengueHeatmap(),
      loadSenamhiSta(),
      cargarScreeningEcmwf(depCode)
    ]);
    await renderDistrictProjectionPanel(true);

    const cam = DEPT_CENTERS[depCode] || DEPT_CENTERS.ALL;
    map.flyTo({ center: cam.center, zoom: cam.zoom, duration: 700 });
  };

  document.getElementById("proj-prov-select").onchange = async (e) => {
    const prov = e.target.value || "";
    drillProvincia = prov || null;
    selectedDistrictUbigeo = "__ALL__";
    await renderDistrictProjectionPanel(true);
    renderPanel();
  };

  document.getElementById("proj-district-select").onchange = async (e) => {
    const val = e.target.value || "__ALL__";
    selectedDistrictUbigeo = val;
    await renderDistrictProjectionPanel(true);
    if (val !== "__ALL__") {
      const rows = getEnrichedDistritos();
      const chosen = rows.find(r => r.ubigeo === val);
      if (chosen) {
        flyToDistrictFeature(chosen.ubigeo, chosen._depCode);
      }
    }
  };

  document.getElementById("fen-ninez-sexo").onchange = (e) => {
    fenNinezSexo = e.target.value || "total";
    renderFenNinezPanel();
  };

  return panel;
}

function populateCascadeSelectors(allRows) {
  const depSel = document.getElementById("proj-dep-select");
  const provSel = document.getElementById("proj-prov-select");
  const distSel = document.getElementById("proj-district-select");
  if (!depSel || !provSel || !distSel) return allRows;

  const deps = Array.from(
    new Set([
      ...ALL_DEPARTMENTS.map(normDepa),
      ...allRows.map(r => r._depCode).filter(Boolean)
    ])
  ).sort((a, b) => a.localeCompare(b, "es"));

  depSel.innerHTML =
    `<option value="ALL">Todos (${deps.length} deptos)</option>` +
    deps.map(d => `<option value="${d}">${d.replace(/_/g, " ")}</option>`).join("");

  const activeDep = selectedDepartamento !== "ALL" && deps.includes(selectedDepartamento)
    ? selectedDepartamento
    : "ALL";
  depSel.value = activeDep;

  const depRows = activeDep === "ALL"
    ? allRows
    : allRows.filter(r => r._depCode === activeDep);

  const provs = Array.from(new Set(depRows.map(r => r._prov).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, "es"));

  provSel.innerHTML =
    `<option value="">Todas las provincias</option>` +
    provs.map(p => `<option value="${p}">${p}</option>`).join("");

  const activeProv = drillProvincia && provs.includes(drillProvincia) ? drillProvincia : "";
  provSel.value = activeProv;

  const distRows = (activeProv
    ? depRows.filter(r => r._prov === activeProv)
    : depRows
  ).slice().sort((a, b) => a._dist.localeCompare(b._dist, "es"));

  if (!distRows.length) {
    distSel.innerHTML = `<option value="">Sin distritos en caché para este ámbito</option>`;
    return [];
  }

  const labelTodos = activeProv
    ? `Toda la provincia (${distRows.length})`
    : activeDep === "ALL"
      ? `Todo el ámbito (${distRows.length})`
      : `Todo ${activeDep.replace(/_/g, " ")} (${distRows.length})`;

  distSel.innerHTML =
    `<option value="__ALL__">${labelTodos}</option>` +
    distRows
      .map(r => `<option value="${r.ubigeo}">${r._dist} (${r._depCode.replace(/_/g, " ")})</option>`)
      .join("");

  if (selectedDistrictUbigeo === "__ALL__" || !selectedDistrictUbigeo) {
    selectedDistrictUbigeo = "__ALL__";
    distSel.value = "__ALL__";
  } else if (distRows.some(r => r.ubigeo === selectedDistrictUbigeo)) {
    distSel.value = selectedDistrictUbigeo;
  } else {
    selectedDistrictUbigeo = "__ALL__";
    distSel.value = "__ALL__";
  }

  return distRows;
}

async function loadDistrictObservedSeries(row) {
  const ub = row.ubigeo;
  if (!districtHistoryCache.has(ub)) {
    try {
      const res = await fetch(`/api/historico/distrito?ubigeo=${encodeURIComponent(ub)}`);
      const data = res.ok ? await res.json() : { serie: [] };
      districtHistoryCache.set(ub, Array.isArray(data.serie) ? data.serie : []);
    } catch (_) {
      districtHistoryCache.set(ub, []);
    }
  }

  const serie = districtHistoryCache.get(ub) || [];
  const validas = serie.filter(s => typeof s.casos === "number");
  const targetSe = activeSe || "SE 51-2026";
  if (validas.length) {
    return validas.map(s => ({
      label: String(s.se || "").replace("-2026", ""),
      se: s.se,
      value: Math.round(s.casos),
      active: s.se === targetSe,
      aproximado: Boolean(s.aproximado)
    }));
  }

  const cortes = (historyCortes || []).filter(c => {
    const m = String(c.se || "").match(/SE\s*(\d+)/i);
    return !m || (Number(m[1]) >= SE_RANGE_MIN && Number(m[1]) <= SE_RANGE_MAX);
  });
  return cortes.map((c, idx) => ({
    label: String(c.se || "").replace("-2026", ""),
    se: c.se,
    value: idx === cortes.length - 1 ? Math.round(Number(row._casos || 0)) : null,
    active: c.se === targetSe,
    aproximado: false
  }));
}

async function getDistrictSeRangeSum(row, seMin = SE_RANGE_MIN, seMax = SE_RANGE_MAX) {
  const ub = row.ubigeo;
  const cacheKey = `${ub}:${seMin}-${seMax}`;
  if (districtRangeSumCache.has(cacheKey)) {
    return districtRangeSumCache.get(cacheKey);
  }

  const serie = await loadDistrictObservedSeries(row);
  let sum = 0;
  let count = 0;
  let minFound = null;
  let maxFound = null;

  for (const pt of serie) {
    const seNum = parseSeNumber(pt.se || pt.label);
    if (seNum == null || seNum < seMin || seNum > seMax) continue;
    if (typeof pt.value === "number" && Number.isFinite(pt.value)) {
      sum += Math.round(pt.value);
      count += 1;
      minFound = minFound == null ? seNum : Math.min(minFound, seNum);
      maxFound = maxFound == null ? seNum : Math.max(maxFound, seNum);
    }
  }

  const result = {
    sum: Math.round(count > 0 ? sum : Number(row._casos || 0)),
    count,
    seMin: minFound,
    seMax: maxFound,
    usedFallback: count === 0
  };
  districtRangeSumCache.set(cacheKey, result);
  return result;
}

async function hydrateRangeSumsForRows(rows) {
  const seq = ++rangeSumRefreshSeq;
  if (!rows.length) return;

  // En vista nacional (ALL), prioriza los distritos con mayor peso para hidratar rápido sin saturar Render
  const orderedRows = rows.length > 400
    ? [...rows].sort((a, b) => Number(b._casos || 0) - Number(a._casos || 0)).slice(0, 300)
    : rows;

  const missing = orderedRows.filter(
    r => !districtRangeSumCache.has(`${r.ubigeo}:${SE_RANGE_MIN}-${SE_RANGE_MAX}`)
  );
  if (!missing.length) return;

  const batchSize = 25;
  for (let i = 0; i < missing.length; i += batchSize) {
    if (seq !== rangeSumRefreshSeq) return;
    await Promise.all(missing.slice(i, i + batchSize).map(r => getDistrictSeRangeSum(r)));

    if (seq === rangeSumRefreshSeq) {
      renderPanel();
    }
  }

  // Actualiza el acumulado departamental en caché cuando se hidrata un departamento completo
  if (selectedDepartamento !== "ALL" && !drillProvincia) {
    const depSum = rows.reduce((acc, r) => {
      const cached = districtRangeSumCache.get(`${r.ubigeo}:${SE_RANGE_MIN}-${SE_RANGE_MAX}`);
      return acc + Math.round(cached ? cached.sum : Number(r._casos || 0));
    }, 0);
    deptRangeSumCache.set(`${selectedDepartamento}:${SE_RANGE_MIN}-${SE_RANGE_MAX}`, Math.round(depSum));
  }
}

async function loadAggregatedObservedSeries(rows) {
  if (!rows.length) return [];
  if (rows.length === 1) return loadDistrictObservedSeries(rows[0]);

  if (rows.length > 300) {
    const totalCasos = Math.round(rows.reduce((acc, r) => acc + Number(r._casos || 0), 0));
    const seFull = activeSe || "SE 51-2026";
    const labelSe = seFull.replace("-2026", "");
    return [{ label: labelSe, se: seFull, value: totalCasos, active: true, aproximado: false }];
  }

  const seriesList = [];
  const batchSize = 25;
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const part = await Promise.all(batch.map(r => loadDistrictObservedSeries(r)));
    seriesList.push(...part);
  }

  const accByLabel = new Map();
  const order = [];

  for (const serie of seriesList) {
    for (const pt of serie) {
      if (!accByLabel.has(pt.label)) {
        accByLabel.set(pt.label, {
          label: pt.label,
          se: pt.se || `${pt.label}-2026`,
          value: 0,
          hasValue: false,
          active: false
        });
        order.push(pt.label);
      }
      const cur = accByLabel.get(pt.label);
      if (typeof pt.value === "number" && Number.isFinite(pt.value)) {
        cur.value += Math.round(pt.value);
        cur.hasValue = true;
      }
      if (pt.active) cur.active = true;
    }
  }

  return order.map(label => {
    const cur = accByLabel.get(label);
    return { label, se: cur.se, value: cur.hasValue ? Math.round(cur.value) : null, active: cur.active };
  });
}

function renderFanSvg(obs, bueno6, regular6, malo6, escenarioActivo) {
  const W = 330;
  const H = 190;
  const padL = 42;
  const padR = 16;
  const padT = 22;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const safeObs = Array.isArray(obs) && obs.length
    ? obs
    : [{ label: "SE 51", value: 0, active: true }];

  const validVals = safeObs
    .map(d => d.value)
    .filter(v => typeof v === "number" && Number.isFinite(v));

  const minV = 0;
  const maxV = Math.max(...validVals, bueno6, regular6, malo6, 1) * 1.15;

  const totalSlots = safeObs.length + 1;
  const xAt = (idx) => padL + (idx / Math.max(1, totalSlots - 1)) * plotW;
  const yAt = (val) => padT + plotH - ((val - minV) / Math.max(1, maxV - minV)) * plotH;

  const segments = [];
  let current = [];
  safeObs.forEach((d, i) => {
    const isValid = typeof d.value === "number" && Number.isFinite(d.value);
    if (isValid) {
      current.push({ x: xAt(i), y: yAt(d.value), value: d.value, idx: i, active: Boolean(d.active) });
    } else if (current.length) {
      segments.push(current);
      current = [];
    }
  });
  if (current.length) segments.push(current);

  const polylinesSvg = segments
    .filter(seg => seg.length >= 2)
    .map(seg => {
      const pts = seg.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      return `<polyline fill="none" stroke="#0f172a" stroke-width="2.2" points="${pts}" />`;
    })
    .join("");

  const pointsSvg = segments
    .flat()
    .map(p => {
      const label = safeObs[p.idx]?.se || safeObs[p.idx]?.label || `SE ${p.idx + 1}`;
      const tipTxt = `${label}: ${Math.round(p.value)} casos`;
      return `
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6" fill="#0f172a" />
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="7" fill="transparent" data-tip="${tipTxt}" style="cursor:crosshair;" />
      `;
    })
    .join("");

  const activePoint = segments.flat().find(p => p.active);
  const activeRingSvg = activePoint
    ? `
      <circle cx="${activePoint.x.toFixed(1)}" cy="${activePoint.y.toFixed(1)}" r="7.5" fill="none" stroke="#dc2626" stroke-width="2" />
      <circle cx="${activePoint.x.toFixed(1)}" cy="${activePoint.y.toFixed(1)}" r="3.5" fill="#dc2626" />
    `
    : "";

  const lastValid = segments.length ? segments[segments.length - 1].at(-1) : null;
  const projX = xAt(safeObs.length);
  const yBueno = yAt(bueno6);
  const yReg = yAt(regular6);
  const yMalo = yAt(malo6);

  const activeColor = escenarioActivo === "bueno_6s"
    ? "#16a34a"
    : escenarioActivo === "malo_6s"
      ? "#dc2626"
      : "#2563eb";
  const activeY = escenarioActivo === "bueno_6s"
    ? yBueno
    : escenarioActivo === "malo_6s"
      ? yMalo
      : yReg;

  const fanSvg = lastValid
    ? `
      <path d="M ${lastValid.x.toFixed(1)} ${lastValid.y.toFixed(1)} L ${projX.toFixed(1)} ${yMalo.toFixed(1)} L ${projX.toFixed(1)} ${yBueno.toFixed(1)} Z" fill="rgba(37, 99, 235, 0.16)" stroke="#3b82f6" stroke-dasharray="3 2" stroke-width="1" />
      <line x1="${lastValid.x.toFixed(1)}" y1="${lastValid.y.toFixed(1)}" x2="${projX.toFixed(1)}" y2="${activeY.toFixed(1)}" stroke="${activeColor}" stroke-width="2.5" />
      <text x="${lastValid.x.toFixed(1)}" y="${Math.max(13, lastValid.y - 8).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#0f172a">${Math.round(lastValid.value)}</text>
    `
    : "";

  const yTicks = [0, 0.5, 1].map(t => {
    const v = Math.round(minV + t * (maxV - minV));
    const y = yAt(v);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">${v}</text>
    `;
  }).join("");

  const xLabels = safeObs.map((d, i) => {
    const show = safeObs.length <= 7 || i === 0 || i === safeObs.length - 1 || d.active || i % 2 === 0;
    if (!show) return "";
    return `
      <text x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="8.5" fill="${d.active ? "#0f172a" : "#64748b"}" font-weight="${d.active ? "700" : "400"}">${d.label}</text>
    `;
  }).join("");

  return `
    <svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
      ${yTicks}
      ${fanSvg}
      ${polylinesSvg}
      ${pointsSvg}
      ${activeRingSvg}
      <circle cx="${projX.toFixed(1)}" cy="${yMalo.toFixed(1)}" r="5" fill="#dc2626" data-tip="Superior (Malo) +6s: ${Math.round(malo6)}" style="cursor:crosshair;" />
      <circle cx="${projX.toFixed(1)}" cy="${yReg.toFixed(1)}" r="5.5" fill="#2563eb" data-tip="Central (Regular) +6s: ${Math.round(regular6)}" style="cursor:crosshair;" />
      <circle cx="${projX.toFixed(1)}" cy="${yBueno.toFixed(1)}" r="5" fill="#16a34a" data-tip="Inferior (Bueno) +6s: ${Math.round(bueno6)}" style="cursor:crosshair;" />
      ${xLabels}
      <text x="${projX.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${activeColor}">+6s</text>
    </svg>
  `;
}

function ensureEcmwfScreeningPanel() {
  let panel = document.getElementById("ecmwf-screening-panel");
  if (panel) return panel;

  const host = document.getElementById("analytics-panel")?.parentElement || document.getElementById("sidebar") || document.body;
  panel = document.createElement("section");
  panel.id = "ecmwf-screening-panel";
  panel.className = "card";
  panel.style.boxSizing = "border-box";
  panel.style.overflow = "visible";
  panel.style.flexShrink = "0";
  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:6px;margin-bottom:6px;">
      <h3 style="margin:0;font-size:0.95rem;line-height:1.25;">Alerta climática por lluvias (próximos 7 días)</h3>
      <span id="ecmwf-badge-cov" hidden style="font-size:0.68rem;background:#fef3c7;color:#92400e;padding:2px 6px;border-radius:6px;font-weight:600;white-space:nowrap;">⚠ Ubicación incompleta</span>
    </div>
    <p id="ecmwf-warning" class="metric" style="margin:0 0 8px 0;font-size:0.72rem;line-height:1.35;"></p>
    <div id="ecmwf-metrics" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;font-size:0.7rem;line-height:1.25;margin-bottom:8px;"></div>
    <div class="ecmwf-table-wrap" style="width:100%;overflow-x:auto;">
      <table id="ecmwf-table" style="width:100%;border-collapse:collapse;font-size:0.72rem;table-layout:fixed;">
        <thead>
          <tr style="border-bottom:1px solid #cbd5e1;">
            <th style="padding:4px 4px;width:54%;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Depto</th>
            <th style="padding:4px 4px;width:22%;text-align:right;white-space:nowrap;">7d (mm)</th>
            <th style="padding:4px 4px;width:24%;text-align:right;white-space:nowrap;">Ajust.</th>
          </tr>
        </thead>
        <tbody></tbody>
      </table>
    </div>
  `;

  const timelineBox = document.getElementById("timeline-box");
  if (timelineBox) {
    host.insertBefore(panel, timelineBox);
  } else {
    host.appendChild(panel);
  }
  return panel;
}

async function cargarScreeningEcmwf(departamentoActual = "ALL") {
  const panel = ensureEcmwfScreeningPanel();
  const warningEl = document.getElementById("ecmwf-warning");
  const metricsEl = document.getElementById("ecmwf-metrics");
  const thead = document.querySelector("#ecmwf-table thead");
  const tbody = document.querySelector("#ecmwf-table tbody");
  const badgeCov = document.getElementById("ecmwf-badge-cov");
  if (!panel || !tbody) return;

  if (thead) {
    thead.innerHTML = `
      <tr style="border-bottom:1px solid #cbd5e1;">
        <th style="padding:4px 4px;width:54%;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Depto</th>
        <th style="padding:4px 4px;width:22%;text-align:right;white-space:nowrap;">7d (mm)</th>
        <th style="padding:4px 4px;width:24%;text-align:right;white-space:nowrap;">Ajust.</th>
      </tr>
    `;
  }

  const esNacional = !departamentoActual || departamentoActual === "ALL";
  const depQuery = esNacional ? "" : departamentoActual.replace(/_/g, " ");
  const url = esNacional
    ? "/api/proyeccion/ecmwf-dengue"
    : `/api/proyeccion/ecmwf-dengue?departamento=${encodeURIComponent(depQuery)}`;

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    const rows = Array.isArray(payload.data) ? payload.data : [];

    if (warningEl) {
      warningEl.textContent =
        "Estimación referencial basada en el pronóstico de lluvias para los próximos 7 días, comparada con los casos recientes de dengue. No reemplaza la lluvia real registrada ni confirma un aumento seguro de casos.";
    }

    const ordenadas = [...rows].sort(
      (a, b) => (b.proyeccion_ajustada_ecmwf ?? 0) - (a.proyeccion_ajustada_ecmwf ?? 0)
    );

    const hayBajaCov = ordenadas.some((r) => Boolean(r.baja_cobertura_geo));
    if (badgeCov) badgeCov.hidden = !hayBajaCov;

    if (metricsEl && ordenadas.length) {
      const mayorFactor = [...ordenadas].sort(
        (a, b) => Number(b.clima_factor || 1) - Number(a.clima_factor || 1)
      )[0];
      const pctExtra = Math.round((Number(mayorFactor.clima_factor || 1) - 1) * 100);
      const textoAjuste = pctExtra > 0
        ? `${mayorFactor.departamento} (+${pctExtra}%)`
        : "Sin ajuste";
      const maxLluvia = Math.max(...ordenadas.map((r) => Number(r.tp_7d_media_mm) || 0));

      metricsEl.innerHTML = `
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:5px 6px;">
          <div style="color:#64748b;">Mayor impacto</div>
          <strong>${textoAjuste}</strong>
        </div>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:5px 6px;">
          <div style="color:#64748b;">Lluvia máx. 7d</div>
          <strong>${maxLluvia.toFixed(1)} mm</strong>
        </div>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:5px 6px;">
          <div style="color:#64748b;">Regiones</div>
          <strong>${ordenadas.length}</strong>
        </div>
      `;
    }

    tbody.innerHTML = ordenadas
      .slice(0, esNacional ? 10 : ordenadas.length)
      .map((r) => {
        const cov = r.cobertura_geo == null ? "—" : `${(Number(r.cobertura_geo) * 100).toFixed(0)}%`;
        const flag = r.baja_cobertura_geo ? " ⚠" : "";
        const base = Math.round(Number(r.proyeccion_base_1s ?? 0));
        const ajustada = Math.round(Number(r.proyeccion_ajustada_ecmwf ?? 0));
        const pct = Math.round((Number(r.clima_factor ?? 1) - 1) * 100);
        const aumentoTxt = pct > 0 ? `+${pct}%` : "0%";
        const titleTxt = `${r.departamento} · Base: ${base} · Cambio: ${aumentoTxt} · Ubicación: ${cov}`;
        return `
          <tr style="border-bottom:1px solid #f1f5f9;">
            <td title="${titleTxt}" style="padding:4px 4px;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${r.departamento}${flag}</td>
            <td style="padding:4px 4px;text-align:right;white-space:nowrap;">${Number(r.tp_7d_media_mm ?? 0).toFixed(1)}</td>
            <td style="padding:4px 4px;text-align:right;white-space:nowrap;"><strong>${ajustada}</strong></td>
          </tr>
        `;
      })
      .join("");
  } catch (err) {
    if (warningEl) warningEl.textContent = `No se pudo cargar la alerta climática (${err.message}).`;
  }
}

async function renderDistrictProjectionPanel(openPanel = false) {
  const panel = ensureRightProjectionPanel();
  const allRows = getEnrichedDistritos();
  if (!allRows.length) return;

  const distRows = populateCascadeSelectors(allRows);
  if (!distRows.length) return;

  const isAccumulated = selectedDistrictUbigeo === "__ALL__" || !selectedDistrictUbigeo;
  const scopedRows = isAccumulated
    ? distRows
    : [distRows.find(r => r.ubigeo === selectedDistrictUbigeo) || distRows[0]];

  const escenarioActivo = document.getElementById("escenario")?.value || "regular_6s";

  const dssBaseSum = scopedRows.reduce((acc, r) => acc + Number(r._casos || 0), 0);
  const rawBueno6 = scopedRows.reduce((acc, r) => {
    const esc = r.escenarios || {};
    return acc + Number(esc.bueno_6s ?? Math.round(r._casos * 4.5));
  }, 0);
  const rawRegular6 = scopedRows.reduce((acc, r) => {
    const esc = r.escenarios || {};
    return acc + Number(esc.regular_6s ?? r._casos * 6);
  }, 0);
  const rawMalo6 = scopedRows.reduce((acc, r) => {
    const esc = r.escenarios || {};
    return acc + Number(esc.malo_6s ?? Math.round(r._casos * 7.8));
  }, 0);

  const obs = await loadAggregatedObservedSeries(scopedRows);
  const validObs = obs.filter(p => typeof p.value === "number" && Number.isFinite(p.value));
  const activeObsPt = validObs.slice().reverse().find(p => p.active) || validObs.at(-1);

  const canUseHistBase = !(isAccumulated && scopedRows.length > 300) && activeObsPt != null;
  const baseSum = Math.round(canUseHistBase ? Number(activeObsPt.value) : dssBaseSum);
  const seBaseLabel = canUseHistBase
    ? String(activeObsPt.se || activeSe || "SE 51-2026")
    : "sin período";

  const ratio = dssBaseSum > 0 && canUseHistBase ? baseSum / dssBaseSum : 1;
  const useRatio = ratio > 1.15 || ratio < 0.85;
  const bueno6 = Math.round(useRatio ? rawBueno6 * ratio : rawBueno6);
  const regular6 = Math.round(useRatio ? rawRegular6 * ratio : rawRegular6);
  const malo6 = Math.round(useRatio ? rawMalo6 * ratio : rawMalo6);

  if (isAccumulated) {
    const tituloScope = drillProvincia
      ? `${drillProvincia} (acumulado)`
      : selectedDepartamento !== "ALL"
        ? `${selectedDepartamento.replace(/_/g, " ")} (acumulado)`
        : "Perú (acumulado)";
    const subScope = drillProvincia
      ? `${selectedDepartamento.replace(/_/g, " ")} · ${scopedRows.length} distritos · Base ${seBaseLabel}: ${baseSum} casos`
      : `${scopedRows.length} distritos · Base ${seBaseLabel}: ${baseSum} casos`;
    document.getElementById("proj-district-title").textContent = tituloScope;
    document.getElementById("proj-district-sub").textContent = subScope;
  } else {
    const row = scopedRows[0];
    document.getElementById("proj-district-title").textContent = `${row._dist} (${row.ubigeo})`;
    document.getElementById("proj-district-sub").textContent =
      `${row._prov} — ${row._depCode.replace(/_/g, " ")} · Base ${seBaseLabel}: ${baseSum} casos`;
  }

  const projChartWrap = document.getElementById("proj-chart-wrap");
  projChartWrap.innerHTML = renderFanSvg(obs, bueno6, regular6, malo6, escenarioActivo);
  bindSvgPointTooltips(projChartWrap);

  document.getElementById("proj-kpis").innerHTML = `
    <div class="proj-pill"><span>Superior (Malo)</span><strong>${malo6}</strong></div>
    <div class="proj-pill"><span>Central (Regular)</span><strong>${regular6}</strong></div>
    <div class="proj-pill"><span>Inferior (Bueno)</span><strong>${bueno6}</strong></div>
  `;

  await renderFenNinezPanel();
  await renderProyNinezSexoPanel();

  if (openPanel) {
    panel.classList.remove("collapsed");
  }
}

async function initTimelineControl() {
  const host = document.getElementById("analytics-panel")?.parentElement || document.getElementById("sidebar");
  if (!host) return;

  let box = document.getElementById("timeline-box");
  if (!box) {
    box = document.createElement("div");
    box.id = "timeline-box";
    box.className = "card";
    box.innerHTML = `
      <h3>Evolución SE (Dengue + SENAMHI)</h3>
      <div class="timeline-header" style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.82rem;margin-bottom:6px;">
        <span id="timeline-se-label">Cargando...</span>
        <div class="timeline-actions" style="display:flex;gap:6px;">
          <button type="button" id="timeline-play-btn" class="crumb-btn">Play</button>
          <button type="button" id="timeline-reset-btn" class="crumb-btn">Vigente</button>
        </div>
      </div>
      <input type="range" id="timeline-slider" min="0" max="0" value="0" style="width:100%;accent-color:#dc2626;cursor:pointer;" />
      <div id="timeline-meta" class="metric"></div>
    `;
    const snapHost = document.getElementById("snapshots-panel") || document.getElementById("snapshots-list")?.parentElement;
    if (snapHost) {
      host.insertBefore(box, snapHost);
    } else {
      host.appendChild(box);
    }
  }

  try {
    const res = await fetch("/api/historico/se");
    const data = res.ok ? await res.json() : { cortes: [] };
    historyCortes = Array.isArray(data.cortes) ? data.cortes : [];
  } catch (_) {
    historyCortes = [];
  }

  const slider = document.getElementById("timeline-slider");
  const playBtn = document.getElementById("timeline-play-btn");
  const resetBtn = document.getElementById("timeline-reset-btn");
  const metaEl = document.getElementById("timeline-meta");
  if (!slider || !playBtn || !resetBtn) return;

  if (!historyCortes.length) {
    slider.disabled = true;
    playBtn.disabled = true;
    setActiveSeLabel("Sin historial SE");
    if (metaEl) metaEl.textContent = "";
    return;
  }

  slider.disabled = false;
  playBtn.disabled = false;
  slider.min = "0";
  slider.max = String(historyCortes.length - 1);
  slider.value = String(historyCortes.length - 1);

  const applyIndex = async (idx) => {
    const corte = historyCortes[idx];
    if (!corte) return;
    activeSe = corte.se;
    const rango = corte.end_date ? ` (${corte.end_date})` : "";
    setActiveSeLabel(`${corte.se}${rango}`);
    if (metaEl) {
      const pts = typeof corte.geo_pts_count === "number" ? `${corte.geo_pts_count} pts` : "";
      metaEl.textContent = [
        corte.start_date && corte.end_date ? `${corte.start_date} a ${corte.end_date}` : "",
        pts
      ].filter(Boolean).join(" · ");
    }
    await Promise.all([loadDengueHeatmap(), loadSenamhiSta()]);
    await renderDistrictProjectionPanel(false);
  };

  slider.oninput = async (e) => {
    stopTimelinePlay();
    await applyIndex(Number(e.target.value));
  };

  playBtn.onclick = () => {
    if (timelineTimer) {
      stopTimelinePlay();
      return;
    }
    playBtn.textContent = "Pausa";
    timelineTimer = setInterval(async () => {
      let next = Number(slider.value) + 1;
      if (next >= historyCortes.length) next = 0;
      slider.value = String(next);
      await applyIndex(next);
    }, 900);
  };

  resetBtn.onclick = async () => {
    stopTimelinePlay();
    activeSe = null;
    setActiveSeLabel("Corte vigente");
    if (metaEl) metaEl.textContent = "";
    await Promise.all([loadDengueHeatmap(), loadSenamhiSta()]);
    await renderDistrictProjectionPanel(false);
  };

  await applyIndex(historyCortes.length - 1);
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
      opt.textContent = d;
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
    selectedDistrictUbigeo = "__ALL__";
    await Promise.all([
      loadMeta(),
      loadDistritos(),
      loadMapa(),
      loadDengueHeatmap(),
      loadSenamhiSta(),
      cargarScreeningEcmwf(selectedDepartamento)
    ]);
    await renderDistrictProjectionPanel(false);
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
    span.textContent = "Mapa de calor dengue CDC";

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
    span.textContent = "Límites distritales";

    label.appendChild(distCheckbox);
    label.appendChild(span);
    checkbox.parentElement.insertAdjacentElement("afterend", label);
  }
  distCheckbox.checked = distritosVisible;
  distCheckbox.onchange = (e) => setDistritosVisibility(Boolean(e.target.checked));

  let senamhiCheckbox = document.getElementById("toggle-senamhi-sta");
  if (!senamhiCheckbox) {
    const label = document.createElement("label");
    label.style.display = "flex";
    label.style.alignItems = "center";
    label.style.gap = "6px";
    label.style.marginTop = "6px";
    label.style.fontSize = "0.9rem";
    label.style.cursor = "pointer";

    senamhiCheckbox = document.createElement("input");
    senamhiCheckbox.type = "checkbox";
    senamhiCheckbox.id = "toggle-senamhi-sta";
    senamhiCheckbox.checked = senamhiVisible;

    const span = document.createElement("span");
    span.textContent = "Estaciones SENAMHI";

    label.appendChild(senamhiCheckbox);
    label.appendChild(span);
    distCheckbox.parentElement.insertAdjacentElement("afterend", label);
  }
  senamhiCheckbox.checked = senamhiVisible;
  senamhiCheckbox.onchange = (e) => setSenamhiVisibility(Boolean(e.target.checked));

  let avisoBtn = document.getElementById("toggle-senamhi-aviso24h");
  if (!avisoBtn) {
    avisoBtn = document.createElement("button");
    avisoBtn.type = "button";
    avisoBtn.id = "toggle-senamhi-aviso24h";
    avisoBtn.className = "crumb-btn";
    avisoBtn.style.marginTop = "8px";
    avisoBtn.style.width = "100%";

    const anchor = senamhiCheckbox.parentElement || distCheckbox.parentElement || depSelect.parentElement;
    anchor.insertAdjacentElement("afterend", avisoBtn);
  }
  setSenamhiAviso24hVisibility(senamhiAviso24hVisible);
  avisoBtn.onclick = () => setSenamhiAviso24hVisibility(!senamhiAviso24hVisible);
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
      el.textContent = "Corte CDC: sin dato disponible";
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
    const extRaw = meta.ultima_extraccion_utc || meta.ultima_extraccion_local || "";
    const extTxt = extRaw
      ? `<br/><small style="opacity:0.8;">Extracción: ${extRaw.replace("T", " ").slice(0, 19)} UTC</small>`
      : "";

    const alertas = [];
    if (meta.cortes_disparos) alertas.push("cortes mixtos");
    if (meta.se_disparos) alertas.push("SE distintas");
    const alertaHtml = alertas.length
      ? ` · <span style="color:#b45309;font-weight:600;">⚠ ${alertas.join(" · ")}</span>`
      : "";

    el.innerHTML = `Corte CDC: ${seTxt}${corteTxt}${rango}${deptosTxt}${alertaHtml}${extTxt}`;
  } catch (err) {
    console.warn("Error cargando /api/meta:", err);
    el.textContent = "Corte CDC: no disponible";
  }
}

async function loadSnapshots() {
  const host = document.getElementById("snapshots-list");
  if (!host) return;

  try {
    const res = await fetch("/api/snapshots");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const items = data.historicos || [];

    if (!items.length) {
      host.innerHTML = `<p class="metric">Aún no hay archivos SE guardados.</p>`;
      return;
    }

    host.innerHTML = items.map((it, idx) => {
      const badge = idx === 0 ? " · <strong>Vigente</strong>" : " · Histórico";
      const corte = it.fecha_corte ? ` (${it.fecha_corte})` : "";
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;font-size:0.8rem;">
          <span><strong>${it.se}</strong>${corte}${badge}</span>
          <a href="/api/snapshots/${encodeURIComponent(it.file)}" download style="padding:3px 8px;border:1px solid #0f172a;border-radius:6px;text-decoration:none;color:#0f172a;white-space:nowrap;">Excel</a>
        </div>
      `;
    }).join("");
  } catch (_) {
    host.innerHTML = `<p class="metric">Snapshots no disponibles.</p>`;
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

function aggregateBy(rows, keyFn, valueFn = (r) => r._casos) {
  const mapAcc = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!k) continue;
    const prev = mapAcc.get(k) || { key: k, casos: 0, colegios: 0, distritos: 0, geoOk: 0 };
    prev.casos += Math.round(Number(valueFn(r) || 0));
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

  // Hidrata en segundo plano el acumulado SE 26–51 para el ámbito activo (todo el Perú si no hay filtro)
  hydrateRangeSumsForRows(scoped);

  const getAcum26_51 = (r) => {
    const cached = districtRangeSumCache.get(`${r.ubigeo}:${SE_RANGE_MIN}-${SE_RANGE_MAX}`);
    return Math.round(cached ? cached.sum : Number(r._casos || 0));
  };

  const totalCasos = Math.round(scoped.reduce((acc, r) => acc + getAcum26_51(r), 0));
  const totalColegios = scoped.reduce((acc, r) => acc + r._colegios, 0);
  const totalProy = Math.round(scoped.reduce((acc, r) => acc + Number(r.escenarios?.[escenario] || 0), 0));
  const geoOkCount = scoped.filter(r => r._pctGeo >= 0.5).length;
  const geoOkPct = scoped.length ? Math.round((geoOkCount / scoped.length) * 100) : 0;

  let nivel = "departamento";
  let tituloGraf = `Acum. SE ${SE_RANGE_MIN}–${SE_RANGE_MAX} por departamento (clic para provincias)`;
  let items = aggregateBy(scoped, r => r._depCode, getAcum26_51);

  if (activeDep && !drillProvincia) {
    nivel = "provincia";
    tituloGraf = `Provincias de ${activeDep.replace(/_/g, " ")} · Acum. SE ${SE_RANGE_MIN}–${SE_RANGE_MAX} (clic para distritos)`;
    items = aggregateBy(scoped, r => r._prov, getAcum26_51);
  } else if (drillProvincia) {
    nivel = "distrito";
    tituloGraf = `Distritos de ${drillProvincia} · Acum. SE ${SE_RANGE_MIN}–${SE_RANGE_MAX} — Proy. ${labelEscenario(escenario)}`;
    items = scoped
      .slice()
      .sort((a, b) => getAcum26_51(b) - getAcum26_51(a))
      .map(r => ({
        key: r._dist,
        ubigeo: r.ubigeo,
        casos: getAcum26_51(r),
        proy: Math.round(Number(r.escenarios?.[escenario] || 0)),
        pctGeo: r._pctGeo
      }));
  }

  const maxVal = Math.max(1, ...items.map(i => i.casos));
  const barsHtml = items.slice(0, 12).map(it => {
    const casosInt = Math.round(it.casos);
    const pct = Math.max(2, Math.round((casosInt / maxVal) * 100));
    const leafClass = nivel === "distrito" ? "leaf" : "";
    const extra = nivel === "distrito"
      ? ` title="Proy: ${it.proy} · Geo: ${Math.round(it.pctGeo * 100)}%"`
      : ` data-key="${encodeURIComponent(it.key)}"`;
    return `
      <div class="bar-row ${leafClass}"${extra}>
        <div class="bar-label" title="${it.key}">${it.key.replace(/_/g, " ")}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <div class="bar-val">${casosInt}</div>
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
      <div class="kpi-box"><div class="lbl">Acum. ${SE_RANGE_MIN}–${SE_RANGE_MAX}</div><div class="val">${totalCasos}</div></div>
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
    selectedDistrictUbigeo = "__ALL__";
    const depSelect = document.getElementById("departamento");
    if (depSelect) depSelect.value = "ALL";
    await Promise.all([
      loadMeta(),
      loadDistritos(),
      loadMapa(),
      loadDengueHeatmap(),
      loadSenamhiSta(),
      cargarScreeningEcmwf("ALL")
    ]);
    await renderDistrictProjectionPanel(false);
    map.flyTo({ ...DEPT_CENTERS.ALL, duration: 700 });
  });

  document.getElementById("crumb-dep")?.addEventListener("click", async () => {
    drillProvincia = null;
    drillDistritoUbigeo = null;
    selectedDistrictUbigeo = "__ALL__";
    renderPanel();
    await renderDistrictProjectionPanel(false);
  });

  if (nivel !== "distrito") {
    panel.querySelectorAll(".bar-row[data-key]").forEach(el => {
      el.addEventListener("click", async () => {
        const key = decodeURIComponent(el.dataset.key);
        if (nivel === "departamento") {
          selectedDepartamento = key;
          drillProvincia = null;
          selectedDistrictUbigeo = "__ALL__";
          const depSelect = document.getElementById("departamento");
          if (depSelect) depSelect.value = key;
          await Promise.all([
            loadMeta(),
            loadDistritos(),
            loadMapa(),
            loadDengueHeatmap(),
            loadSenamhiSta(),
            cargarScreeningEcmwf(key)
          ]);
          await renderDistrictProjectionPanel(false);
          const cam = DEPT_CENTERS[key] || DEPT_CENTERS.ALL;
          map.flyTo({ center: cam.center, zoom: cam.zoom, duration: 700 });
        } else if (nivel === "provincia") {
          drillProvincia = key;
          selectedDistrictUbigeo = "__ALL__";
          renderPanel();
          await renderDistrictProjectionPanel(false);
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

  map.on("click", "distritos-fill", async (e) => {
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

    const ub = String(p.ubigeo || p.UBIGEO || "").trim().padStart(6, "0");
    if (ub) {
      drillProvincia = p.provincia || p.nombprov || null;
      selectedDistrictUbigeo = ub;
      await renderDistrictProjectionPanel(true);
    }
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

  try {
    if (map.getSource("distritos")) {
      map.getSource("distritos").setData(mapaGeoJSON);
      setDistritosVisibility(distritosVisible);
      loadSenamhiAviso24hWms();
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
    loadSenamhiAviso24hWms();
  } catch (err) {
    console.error("Error agregando capa distritos:", err);
  }
  renderPanel();
}

async function loadDengueHeatmap() {
  const seq = ++heatmapFetchSeq;
  try {
    const qs = encodeURIComponent(selectedDepartamento || "ALL");
    const seParam = activeSe ? `&se=${encodeURIComponent(activeSe)}` : "";
    const res = await fetch(`/api/dengue-puntos?departamento=${qs}${seParam}`);
    if (!res.ok) {
      if (seq !== heatmapFetchSeq) return;
      denguePuntosGeoJSON = { type: "FeatureCollection", features: [] };
      if (map.getSource("dengue-geo-pts")) map.getSource("dengue-geo-pts").setData(denguePuntosGeoJSON);
      return;
    }
    const nextGeoJSON = await res.json();
    if (seq !== heatmapFetchSeq) return;
    denguePuntosGeoJSON = nextGeoJSON;
  } catch (err) {
    console.error("Error cargando /api/dengue-puntos:", err);
    return;
  }

  if (!denguePuntosGeoJSON || !Array.isArray(denguePuntosGeoJSON.features)) return;

  try {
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
  } catch (err) {
    console.error("Error agregando capa heatmap:", err);
  }
}

async function loadSenamhiSta() {
  const seq = ++senamhiFetchSeq;
  try {
    const qs = encodeURIComponent(selectedDepartamento || "ALL");
    const seParam = activeSe ? `&se=${encodeURIComponent(activeSe)}` : "";
    const res = await fetch(`/api/senamhi/sta?departamento=${qs}${seParam}`);
    if (!res.ok) {
      if (seq !== senamhiFetchSeq) return;
      senamhiStaGeoJSON = { type: "FeatureCollection", features: [] };
      if (map.getSource("senamhi-sta")) map.getSource("senamhi-sta").setData(senamhiStaGeoJSON);
      return;
    }
    const nextGeoJSON = await res.json();
    if (seq !== senamhiFetchSeq) return;
    senamhiStaGeoJSON = nextGeoJSON;
  } catch (err) {
    console.warn("Error cargando /api/senamhi/sta:", err);
    return;
  }

  if (!senamhiStaGeoJSON || !Array.isArray(senamhiStaGeoJSON.features)) return;

  try {
    if (map.getSource("senamhi-sta")) {
      map.getSource("senamhi-sta").setData(senamhiStaGeoJSON);
      setSenamhiVisibility(senamhiVisible);
      return;
    }

    map.addSource("senamhi-sta", { type: "geojson", data: senamhiStaGeoJSON });
    map.addLayer({
      id: "senamhi-sta-layer",
      type: "circle",
      source: "senamhi-sta",
      layout: { visibility: senamhiVisible ? "visible" : "none" },
      paint: {
        "circle-radius": 6,
        "circle-color": "#0284c7",
        "circle-opacity": 0.9,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.5
      }
    });

    map.on("mouseenter", "senamhi-sta-layer", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "senamhi-sta-layer", () => {
      map.getCanvas().style.cursor = "";
    });
    map.on("click", "senamhi-sta-layer", (e) => {
      const p = e.features?.[0]?.properties || {};
      new maplibregl.Popup()
        .setLngLat(e.lngLat)
        .setHTML(
          `<strong>${p.estacion || "Estación SENAMHI"}</strong>` +
          `<br/>${p.variable || "Lectura"}: <strong>${p.valor ?? "-"}</strong> ${p.unidad || ""}` +
          (p.fecha ? `<br/><small>${p.fecha}</small>` : "")
        )
        .addTo(map);
    });
  } catch (err) {
    console.error("Error agregando capa SENAMHI STA:", err);
  }
}

async function hydrateDashboard() {
  await ensureControls();
  await Promise.all([
    loadMeta(),
    loadDistritos(),
    loadMapa(),
    loadSnapshots(),
    cargarScreeningEcmwf(selectedDepartamento)
  ]);
  await initTimelineControl();
  await hydrateRangeSumsForRows(getEnrichedDistritos());
  await renderDistrictProjectionPanel(true);
  map.resize();
}

map.on("error", (e) => {
  const msg = String(e?.error?.message || e?.message || e || "");
  console.warn("MapLibre error:", msg);

  if (msg.toLowerCase().includes("webgl")) {
    showMapNotice("WebGL no disponible; revisa aceleración por hardware.");
  } else if (
    msg.includes("idesep.senamhi.gob.pe") ||
    msg.includes("view_aviso24h") ||
    msg.includes("/api/senamhi/aviso24h/wms")
  ) {
    setSenamhiAviso24hVisibility(false);
    showMapNotice("WMS SENAMHI 24h no disponible; se mantuvo el resto del mapa.");
  } else if (styleFallbackStage === 0 && msg.includes("tile.openstreetmap.org")) {
    styleFallbackStage = 1;
    map.setStyle(EMPTY_STYLE);
  }
});

document.getElementById("escenario").addEventListener("change", () => {
  renderPanel();
  renderDistrictProjectionPanel(false);
});

map.on("load", async () => {
  clearMapNotice();
  if (!initialDataLoaded) {
    initialDataLoaded = true;
    await hydrateDashboard();
  } else {
    await loadMapa();
    await Promise.all([loadDengueHeatmap(), loadSenamhiSta()]);
    loadSenamhiAviso24hWms();
    map.resize();
  }
});
