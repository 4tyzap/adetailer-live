// ============================ app.js ============================

// Состояние приложения
const state = {
  api: {
    baseUrl: null,   // URL бэкенда от пользователя
    hfToken: null,   // HF-токен, пока только на клиенте
  },
  config: null,
  images: [],          // [{id, name, thumbUrl, url, ...}]
  processedImages: [], // [{id, name, url, createdAt}]
  selectedIds: new Set(),
  job: {
    id: null,
    status: "idle", // idle | running | done | error
    progress: 0,
  },
  pollTimer: null,
  mainUiWired: false,
};

// --- helpers ---
function qs(sel, root = document) {
  return root.querySelector(sel);
}
function qsa(sel, root = document) {
  return Array.from(root.querySelectorAll(sel));
}

// Склейка относительных URL с базовым URL бэка
function resolveUrl(u) {
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u; // уже полный
  if (!state.api.baseUrl) return u;
  return state.api.baseUrl.replace(/\/+$/, "") + u;
}

function setBackendStatus(status, text) {
  const dot = qs("#backend-status-indicator");
  const label = qs("#backend-status-text");
  if (!dot || !label) return;
  dot.classList.remove("status-unknown", "status-ok", "status-error");
  if (status === "ok") {
    dot.classList.add("status-ok");
  } else if (status === "error") {
    dot.classList.add("status-error");
  } else {
    dot.classList.add("status-unknown");
  }
  label.textContent = text;
}

function setStartupStatus(text, kind = "info") {
  const el = qs("#startup-status");
  if (!el) return;
  el.textContent = text;
  el.classList.remove("error", "ok");
  if (kind === "error") el.classList.add("error");
  if (kind === "ok") el.classList.add("ok");
}

// ВАЖНО: теперь НИКАКИХ кастомных заголовков для CORS-простоты
function authHeaders() {
  return {};
}

async function apiGet(path) {
  if (!state.api.baseUrl) throw new Error("Backend URL not set");
  const url = state.api.baseUrl.replace(/\/+$/, "") + path;
  const res = await fetch(url, {
    method: "GET",
    headers: authHeaders(),
    // mode: "cors" по умолчанию
  });
  if (!res.ok) {
    throw new Error(`GET ${path} failed: ${res.status}`);
  }
  return res.json();
}

async function apiPost(path, body) {
  if (!state.api.baseUrl) throw new Error("Backend URL not set");
  const url = state.api.baseUrl.replace(/\/+$/, "") + path;
  const headers = {
    "Content-Type": "application/json",
    ...authHeaders(),
  };
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`POST ${path} failed: ${res.status}`);
  }
  return res.json();
}

// --- Startup init ---
function initStartup() {
  const btn = qs("#btn-startup-connect");
  if (!btn) return;
  btn.addEventListener("click", handleStartupConnect);
}

async function handleStartupConnect() {
  const backendInput = qs("#backend-url-input");
  const tokenInput = qs("#hf-token-input");
  if (!backendInput || !tokenInput) return;

  let baseUrl = backendInput.value.trim();
  const hfToken = tokenInput.value.trim();

  if (!baseUrl) {
    setStartupStatus("Введите backend URL", "error");
    return;
  }

  baseUrl = baseUrl.replace(/\/+$/, "");
  state.api.baseUrl = baseUrl;
  state.api.hfToken = hfToken || null; // сейчас только храним, не отправляем

  setBackendStatus("unknown", "Connecting…");
  setStartupStatus("Connecting to backend…", "info");

  try {
    await initApp();
    const startup = qs("#startup-screen");
    const app = qs("#app");
    if (startup) startup.classList.add("hidden");
    if (app) app.classList.remove("hidden");
    setStartupStatus("Connected", "ok");
  } catch (e) {
    console.error("Startup error:", e);
    setBackendStatus("error", "Backend error");
    setStartupStatus(`Error: ${e.message}`, "error");
  }
}

