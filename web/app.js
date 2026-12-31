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
        const tipTxt = `${ano} · SE ${sem}:${val}`;
        return `<circle cx="${xAt(sem).toFixed(1)}" cy="${yAt(val).toFixed(1)}" r="5.5" fill="transparent" stroke="${c}" stroke-opacity="0" data-tip="${tipTxt}" style="cursor:crosshair;" />`;
      })
      .join("");
  }).join("");

  const legend = anos.map(ano => {
    const c = colores[ano] || "#475569";
    return `<span style="display:inline-flex;align-items:center;gap:4px;font-size:0.7rem;color:#334155;"><span style="width:10px;height:3px;background:${c};display:inline-block;"></span>${ano}</span>`;
  }).join("");

  return `
    <svg viewBox="0 0 ${W}${H}" width="100%" style="display:block;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
      ${yTicks}${lines}
      ${hoverPts}${xTicks}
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
      <div class="proj-pill"><span>F / M</span><strong>${Math.round(totF)} /${Math.round(totM)}</strong></div>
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
    <svg viewBox="0 0 ${W}${H}" width="100%" style="display:block;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
      ${gridLines}${bars}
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
      const tipTxt = `${label}:${Math.round(p.value)} casos`;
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
      <path d="M ${lastValid.x.toFixed(1)}${lastValid.y.toFixed(1)} L ${projX.toFixed(1)}${yMalo.toFixed(1)} L ${projX.toFixed(1)}${yBueno.toFixed(1)} Z" fill="rgba(37, 99, 235, 0.16)" stroke="#3b82f6" stroke-dasharray="3 2" stroke-width="1" />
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
    <svg viewBox="0 0 ${W}${H}" width="100%" style="display:block;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
      ${yTicks}
      ${fanSvg}${polylinesSvg}
      ${pointsSvg}${activeRingSvg}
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
          <div style="color:#64748b;">Regiones
