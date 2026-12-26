const map = new maplibregl.Map({
  container: "map",
  style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  center: [-80.6328, -5.1945], // Piura
  zoom: 8
});

let distritosData = [];
let mapaGeoJSON = null;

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

async function loadDistritos() {
  try {
    const res = await fetch("/api/distritos");
    distritosData = await res.json();
  } catch (err) {
    console.error("Error cargando /api/distritos:", err);
    distritosData = [];
  }
  renderPanel();
}

function renderPanel() {
  const escenario = document.getElementById("escenario").value;
  const kpis = document.getElementById("kpis");

  if (!Array.isArray(distritosData) || !distritosData.length) {
    kpis.innerHTML = "<p class='metric'>Sin datos cargados.</p>";
    return;
  }

  const badgeStub = distritosData.length <= 1
    ? `<p class="metric alert">ℹ Dato de prueba / stub (1 registro)</p>`
    : "";

  kpis.innerHTML = badgeStub + distritosData.map(d => {
    const proy = d.escenarios?.[escenario] ?? "-";
    const pctGeo = Number(d.pct_geo_domicilio || 0);
    const alertaGeo = pctGeo < 0.5
      ? `<p class="metric alert">⚠ Geo domicilio baja: ${(pctGeo * 100).toFixed(0)}%</p>`
      : `<p class="metric">Geo domicilio: ${(pctGeo * 100).toFixed(0)}%</p>`;

    return `
      <div class="card">
        <h3>${d.distrito || d.ubigeo} (${d.ubigeo})</h3>
        <p class="metric"><strong>IPI Prioridad:</strong> ${(Number(d.ipi || 0) * 100).toFixed(0)} / 100</p>
        <p class="metric"><strong>Casos SE ${d.se || "-"}:</strong> ${d.casos_domicilio ?? 0}</p>
        <p class="metric"><strong>Proyección (${labelEscenario(escenario)}):</strong> ${proy} casos</p>
        <p class="metric"><strong>Colegios afectados:</strong> ${d.colegios_afectados ?? 0}</p>
        <p class="metric"><strong>Ocupación UCI:</strong> ${(Number(d.uci_ocupacion_pct || 0) * 100).toFixed(0)}%</p>
        ${alertaGeo}
      </div>
    `;
  }).join("");
}

async function loadMapa() {
  try {
    const res = await fetch("/api/mapa");
    mapaGeoJSON = await res.json();
  } catch (err) {
    console.error("Error cargando /api/mapa:", err);
    return;
  }

  if (!mapaGeoJSON || !Array.isArray(mapaGeoJSON.features) || !mapaGeoJSON.features.length) {
    return;
  }

  if (map.getSource("distritos")) {
    map.getSource("distritos").setData(mapaGeoJSON);
    return;
  }

  map.addSource("distritos", {
    type: "geojson",
    data: mapaGeoJSON
  });

  map.addLayer({
    id: "distritos-fill",
    type: "fill",
    source: "distritos",
    paint: {
      "fill-color": [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "ipi"], 0],
        0, "#e2e8f0",
        0.4, "#f59e0b",
        0.75, "#ea580c",
        1, "#991b1b"
      ],
      "fill-opacity": 0.65
    }
  });

  map.addLayer({
    id: "distritos-line",
    type: "line",
    source: "distritos",
    paint: {
      "line-color": "#334155",
      "line-width": 1
    }
  });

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
    const ubigeoTxt = p.ubigeo ? ` (${p.ubigeo})` : "";
    const ubicacionTxt = [p.provincia, p.departamento].filter(Boolean).join(" — ");
    const pctGeo = Number(p.pct_geo_domicilio || 0);
    const alertaGeo = pctGeo < 0.5
      ? `<br/><span style="color:#b45309;font-weight:600;">⚠ Geo domicilio: ${(pctGeo * 100).toFixed(0)}%</span>`
      : "";

    new maplibregl.Popup()
      .setLngLat(e.lngLat)
      .setHTML(
        `<strong>${p.distrito || p.ubigeo || "Distrito"}${ubigeoTxt}</strong>` +
        (ubicacionTxt ? `<br/><small>${ubicacionTxt}</small>` : "") +
        `<br/>IPI: ${(Number(p.ipi || 0) * 100).toFixed(0)} / 100` +
        `<br/>Proy. ${labelEscenario(esc)}: <strong>${proy}</strong> casos` +
        `<br/>Colegios afectados: ${p.colegios_afectados ?? 0}` +
        alertaGeo
      )
      .addTo(map);
  });
}

document.getElementById("escenario").addEventListener("change", () => {
  renderPanel();
});

map.on("load", async () => {
  await Promise.all([loadDistritos(), loadMapa()]);
});