// --- Main app init ---
async function initApp() {
  if (!state.mainUiWired) {
    wireMainUI();
    state.mainUiWired = true;
  }

  await loadConfig();
  await Promise.all([loadImages(), loadProcessed()]);
  setBackendStatus("ok", "Backend connected");
}

// --- Config ---
async function loadConfig() {
  const data = await apiGet("/api/config");
  state.config = data;

  const repoEl = qs("#repo-name");
  if (repoEl) {
    repoEl.textContent = data.repoName || "(unknown)";
  }

  const maskOptions = data.masks || [];
  const ckptOptions = data.checkpoints || [];
  const loraOptions = data.loras || [];

  qsa(".detailer-mask").forEach((sel) => {
    fillSelect(sel, maskOptions);
  });
  qsa(".detailer-ckpt").forEach((sel) => {
    fillSelect(sel, ckptOptions);
  });
  qsa(".lora-name").forEach((sel) => {
    fillSelect(sel, [{ value: "", label: "(none)" }, ...loraOptions]);
  });

  const defaults = data.defaults || {};
  const setDefaultField = (cls, val) => {
    qsa(`.${cls}`).forEach((el) => {
      if (val !== undefined && val !== null) el.value = val;
    });
  };
  setDefaultField("detailer-prompt", defaults.prompt || "");
  setDefaultField("detailer-negative", defaults.negative || "");
  setDefaultField("detailer-steps", defaults.steps ?? 12);
  setDefaultField("detailer-cfg", defaults.cfg ?? 3.5);
  setDefaultField("detailer-denoise", defaults.denoise ?? 0.4);
  setDefaultField("detailer-bbox", defaults.bbox_pad ?? 24);
  setDefaultField("detailer-feather", defaults.mask_feather ?? 12);
}

function fillSelect(selectEl, items) {
  if (!selectEl) return;
  selectEl.innerHTML = "";
  items.forEach((item) => {
    const opt = document.createElement("option");
    if (typeof item === "string") {
      opt.value = item;
      opt.textContent = item;
    } else {
      opt.value = item.value;
      opt.textContent = item.label ?? item.value;
    }
    selectEl.appendChild(opt);
  });
}

// --- Images ---
async function loadImages() {
  const data = await apiGet("/api/images");
  state.images = Array.isArray(data) ? data : (data.images || []);
  renderBeforeGallery();
  setJobStatusLine("Images loaded");
}

async function loadProcessed() {
  const data = await apiGet("/api/processed");
  state.processedImages = Array.isArray(data) ? data : (data.images || []);
  renderAfterGallery();
}

function renderBeforeGallery() {
  const container = qs("#before-gallery");
  if (!container) return;
  container.innerHTML = "";
  for (const img of state.images) {
    const card = document.createElement("div");
    card.className = "image-card";
    card.dataset.id = img.id;

    if (state.selectedIds.has(img.id)) {
      card.classList.add("selected");
    }

    const imgEl = document.createElement("img");
    imgEl.src = resolveUrl(img.thumbUrl || img.url || img.fullUrl || "");
    imgEl.alt = img.name || img.id;

    const overlay = document.createElement("div");
    overlay.className = "image-card-overlay";
    const badge = document.createElement("div");
    badge.className = "image-card-badge";
    badge.textContent = "Selected";
    overlay.appendChild(badge);

    card.appendChild(imgEl);
    card.appendChild(overlay);

    card.addEventListener("click", () => {
      toggleImageSelection(img.id);
    });

    container.appendChild(card);
  }
}

function renderAfterGallery() {
  const container = qs("#after-gallery");
  if (!container) return;
  container.innerHTML = "";
  for (const img of state.processedImages) {
    const card = document.createElement("div");
    card.className = "image-card";

    const imgEl = document.createElement("img");
    imgEl.src = resolveUrl(img.url || img.thumbUrl || "");
    imgEl.alt = img.name || img.id;

    const footer = document.createElement("div");
    footer.className = "image-card-footer";
    footer.textContent = img.name || "processed";

    card.appendChild(imgEl);
    card.appendChild(footer);
    container.appendChild(card);
  }
}

