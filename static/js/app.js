/* ── State ─────────────────────────────────────────────────────── */
const state = {
  rawData: null,
  columns: [],
  numericColumns: [],
  timestampCol: null,
  selectedColumns: [],
  analysisResults: null,
  charts: {},
  falseAlarms: new Set(),

  // Live feed
  live: {
    active: false,
    paused: false,
    source: "satnogs",   // "satnogs" | "url" | "demo"
    params: {},
    intervalSec: 300,
    timer: null,
    seenTimestamps: new Set(),
    prevAnomalyKeys: new Set(),
    // demo simulation
    demoData: null,
    demoIndex: 0,
    demoChunk: 25,
  },
};

/* ── DOM helper ────────────────────────────────────────────────── */
const $ = id => document.getElementById(id);

/* ── Step navigation ───────────────────────────────────────────── */
function setStep(n) {
  document.querySelectorAll(".step-item").forEach((el, i) => {
    el.classList.toggle("active", i + 1 === n);
    el.classList.toggle("done", i + 1 < n);
  });
  ["#upload-section", "#columns-section", "#dashboard-section"].forEach((sel, i) => {
    document.querySelector(sel)?.classList.toggle("hidden", i + 1 !== n);
  });
}

/* ── Reset / home ──────────────────────────────────────────────── */
function resetToHome() {
  // ── Live feed teardown (inline — no cross-calls to avoid recursion) ──
  if (state.live.timer) { clearInterval(state.live.timer); state.live.timer = null; }
  state.live.active = false;
  state.live.paused = false;
  state.live.seenTimestamps = new Set();
  state.live.prevAnomalyKeys = new Set();
  state.live.demoData = null;
  state.live.demoIndex = 0;

  // ── Data state ──
  state.rawData = null;
  state.columns = [];
  state.numericColumns = [];
  state.timestampCol = null;
  state.selectedColumns = [];
  state.analysisResults = null;
  state.falseAlarms = new Set();

  // ── Charts ──
  Object.values(state.charts).forEach(c => c.destroy());
  state.charts = {};

  // ── UI ──
  $("upload-banner").classList.add("hidden");
  $("live-feed-panel").classList.add("hidden");
  $("live-controls").classList.add("hidden");
  $("header-live-badge").style.display = "none";
  $("header-status-text").innerHTML = '<span class="dot"></span>Ready';
  const pauseBtn = $("live-pause-btn");
  if (pauseBtn) pauseBtn.textContent = "⏸ Pause";

  setStep(1);
}

