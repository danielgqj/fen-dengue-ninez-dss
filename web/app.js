const map = new maplibregl.Map({
  container: "map",
  style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  center: [-80.6328, -5.1945], // Piura
  zoom: 8
});

let distritosData = [];

async function loadData() {
  const res = await fetch("/api/distritos");
  distritosData = await res.json();
  renderPanel();
}

function renderPanel() {
  const escenario = document.getElementById("escenario").value;
  const kpis = document.getElementById("kpis");

  if (!distritosData.length) {
    kpis.innerHTML = "<p>Sin datos cargados.</p>";
    return;
  }

  kpis.innerHTML = distritosData.map(d => {
    const proy = d.escenarios?.[escenario] ?? "-";
    const alertaGeo = d.pct_geo_domicilio < 0.5
      ? `<p class="metric alert">⚠ Geo domicilio baja: ${(d.pct_geo_domicilio * 100).toFixed(0)}%</p>`
      : `<p class="metric">Geo domicilio: ${(d.pct_geo_domicilio * 100).toFixed(0)}%</p>`;

    return `
      <div class="card">
        <h3>${d.distrito} (${d.ubigeo})</h3>
        <p class="metric"><strong>IPI Prioridad:</strong> ${(d.ipi * 100).toFixed(0)} / 100</p>
        <p class="metric"><strong>Casos SE ${d.se}:</strong> ${d.casos_domicilio}</p>
        <p class="metric"><strong>Proyección (6 sem):</strong> ${proy} casos</p>
        <p class="metric"><strong>Colegios afectados:</strong> ${d.colegios_afectados}</p>
        <p class="metric"><strong>Ocupación UCI:</strong> ${(d.uci_ocupacion_pct * 100).toFixed(0)}%</p>
        ${alertaGeo}
      </div>
    `;
  }).join("");
}

document.getElementById("escenario").addEventListener("change", renderPanel);
map.on("load", () => {
  new maplibregl.Marker({ color: "#dc2626" })
    .setLngLat([-80.6328, -5.1945])
    .addTo(map);
  loadData();
});