function toggleImageSelection(id) {
  if (state.selectedIds.has(id)) {
    state.selectedIds.delete(id);
  } else {
    state.selectedIds.add(id);
  }
  renderBeforeGallery();
  updateStartButton();
}

function selectAllImages() {
  state.selectedIds.clear();
  for (const img of state.images) {
    state.selectedIds.add(img.id);
  }
  renderBeforeGallery();
  updateStartButton();
}

function clearSelection() {
  state.selectedIds.clear();
  renderBeforeGallery();
  updateStartButton();
}

function invertSelection() {
  const newSelection = new Set();
  const selected = state.selectedIds;
  for (const img of state.images) {
    if (!selected.has(img.id)) {
      newSelection.add(img.id);
    }
  }
  state.selectedIds = newSelection;
  renderBeforeGallery();
  updateStartButton();
}

function updateStartButton() {
  const btn = qs("#btn-start");
  if (!btn) return;
  const count = state.selectedIds.size;
  btn.textContent = `Start Batch (${count} selected)`;
  btn.disabled = count === 0 || state.job.status === "running";
}

// --- Detailer config ---
function collectDetailersConfig() {
  const detailers = [];
  for (let i = 1; i <= 4; i++) {
    const enableCb = qs(`.detailer-enable[data-detailer="${i}"]`);
    const enabled = enableCb?.checked ?? false;

    const maskSel = qs(`.detailer-mask[data-detailer="${i}"]`);
    const ckptSel = qs(`.detailer-ckpt[data-detailer="${i}"]`);
    const promptEl = qs(`.detailer-prompt[data-detailer="${i}"]`);
    const negEl = qs(`.detailer-negative[data-detailer="${i}"]`);
    const stepsEl = qs(`.detailer-steps[data-detailer="${i}"]`);
    const cfgEl = qs(`.detailer-cfg[data-detailer="${i}"]`);
    const denoiseEl = qs(`.detailer-denoise[data-detailer="${i}"]`);
    const bboxEl = qs(`.detailer-bbox[data-detailer="${i}"]`);
    const featherEl = qs(`.detailer-feather[data-detailer="${i}"]`);
    const samplerSel = qs(`.detailer-sampler[data-detailer="${i}"]`);
    const schedSel = qs(`.detailer-scheduler[data-detailer="${i}"]`);

    const loraContainer = qs(`.lora-list[data-detailer="${i}"]`);
    const loraRows = loraContainer ? qsa(".lora-row", loraContainer) : [];
    const loras = loraRows.map((row) => {
      const nameSel = row.querySelector(".lora-name");
      const weightInput = row.querySelector(".lora-weight");
      const trigInput = row.querySelector(".lora-trigger");
      return {
        name: nameSel?.value || "",
        weight: parseFloat(weightInput?.value || "0") || 0,
        trigger: trigInput?.value || "",
      };
    });

    detailers.push({
      index: i,
      enabled,
      maskModel: maskSel?.value || "",
      ckptModel: ckptSel?.value || "",
      prompt: promptEl?.value || "",
      negative: negEl?.value || "",
      steps: parseInt(stepsEl?.value || "12", 10),
      cfg: parseFloat(cfgEl?.value || "3.5") || 3.5,
      denoise: parseFloat(denoiseEl?.value || "0.4") || 0.4,
      bboxPad: parseInt(bboxEl?.value || "24", 10),
      feather: parseInt(featherEl?.value || "12", 10),
      sampler: samplerSel?.value || "euler",
      scheduler: schedSel?.value || "normal",
      loras,
    });
  }
  return detailers;
}