/* ── Upload ────────────────────────────────────────────────────── */
function initUpload() {
  const zone = $("upload-zone");
  const fileInput = $("file-input");

  zone.addEventListener("dragover", e => { e.preventDefault(); zone.classList.add("drag-over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
  zone.addEventListener("drop", e => {
    e.preventDefault();
    zone.classList.remove("drag-over");
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });
  fileInput.addEventListener("change", e => {
    if (e.target.files[0]) handleFile(e.target.files[0]);
  });

  $("demo-btn").addEventListener("click", loadDemo);
  $("analyze-btn").addEventListener("click", runAnalysis);
  $("back-btn").addEventListener("click", resetToHome);
}

async function handleFile(file) {
  if (!file.name.endsWith(".csv")) {
    showBanner("upload-banner", "warn", "Please upload a CSV file.");
    return;
  }
  const form = new FormData();
  form.append("file", file);
  showBanner("upload-banner", "info", "Reading file…");
  try {
    const res = await fetch("/api/upload", { method: "POST", body: form });
    const data = await res.json();
    if (data.error) { showBanner("upload-banner", "warn", data.error); return; }
    storeUploadResult(data);
  } catch (e) {
    showBanner("upload-banner", "warn", "Upload failed: " + e.message);
  }
}

async function loadDemo() {
  showBanner("upload-banner", "info", "Loading demo satellite data…");
  try {
    const res = await fetch("/api/demo");
    const data = await res.json();
    if (data.error) { showBanner("upload-banner", "warn", data.error); return; }
    storeUploadResult(data);
  } catch (e) {
    showBanner("upload-banner", "warn", "Failed to load demo: " + e.message);
  }
}

function storeUploadResult(data) {
  state.rawData = data.data;
  state.columns = data.columns;
  state.numericColumns = data.numeric_columns;
  state.timestampCol = data.timestamp_col;
  state.selectedColumns = [...data.numeric_columns];

  $("rows-count").textContent = data.total_rows.toLocaleString();
  $("cols-count").textContent = data.columns.length;
  $("ts-col").textContent = data.timestamp_col || "none detected";

  renderPreview(data.preview, data.columns);
  renderColumnSelector();

  const src = state.live.active ? "live feed" : "file";
  showBanner("upload-banner", "success",
    `Loaded ${data.total_rows.toLocaleString()} rows from ${src}. Confirm sensors below.`);
  setStep(2);
}

function renderPreview(rows, cols) {
  let html = `<table class="preview-table"><thead><tr>`;
  cols.forEach(c => html += `<th>${esc(c)}</th>`);
  html += `</tr></thead><tbody>`;
  rows.forEach(row => {
    html += "<tr>";
    cols.forEach(c => html += `<td>${row[c] ?? ""}</td>`);
    html += "</tr>";
  });
  html += "</tbody></table>";
  $("preview-table-wrap").innerHTML = html;
}

function renderColumnSelector() {
  const grid = $("column-grid");
  grid.innerHTML = "";
  state.numericColumns.forEach(col => {
    const active = state.selectedColumns.includes(col);
    const label = document.createElement("label");
    label.className = "col-toggle" + (active ? " active" : "");
    label.innerHTML = `<input type="checkbox" value="${esc(col)}" ${active ? "checked" : ""}>
      <span class="col-check">${active ? "✓" : ""}</span>
      <span>${esc(col)}</span>`;
    label.querySelector("input").addEventListener("change", e => {
      if (e.target.checked) {
        state.selectedColumns.push(col);
      } else {
        state.selectedColumns = state.selectedColumns.filter(c => c !== col);
      }
      label.classList.toggle("active", e.target.checked);
      label.querySelector(".col-check").textContent = e.target.checked ? "✓" : "";
    });
    grid.appendChild(label);
  });
}

/* ── Analysis ──────────────────────────────────────────────────── */
async function runAnalysis() {
  if (state.selectedColumns.length === 0) {
    alert("Please select at least one sensor column.");
    return;
  }
  const btn = $("analyze-btn");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Analysing…`;

  try {
    await runAnalysisInternal(false);
    setStep(3);
  } catch (e) {
    alert("Analysis failed: " + e.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = state.live.active ? "Start Monitoring" : "Run Anomaly Detection";
  }
}

async function runAnalysisInternal(isLiveUpdate) {
  const res = await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      data: state.rawData,
      selected_columns: state.selectedColumns,
      timestamp_col: state.timestampCol,
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error);

  if (isLiveUpdate) {
    // Detect newly-appearing anomalies and notify
    const newAnomalies = data.anomalies.filter(a => {
      const key = a.timestamp + "|" + a.most_deviant_sensor;
      return !state.live.prevAnomalyKeys.has(key);
    });
    state.live.prevAnomalyKeys = new Set(data.anomalies.map(a => a.timestamp + "|" + a.most_deviant_sensor));
    newAnomalies.forEach(notifyAnomaly);
  }

  state.analysisResults = data;
  renderDashboard(data, isLiveUpdate);
}

/* ── Dashboard ─────────────────────────────────────────────────── */
function renderDashboard(data, isUpdate = false) {
  const highCount   = data.anomalies.filter(a => a.severity === "high").length;
  const medCount    = data.anomalies.filter(a => a.severity === "medium").length;
  const lowCount    = data.anomalies.filter(a => a.severity === "low").length;

  $("stat-total").textContent    = data.total_size.toLocaleString();
  $("stat-anomalies").textContent = data.anomaly_count;
  $("stat-high").textContent     = highCount;
  $("stat-medium").textContent   = medCount;
  $("stat-low").textContent      = lowCount;
  $("stat-sensors").textContent  = data.selected_columns.length;

  const statusEl = $("overall-status");
  statusEl.classList.remove("hidden");
  if (highCount > 0) {
    statusEl.textContent = `⚠  ${highCount} HIGH-severity anomaly${highCount > 1 ? "ies" : ""} detected — review immediately`;
    statusEl.className = "banner warn";
  } else if (medCount > 0) {
    statusEl.textContent = `${medCount} medium-severity anomaly${medCount > 1 ? "ies" : ""} detected. Review recommended.`;
    statusEl.className = "banner warn";
  } else if (data.anomaly_count > 0) {
    statusEl.textContent = `${data.anomaly_count} low-severity anomaly${data.anomaly_count > 1 ? "ies" : ""} detected. Likely nominal.`;
    statusEl.className = "banner info";
  } else {
    statusEl.textContent = "All sensors nominal — no anomalies detected.";
    statusEl.className = "banner success";
  }

  renderCharts(data, isUpdate);
  renderAnomalyList(data);
}

/* ── Charts ────────────────────────────────────────────────────── */
function renderCharts(data, updateInPlace = false) {
  const container = $("charts-container");

  data.selected_columns.forEach(col => {
    const sd = data.sensor_data[col];

    // Downsample for performance
    const MAX_POINTS = 400;
    let ts = sd.timestamps, vals = sd.values, isAnom = sd.is_anomaly;
    if (ts.length > MAX_POINTS) {
      const step = Math.ceil(ts.length / MAX_POINTS);
      ts     = ts.filter((_, i) => i % step === 0);
      vals   = vals.filter((_, i) => i % step === 0);
      isAnom = isAnom.filter((_, i) => i % step === 0);
    }

    const labels     = ts.map(shortTs);
    const normalVals = vals.map((v, i) => isAnom[i] ? null : v);
    const anomVals   = vals.map((v, i) => isAnom[i] ? v  : null);
    const anomCount  = sd.is_anomaly.filter(Boolean).length;

    // ── Update existing chart in-place ──
    if (updateInPlace && state.charts[col]) {
      const chart = state.charts[col];
      chart.data.labels = labels;
      chart.data.datasets[0].data = normalVals;
      chart.data.datasets[1].data = anomVals;
      chart.update("none"); // skip animation for live updates
      // update anomaly count in header
      const wrap = document.getElementById(`chart-wrap-${col.replace(/\W/g, "_")}`);
      if (wrap) {
        const meta = wrap.querySelector(".chart-meta");
        if (meta) {
          meta.innerHTML = `Normal: ${sd.mean.toFixed(3)} ± ${sd.std.toFixed(3)}
            ${anomCount > 0 ? `&nbsp;·&nbsp;<span style="color:var(--red)">${anomCount} anomaly${anomCount > 1 ? "ies" : ""}</span>` : ""}`;
        }
      }
      return;
    }

    // ── Create new chart ──
    const safeId = col.replace(/\W/g, "_");
    let wrap = document.getElementById(`chart-wrap-${safeId}`);
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "chart-wrap";
      wrap.id = `chart-wrap-${safeId}`;
      wrap.innerHTML = `
        <div class="chart-header">
          <span class="chart-name">${esc(col)}</span>
          <span class="chart-meta">
            Normal: ${sd.mean.toFixed(3)} ± ${sd.std.toFixed(3)}
            ${anomCount > 0 ? `&nbsp;·&nbsp;<span style="color:var(--red)">${anomCount} anomaly${anomCount > 1 ? "ies" : ""}</span>` : ""}
          </span>
        </div>
        <div class="chart-canvas-wrap"><canvas id="chart-${safeId}"></canvas></div>`;
      container.appendChild(wrap);
    }

    if (state.charts[col]) state.charts[col].destroy();

    const ctx = document.getElementById(`chart-${safeId}`).getContext("2d");
    state.charts[col] = new Chart(ctx, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: col,
            data: normalVals,
            borderColor: "#58a6ff",
            borderWidth: 1.5,
            pointRadius: 0,
            tension: 0.3,
            spanGaps: false,
          },
          {
            label: "anomaly",
            data: anomVals,
            borderColor: "#f85149",
            backgroundColor: "rgba(248,81,73,0.15)",
            borderWidth: 2,
            pointRadius: 5,
            pointBackgroundColor: "#f85149",
            tension: 0,
            spanGaps: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 300 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#1c2330",
            borderColor: "#30363d",
            borderWidth: 1,
            titleColor: "#e6edf3",
            bodyColor: "#8b949e",
            callbacks: {
              label: ctx => ` ${ctx.dataset.label === "anomaly" ? "⚠ " : ""}${ctx.parsed.y?.toFixed(4) ?? "—"}`,
            },
          },
        },
        scales: {
          x: {
            ticks: { color: "#8b949e", maxRotation: 0, maxTicksLimit: 8, font: { size: 10 } },
            grid: { color: "#1c2330" },
          },
          y: {
            ticks: { color: "#8b949e", font: { size: 10 } },
            grid: { color: "#1c2330" },
          },
        },
      },
    });
  });
}

/* ── Anomaly list ──────────────────────────────────────────────── */
function renderAnomalyList(data) {
  const container = $("anomaly-list");
  if (data.anomalies.length === 0) {
    container.innerHTML = `<div class="empty-state">
      <div class="empty-icon">✅</div>
      <p>No anomalies detected in the test window. Everything looks nominal.</p>
    </div>`;
    return;
  }

  container.innerHTML = "";
  data.anomalies.forEach(anomaly => {
    const isFa = state.falseAlarms.has(anomaly.id);
    const card = document.createElement("div");
    card.className = `anomaly-card severity-${anomaly.severity}${isFa ? " false-alarm" : ""}`;
    card.id = `acard-${anomaly.id}`;

    let valChips = "";
    data.selected_columns.forEach(col => {
      const v = anomaly.values[col];
      const isDeviant = col === anomaly.most_deviant_sensor;
      valChips += `<span class="val-chip${isDeviant ? " deviant" : ""}">${esc(col)}: ${v != null ? Number(v).toFixed(3) : "—"}</span>`;
    });

    card.innerHTML = `
      <div class="anomaly-header">
        <span class="severity-badge badge-${anomaly.severity}">${anomaly.severity}</span>
        <div>
          <div class="anomaly-ts">${esc(anomaly.timestamp)}</div>
          <div class="anomaly-sensor">Most deviant: <strong>${esc(anomaly.most_deviant_sensor)}</strong></div>
        </div>
        <div class="anomaly-actions">
          <button class="btn btn-ghost btn-sm" onclick="toggleExplain('${anomaly.id}')">Why flagged?</button>
          <button class="btn btn-sm ${isFa ? "btn-primary" : "btn-secondary"}"
            id="fa-btn-${anomaly.id}"
            onclick="toggleFalseAlarm('${anomaly.id}')">
            ${isFa ? "✓ False alarm" : "Mark false alarm"}
          </button>
        </div>
      </div>
      <div class="anomaly-values">${valChips}</div>
      <div class="explanation-panel" id="exp-${anomaly.id}"></div>`;
    container.appendChild(card);
  });
}

/* ── Explain ───────────────────────────────────────────────────── */
async function toggleExplain(anomalyId) {
  const panel = $(`exp-${anomalyId}`);
  if (panel.classList.contains("visible")) {
    panel.classList.remove("visible");
    return;
  }
  if (panel.dataset.loaded === "1") {
    panel.classList.add("visible");
    return;
  }

  panel.innerHTML = `<div class="explain-loading"><div class="spinner"></div> Asking Claude for an explanation…</div>`;
  panel.classList.add("visible");

  const anomaly = state.analysisResults.anomalies.find(a => a.id === anomalyId);
  try {
    const res = await fetch("/api/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        anomaly,
        train_stats: state.analysisResults.train_stats,
        selected_columns: state.analysisResults.selected_columns,
      }),
    });
    const data = await res.json();
    if (data.error) {
      panel.innerHTML = `<p style="color:var(--red)">Error: ${esc(data.error)}</p>`;
      return;
    }
    panel.innerHTML = markdownToHtml(data.explanation);
    panel.dataset.loaded = "1";
  } catch (e) {
    panel.innerHTML = `<p style="color:var(--red)">Request failed: ${esc(e.message)}</p>`;
  }
}

/* ── False alarm ───────────────────────────────────────────────── */
async function toggleFalseAlarm(anomalyId) {
  const isFa = state.falseAlarms.has(anomalyId);
  if (isFa) state.falseAlarms.delete(anomalyId);
  else       state.falseAlarms.add(anomalyId);

  const card = $(`acard-${anomalyId}`);
  const btn  = $(`fa-btn-${anomalyId}`);
  card.classList.toggle("false-alarm", !isFa);
  btn.textContent = !isFa ? "✓ False alarm" : "Mark false alarm";
  btn.className = `btn btn-sm ${!isFa ? "btn-primary" : "btn-secondary"}`;

  fetch("/api/false-alarm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ anomaly_id: anomalyId, is_false_alarm: !isFa }),
  }).catch(() => {});
}

/* ── Live feed ─────────────────────────────────────────────────── */
function toggleLivePanel() {
  const panel = $("live-feed-panel");
  panel.classList.toggle("hidden");
}

function selectLiveTab(tab) {
  state.live.source = tab;
  ["satnogs", "url", "demo"].forEach(t => {
    $(`tab-${t}`)?.classList.toggle("active", t === tab);
    $(`source-${t}`)?.classList.toggle("hidden", t !== tab);
  });
  $("satnogs-interval").classList.toggle("hidden", tab !== "satnogs");
}

function fillNorad(id) {
  $("norad-input").value = id;
}

async function connectLiveFeed() {
  const btn = $("connect-btn");

  if (state.live.source === "demo") {
    await connectDemoFeed();
    return;
  }

  if (state.live.source === "satnogs") {
    const norad = $("norad-input").value.trim();
    if (!norad) { showBanner("live-connect-banner", "warn", "Enter a NORAD catalog number."); return; }
    state.live.params = { source: "satnogs", norad_id: norad };
    state.live.intervalSec = parseInt($("poll-interval-satnogs").value);
  } else {
    const url = $("live-url-input").value.trim();
    if (!url) { showBanner("live-connect-banner", "warn", "Enter a data URL."); return; }
    state.live.params = {
      source: "url",
      url,
      format: $("live-format").value,
      api_key: $("live-api-key").value.trim(),
    };
    state.live.intervalSec = parseInt($("poll-interval").value);
  }

  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Connecting…`;
  showBanner("live-connect-banner", "info", "Fetching initial data…");

  try {
    const data = await fetchLiveData();
    if (data.error) {
      showBanner("live-connect-banner", "warn", data.error);
      return;
    }

    data.data.forEach(row => {
      const ts = row[data.timestamp_col] || JSON.stringify(row);
      state.live.seenTimestamps.add(ts);
    });

    state.live.active = true;
    state.live.paused = false;

    storeUploadResult(data);
    $("header-live-badge").style.display = "flex";
    state.selectedColumns = [...data.numeric_columns];

    $("live-connect-banner").classList.add("hidden");
    $("analyze-btn").textContent = "Start Monitoring";
    setStep(2);

  } catch (e) {
    showBanner("live-connect-banner", "warn", "Connection failed: " + e.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = "Connect &amp; Start Monitoring";
  }
}

/* ── Demo live feed simulation ─────────────────────────────────── */
async function connectDemoFeed() {
  const btn = $("connect-btn");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Loading demo data…`;
  showBanner("live-connect-banner", "info", "Loading sample satellite data…");

  try {
    const res = await fetch("/api/demo");
    const full = await res.json();
    if (full.error) { showBanner("live-connect-banner", "warn", full.error); return; }

    const chunkSize = parseInt($("demo-chunk")?.value || "25");
    const intervalSec = parseInt($("demo-speed")?.value || "10");
    const initialRows = Math.floor(full.data.length * 0.42); // ~42% as starting history

    state.live.demoData    = full.data;
    state.live.demoIndex   = initialRows;
    state.live.demoChunk   = chunkSize;
    state.live.intervalSec = intervalSec;
    state.live.active      = true;
    state.live.paused      = false;

    // Seed initial data
    const initial = {
      ...full,
      data: full.data.slice(0, initialRows),
      total_rows: initialRows,
    };

    storeUploadResult(initial);
    $("header-live-badge").style.display = "flex";
    state.selectedColumns = [...full.numeric_columns];

    $("live-connect-banner").classList.add("hidden");
    $("analyze-btn").textContent = "Start Monitoring";

    const remaining = full.data.length - initialRows;
    const pollsToAnomalies = Math.ceil((full.data.length * 0.70 - initialRows) / chunkSize);
    showBanner("live-connect-banner", "success",
      `Loaded ${initialRows} rows. Streaming ${remaining} more in ${chunkSize}-row batches every ${intervalSec}s. ` +
      `Anomalies will appear in ~${pollsToAnomalies} polls.`);

    setStep(2);
  } catch (e) {
    showBanner("live-connect-banner", "warn", "Failed: " + e.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = "Connect &amp; Start Monitoring";
  }
}

async function fetchLiveData() {
  const params = new URLSearchParams(state.live.params);
  const res = await fetch(`/api/live/fetch?${params}`);
  return res.json();
}

function startPolling() {
  if (state.live.timer) clearInterval(state.live.timer);
  state.live.timer = setInterval(livePoll, state.live.intervalSec * 1000);
  updateLiveStatus(`Polling every ${state.live.intervalSec}s — last update: just now`);
}

function stopLiveFeed() {
  // resetToHome handles all teardown — call it once, no loop
  resetToHome();
}

function toggleLivePause() {
  state.live.paused = !state.live.paused;
  $("live-pause-btn").textContent = state.live.paused ? "▶ Resume" : "⏸ Pause";
  if (state.live.paused) {
    clearInterval(state.live.timer);
    state.live.timer = null;
    updateLiveStatus("Paused");
  } else {
    startPolling();
  }
}

async function livePoll() {
  if (state.live.paused || !state.live.active) return;

  // ── Demo simulation ──
  if (state.live.source === "demo") {
    const { demoData, demoIndex, demoChunk } = state.live;
    if (!demoData || demoIndex >= demoData.length) {
      updateLiveStatus("✓ Demo complete — all sample data has been streamed.");
      clearInterval(state.live.timer);
      state.live.timer = null;
      return;
    }
    const newRows = demoData.slice(demoIndex, demoIndex + demoChunk);
    state.live.demoIndex += demoChunk;
    state.rawData = [...(state.rawData || []), ...newRows];

    const pct = Math.round((state.live.demoIndex / demoData.length) * 100);
    const remaining = demoData.length - state.live.demoIndex;
    await runAnalysisInternal(true);
    updateLiveStatus(
      `Simulating · ${state.rawData.length} rows loaded · ${remaining > 0 ? remaining + " remaining" : "complete"} · ${new Date().toLocaleTimeString()}`
    );
    return;
  }

  // ── Real feed ──
  try {
    const data = await fetchLiveData();
    if (data.error) { updateLiveStatus("Error: " + data.error); return; }

    const newRows = data.data.filter(row => {
      const ts = row[data.timestamp_col || "timestamp"] || JSON.stringify(row);
      if (state.live.seenTimestamps.has(ts)) return false;
      state.live.seenTimestamps.add(ts);
      return true;
    });

    if (newRows.length > 0) {
      state.rawData = [...(state.rawData || []), ...newRows];
      await runAnalysisInternal(true);
    }

    updateLiveStatus(
      `Polling every ${state.live.intervalSec}s · ${(state.rawData || []).length} rows · last update: ${new Date().toLocaleTimeString()}`
    );
  } catch (e) {
    updateLiveStatus("Poll failed: " + e.message);
  }
}

function updateLiveStatus(msg) {
  const el = $("live-status-text");
  if (el) el.textContent = msg;
}

/* ── Notification system ───────────────────────────────────────── */
const NOTIF_KEY = "aegis_notif_v1";

function defaultNotifSettings() {
  return { enabled: true, browser: false, severities: { high: true, medium: true, low: false } };
}

function loadNotifSettings() {
  try {
    return { ...defaultNotifSettings(), ...JSON.parse(localStorage.getItem(NOTIF_KEY) || "{}") };
  } catch { return defaultNotifSettings(); }
}

function saveNotifSettings() {
  const s = {
    enabled:    $("notif-master").checked,
    browser:    loadNotifSettings().browser,
    severities: {
      high:   $("notif-high").checked,
      medium: $("notif-medium").checked,
      low:    $("notif-low").checked,
    },
  };
  localStorage.setItem(NOTIF_KEY, JSON.stringify(s));
  updateNotifUI(s);
}

function updateNotifUI(s) {
  $("notif-master").checked = s.enabled;
  $("notif-high").checked   = s.severities.high;
  $("notif-medium").checked = s.severities.medium;
  $("notif-low").checked    = s.severities.low;

  const btn  = $("notif-btn");
  const sub  = $("notif-sub");
  const badge = $("notif-badge");
  btn.classList.toggle("active", s.enabled);
  sub.style.opacity = s.enabled ? "1" : "0.4";
  badge.classList.toggle("hidden", !s.enabled);

  const statusEl = $("browser-notif-status");
  if (Notification.permission === "granted") {
    $("browser-notif-btn").textContent = "Browser alerts enabled ✓";
    $("browser-notif-btn").disabled = true;
    if (statusEl) statusEl.textContent = "Browser notifications are on";
  } else if (Notification.permission === "denied") {
    if (statusEl) statusEl.textContent = "Blocked by browser — check site settings";
  } else {
    if (statusEl) statusEl.textContent = "Alerts appear only while tab is open unless enabled";
  }
}

async function requestBrowserNotif() {
  if (!("Notification" in window)) {
    alert("Your browser does not support notifications.");
    return;
  }
  const perm = await Notification.requestPermission();
  const s = loadNotifSettings();
  s.browser = perm === "granted";
  localStorage.setItem(NOTIF_KEY, JSON.stringify(s));
  updateNotifUI(s);
}

function notifyAnomaly(anomaly) {
  const s = loadNotifSettings();
  if (!s.enabled) return;
  if (!s.severities[anomaly.severity]) return;

  // In-app toast (always)
  const icon = anomaly.severity === "high" ? "🔴" : anomaly.severity === "medium" ? "🟡" : "🔵";
  showToast(
    `${anomaly.severity.toUpperCase()} anomaly detected`,
    `${anomaly.most_deviant_sensor} · ${anomaly.timestamp}`,
    anomaly.severity
  );

  // Browser notification (if granted + user opted in)
  if (s.browser && Notification.permission === "granted") {
    new Notification("Aegis — Anomaly Detected", {
      body: `${anomaly.severity.toUpperCase()}: ${anomaly.most_deviant_sensor} at ${anomaly.timestamp}`,
      tag: anomaly.id,
      silent: false,
    });
  }
}

function toggleNotifPanel() {
  const panel = $("notif-panel");
  const isHidden = panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !isHidden);

  // Close on outside click
  if (isHidden) {
    setTimeout(() => {
      document.addEventListener("click", closeNotifPanel, { once: true, capture: true });
    }, 0);
  }
}

function closeNotifPanel(e) {
  const panel = $("notif-panel");
  const btn   = $("notif-btn");
  if (!panel.contains(e.target) && e.target !== btn) {
    panel.classList.add("hidden");
  }
}

/* ── Toast ─────────────────────────────────────────────────────── */
function showToast(title, detail, severity = "low") {
  const container = $("toast-container");
  const toast = document.createElement("div");
  toast.className = `toast severity-${severity}`;
  const icon = severity === "high" ? "🔴" : severity === "medium" ? "🟡" : "🔵";
  toast.innerHTML = `
    <span class="toast-icon">${icon}</span>
    <div class="toast-body">
      <div class="toast-title">${esc(title)}</div>
      <div class="toast-detail">${esc(detail)}</div>
    </div>
    <button class="toast-close" onclick="this.parentElement.remove()">×</button>`;
  container.appendChild(toast);
  setTimeout(() => toast?.remove(), 7000);
}

/* ── Banner helper ─────────────────────────────────────────────── */
function showBanner(id, type, msg) {
  const el = $(id);
  if (!el) return;
  el.className = `banner ${type}`;
  el.textContent = msg;
  el.classList.remove("hidden");
}

/* ── Utilities ─────────────────────────────────────────────────── */
function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shortTs(ts) {
  return String(ts).replace(/^\d{4}-\d{2}-\d{2}[T ]/, "").replace(/:\d{2}(\.\d+)?Z?$/, "");
}

function markdownToHtml(md) {
  let html = esc(md)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/^(\d+)\. /gm, "<br><b>$1.</b> ")
    .replace(/^[-•] /gm, "<br>• ")
    .replace(/\n\n/g, "</p><p>")
    .replace(/\n/g, "<br>");
  return `<p>${html}</p>`;
}

/* ── Init ──────────────────────────────────────────────────────── */
document.addEventListener("DOMContentLoaded", () => {
  initUpload();

  // Restore notification settings
  const s = loadNotifSettings();
  updateNotifUI(s);

  // Wire up live feed after analysis completes → start polling
  const origAnalyze = $("analyze-btn");
  origAnalyze.addEventListener("click", () => {
    if (state.live.active) {
      // After first analysis in live mode, start polling
      setTimeout(() => {
        $("live-controls").classList.remove("hidden");
        startPolling();
      }, 500);
    }
  });

  setStep(1);
});