// --- Job handling ---
async function startBatch() {
  if (state.job.status === "running") return;
  if (state.selectedIds.size === 0) return;

  const imageIds = Array.from(state.selectedIds);
  const detailers = collectDetailersConfig();

  try {
    state.job.status = "running";
    updateStartButton();
    setJobStatusLine("Starting batch…");

    const payload = {
      imageIds,
      detailers,
      // при желании можно сюда добавить hfToken: state.api.hfToken
    };

    const res = await apiPost("/api/process", payload);
    const jobId = res.jobId || res.id;
    if (!jobId) {
      throw new Error("No jobId returned from backend");
    }
    state.job.id = jobId;
    setJobStatusLine(`Running job ${jobId}`);

    startPollingJob(jobId);
  } catch (e) {
    console.error("startBatch error:", e);
    state.job.status = "error";
    setJobStatusLine(`Error: ${e.message}`);
    updateStartButton();
  }
}

function setJobStatusLine(text) {
  const line = qs("#job-status-line");
  if (line) line.textContent = text;
}

function startPollingJob(jobId) {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
  }
  state.pollTimer = setInterval(() => pollJobStatus(jobId), 4000);
  pollJobStatus(jobId);
}

async function pollJobStatus(jobId) {
  try {
    const data = await apiGet(`/api/job/${encodeURIComponent(jobId)}/status`);
    const status = data.status || "unknown";
    const progress = data.progress ?? null;

    state.job.status = status;
    state.job.progress = progress;

    const progStr = progress != null ? ` (${Math.round(progress * 100)}%)` : "";
    setJobStatusLine(`Job ${jobId}: ${status}${progStr}`);

    if (Array.isArray(data.processedImages)) {
      state.processedImages = data.processedImages;
      renderAfterGallery();
    }

    if (status === "done" || status === "failed" || status === "canceled") {
      if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
      }
      if (status === "done") {
        setJobStatusLine(`Job ${jobId}: done`);
      } else {
        setJobStatusLine(`Job ${jobId}: ${status}`);
      }
      state.job.id = null;
      state.job.status = status === "done" ? "idle" : "error";
      updateStartButton();
    }
  } catch (e) {
    console.error("pollJobStatus error:", e);
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    state.job.status = "error";
    setJobStatusLine(`Job ${jobId}: error (${e.message})`);
    updateStartButton();
  }
}

async function stopBatch() {
  if (!state.job.id) {
    setJobStatusLine("No active job to stop");
    return;
  }
  const jobId = state.job.id;
  try {
    await apiPost(`/api/job/${encodeURIComponent(jobId)}/stop`, {});
  } catch (e) {
    console.error("stopBatch error:", e);
  } finally {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    state.job.status = "idle";
    state.job.id = null;
    setJobStatusLine(`Job ${jobId}: stop requested`);
    updateStartButton();
  }
}

// --- UI wiring ---
function wireMainUI() {
  qs("#btn-load-images")?.addEventListener("click", async () => {
    try {
      setJobStatusLine("Loading images…");
      await loadImages();
    } catch (e) {
      console.error("loadImages error:", e);
      setJobStatusLine(`Error loading images: ${e.message}`);
    }
  });

  qs("#btn-select-all")?.addEventListener("click", selectAllImages);
  qs("#btn-clear-selection")?.addEventListener("click", clearSelection);
  qs("#btn-invert-selection")?.addEventListener("click", invertSelection);

  qs("#btn-start")?.addEventListener("click", startBatch);
  qs("#btn-stop")?.addEventListener("click", stopBatch);

  // простой аккордеон
  qsa(".accordion").forEach((acc) => {
    const headerBtn = acc.querySelector(".accordion-toggle");
    const body = acc.querySelector(".accordion-body");
    if (!headerBtn || !body) return;
    headerBtn.addEventListener("click", () => {
      const hidden = body.style.display === "none";
      body.style.display = hidden ? "block" : "none";
      headerBtn.textContent = hidden ? "▼" : "▲";
    });
    body.style.display = "block";
    headerBtn.textContent = "▼";
  });
}

// старт
document.addEventListener("DOMContentLoaded", () => {
  initStartup();
});
