const audioContext = new (window.AudioContext || window.webkitAudioContext)();
const panels = [...document.querySelectorAll(".audio-panel")];
const exportButton = document.querySelector("#exportReport");
const runButton = document.querySelector("#runSeparation");
const querySelect = document.querySelector("#targetQuery");
const sourceInput = document.querySelector("#sourceInput");
const sourceName = document.querySelector("[data-source-name]");
const comparisonGrid = document.querySelector(".comparison-grid");
const verdictPanel = document.querySelector("#verdictPanel");
const verdictBadge = document.querySelector("#verdictBadge");
const verdictTitle = document.querySelector("#verdictTitle");
const verdictSummary = document.querySelector("#verdictSummary");
const subjectFact = document.querySelector("#subjectFact");
const typeFact = document.querySelector("#typeFact");
const scoreFact = document.querySelector("#scoreFact");
const evidenceList = document.querySelector("#evidenceList");
const toast = document.querySelector("#toast");
const state = new Map();
let sourceFile = null;
let toastTimer;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

function analyzeBuffer(buffer) {
  const data = buffer.getChannelData(0);
  let sum = 0;
  let peak = 0;
  let crossings = 0;
  for (let i = 0; i < data.length; i++) {
    const value = data[i];
    sum += value * value;
    peak = Math.max(peak, Math.abs(value));
    if (i && (data[i - 1] >= 0) !== (value >= 0)) crossings++;
  }
  const rms = Math.sqrt(sum / Math.max(1, data.length));
  const frame = Math.max(1, Math.floor(buffer.sampleRate * .05));
  const levels = [];
  for (let offset = 0; offset + frame < data.length; offset += frame) {
    let energy = 0;
    for (let i = 0; i < frame; i++) energy += data[offset + i] ** 2;
    levels.push(Math.sqrt(energy / frame));
  }
  const average = levels.reduce((a, b) => a + b, 0) / Math.max(1, levels.length);
  const threshold = Math.max(.018, average * 1.35);
  let activeFrames = 0;
  let repetitions = 0;
  let wasActive = false;
  for (const level of levels) {
    const active = level > threshold;
    if (active) activeFrames++;
    if (active && !wasActive) repetitions++;
    wasActive = active;
  }
  return {
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
    rms,
    rmsDb: 20 * Math.log10(rms + 1e-9),
    peak,
    peakDb: 20 * Math.log10(peak + 1e-9),
    zcr: crossings / Math.max(1, data.length - 1),
    activeDuration: activeFrames * .05,
    repetitions,
  };
}

function updateParameters(panel, stats) {
  panel.querySelector("[data-param-duration]").textContent = `${stats.duration.toFixed(2)} s`;
  panel.querySelector("[data-param-rate]").textContent = `${(stats.sampleRate / 1000).toFixed(1)} kHz`;
  panel.querySelector("[data-param-rms]").textContent = `${stats.rmsDb.toFixed(1)} dBFS`;
  panel.querySelector("[data-param-peak]").textContent = `${stats.peakDb.toFixed(1)} dBFS`;
}

function renderVerdict() {
  const mix = state.get("mixture");
  const separated = state.get("separated");
  if (!mix || !separated) return;
  const query = querySelect.value.toLowerCase();
  const subject = query.includes("cat") ? "猫" : query.includes("dog") ? "犬" : "未确定";
  const stats = separated.stats;
  const sourceStats = mix.stats;
  const evidence = [];
  let verdict = "不确定";
  let score = 0;

  if (stats.peak < .02 || stats.rmsDb < -42 || stats.activeDuration < .45) {
    verdict = "不确定";
    score = Math.max(0, Math.min(49, Math.round((stats.activeDuration / .45) * 49)));
    evidence.push("分离结果能量较弱，无法可靠确认目标声音。");
    evidence.push(`有效发声时长约 ${stats.activeDuration.toFixed(2)} 秒。`);
  } else {
    const durationScore = Math.min(1, stats.activeDuration / Math.max(1.5, sourceStats.duration * .45));
    const repeatScore = Math.min(1, stats.repetitions / 3);
    const energyScore = Math.min(1, Math.max(0, (stats.rmsDb + 42) / 30));
    const textureScore = Math.min(1, stats.zcr / .35);
    score = Math.round((durationScore * .30 + repeatScore * .35 + energyScore * .20 + textureScore * .15) * 100);
    verdict = score >= 58 ? "异常候选" : score >= 38 ? "不确定" : "正常";
    evidence.push(`有效发声累计约 ${stats.activeDuration.toFixed(2)} 秒，共识别 ${stats.repetitions} 个能量事件。`);
    evidence.push(`分离结果 RMS ${stats.rmsDb.toFixed(1)} dBFS，峰值 ${stats.peakDb.toFixed(1)} dBFS。`);
    evidence.push(`过零率 ${(stats.zcr * 100).toFixed(1)}%，用于辅助判断声音尖锐与噪声特征。`);
    if (verdict === "异常候选") evidence.push("持续或重复模式超过当前初筛阈值，因此判为异常候选。");
    if (verdict === "正常") evidence.push("发声较短且重复程度较低，暂按正常声音处理。");
    if (verdict === "不确定") evidence.push("多项指标处于边界区域，需要人工复核。");
  }

  verdictBadge.textContent = verdict;
  verdictBadge.className = `verdict-badge ${verdict === "正常" ? "normal" : verdict === "异常候选" ? "abnormal" : "uncertain"}`;
  verdictTitle.textContent = verdict;
  verdictSummary.textContent = verdict === "异常候选"
    ? `检测到疑似${subject}异常叫声，建议保留原片段并人工复核。`
    : verdict === "正常"
      ? `未发现明显持续或重复的异常发声模式。`
      : "当前证据不足，系统不强行归为正常或异常。";
  subjectFact.textContent = subject;
  typeFact.textContent = verdict === "异常候选"
    ? (stats.repetitions >= 3 ? "持续或重复叫声" : "持续发声")
    : "—";
  scoreFact.textContent = `${score}%`;
  evidenceList.replaceChildren(...evidence.map(text => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));
}

function prepareCanvas(canvas, cssHeight) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(320, Math.round(canvas.getBoundingClientRect().width));
  const height = cssHeight || Math.round(canvas.getBoundingClientRect().height);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

function drawGrid(ctx, width, height, margin) {
  ctx.strokeStyle = "rgba(148,163,184,.12)";
  ctx.lineWidth = 1;
  for (let x = margin.left; x <= width - margin.right; x += (width - margin.left - margin.right) / 4) {
    ctx.beginPath(); ctx.moveTo(x, margin.top); ctx.lineTo(x, height - margin.bottom); ctx.stroke();
  }
  for (let y = margin.top; y <= height - margin.bottom; y += (height - margin.top - margin.bottom) / 3) {
    ctx.beginPath(); ctx.moveTo(margin.left, y); ctx.lineTo(width - margin.right, y); ctx.stroke();
  }
}

function renderWaveform(canvas, buffer, accent = "#22c55e") {
  const { ctx, width, height } = prepareCanvas(canvas, 170);
  const margin = { left: 54, right: 12, top: 12, bottom: 26 };
  ctx.fillStyle = "#0b0b16";
  ctx.fillRect(0, 0, width, height);
  drawGrid(ctx, width, height, margin);
  const data = buffer.getChannelData(0);
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const bucketSize = Math.max(1, Math.floor(data.length / plotW));
  const middle = margin.top + plotH / 2;

  const gradient = ctx.createLinearGradient(0, margin.top, 0, height - margin.bottom);
  gradient.addColorStop(0, "rgba(34,197,94,.9)");
  gradient.addColorStop(.5, "rgba(134,239,172,.95)");
  gradient.addColorStop(1, "rgba(34,197,94,.9)");
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < plotW; x++) {
    let min = 1, max = -1;
    const start = x * bucketSize;
    const end = Math.min(data.length, start + bucketSize);
    for (let i = start; i < end; i++) {
      const v = data[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const px = margin.left + x;
    const y1 = middle - max * plotH * .47;
    const y2 = middle - min * plotH * .47;
    ctx.moveTo(px, y1);
    ctx.lineTo(px, y2 || y1 + .5);
  }
  ctx.stroke();

  ctx.fillStyle = "#94a3b8";
  ctx.font = "11px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("+1", 10, margin.top + 8);
  ctx.fillText("0", 22, middle + 4);
  ctx.fillText("-1", 12, height - margin.bottom - 2);
  ctx.textAlign = "right";
  ctx.fillText(`${formatTime(buffer.duration)}`, width - margin.right, height - 7);
  ctx.textAlign = "left";
  ctx.fillText("0:00", margin.left, height - 7);
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(angle);
    const wlenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1, wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nextRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextRe;
      }
    }
  }
}

function magma(t) {
  const stops = [
    [0, 4, 16], [20, 14, 54], [65, 15, 91], [120, 28, 109],
    [180, 49, 95], [226, 83, 72], [247, 132, 55], [251, 188, 77], [252, 253, 191],
  ];
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  return stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
}

function renderSpectrogram(canvas, buffer) {
  const { ctx, width, height } = prepareCanvas(canvas, 230);
  const margin = { left: 54, right: 12, top: 12, bottom: 26 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const down = Math.max(1, Math.floor(buffer.sampleRate / 16000));
  const source = buffer.getChannelData(0);
  const samples = [];
  for (let i = 0; i < source.length; i += down) samples.push(source[i]);
  const sr = buffer.sampleRate / down;
  const fftSize = 1024;
  const hop = Math.max(128, Math.floor((samples.length - fftSize) / Math.max(1, plotW)));
  const rows = 160;
  const minHz = 50;
  const maxHz = Math.min(sr / 2, 12000);
  const powers = [];
  let globalMax = -Infinity;

  for (let offset = 0; offset + fftSize < samples.length; offset += hop) {
    const re = new Float32Array(fftSize);
    const im = new Float32Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      const hann = .5 - .5 * Math.cos((2 * Math.PI * i) / (fftSize - 1));
      re[i] = samples[offset + i] * hann;
    }
    fft(re, im);
    const column = new Float32Array(rows);
    for (let y = 0; y < rows; y++) {
      const hz = minHz * Math.pow(maxHz / minHz, (rows - 1 - y) / (rows - 1));
      const binPos = hz / (sr / fftSize);
      const bin0 = Math.floor(binPos);
      const frac = binPos - bin0;
      const mag0 = Math.hypot(re[bin0] || 0, im[bin0] || 0);
      const mag1 = Math.hypot(re[bin0 + 1] || 0, im[bin0 + 1] || 0);
      const value = Math.log1p(mag0 * (1 - frac) + mag1 * frac);
      column[y] = value;
      if (value > globalMax) globalMax = value;
    }
    powers.push(column);
  }

  const image = ctx.createImageData(Math.max(1, powers.length), rows);
  for (let x = 0; x < powers.length; x++) {
    for (let y = 0; y < rows; y++) {
      const [r, g, b] = magma(powers[x][y] / (globalMax || 1));
      const p = (y * powers.length + x) * 4;
      image.data[p] = r; image.data[p + 1] = g; image.data[p + 2] = b; image.data[p + 3] = 255;
    }
  }
  const off = document.createElement("canvas");
  off.width = image.width; off.height = rows;
  off.getContext("2d").putImageData(image, 0, 0);
  ctx.fillStyle = "#0b0b16"; ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, margin.left, margin.top, plotW, plotH);
  drawGrid(ctx, width, height, margin);
  ctx.fillStyle = "#94a3b8"; ctx.font = "11px -apple-system, BlinkMacSystemFont, sans-serif";
  const labels = [50, 500, 2000, 8000, 12000, 24000].filter(
    (hz, index, list) => hz <= maxHz && list.indexOf(hz) === index
  );
  labels.forEach((hz, i) => {
    const y = margin.top + plotH - (i / (labels.length - 1)) * plotH;
    ctx.fillText(hz >= 1000 ? `${(hz / 1000).toFixed(0)}k` : `${Math.round(hz)}`, 7, y + 4);
  });
  ctx.textAlign = "right"; ctx.fillText(formatTime(buffer.duration), width - margin.right, height - 7);
  ctx.textAlign = "left"; ctx.fillText("0:00", margin.left, height - 7);
}

function getPanelData(panel) {
  return [...panel.querySelectorAll("[data-wave],[data-spectrogram]")];
}

async function decodeFile(arrayBuffer) {
  return new Promise((resolve, reject) => {
    audioContext.decodeAudioData(arrayBuffer.slice(0), resolve, reject);
  });
}

async function updatePanel(panel, inputSource, filename) {
  const stateEl = panel.querySelector("[data-state]");
  const filenameEl = panel.querySelector("[data-filename]");
  const metaEl = panel.querySelector("[data-meta]");
  const player = panel.querySelector("[data-player]");
  const wave = panel.querySelector("[data-wave]");
  const spectrogram = panel.querySelector("[data-spectrogram]");
  stateEl.textContent = "解析中"; stateEl.className = "load-state";
  try {
    const arrayBuffer = inputSource instanceof ArrayBuffer
      ? inputSource
      : await (await fetch(inputSource)).arrayBuffer();
    const audioBuffer = await decodeFile(arrayBuffer);
    const stats = analyzeBuffer(audioBuffer);
    renderWaveform(wave, audioBuffer);
    renderSpectrogram(spectrogram, audioBuffer);
    const blob = new Blob([arrayBuffer], { type: "audio/wav" });
    if (player.src) URL.revokeObjectURL(player.src);
    player.src = URL.createObjectURL(blob);
    filenameEl.textContent = filename;
    metaEl.textContent = `${formatTime(audioBuffer.duration)} · ${Math.round(audioBuffer.sampleRate / 1000)} kHz · ${audioBuffer.numberOfChannels}ch`;
    updateParameters(panel, stats);
    stateEl.textContent = "已生成"; stateEl.className = "load-state ready";
    state.set(panel.dataset.panel, { audioBuffer, filename, stats, arrayBuffer });
    if (panel.dataset.panel === "mixture") runButton.disabled = false;
  } catch (error) {
    console.error(error);
    stateEl.textContent = "无法解析"; stateEl.className = "load-state error";
    showToast("音频解析失败，请尝试 WAV 或 MP3 格式。");
  }
  exportButton.disabled = !(state.has("mixture") && state.has("separated"));
  renderVerdict();
}

sourceInput.addEventListener("change", () => {
  sourceFile = sourceInput.files?.[0] || null;
  if (!sourceFile) return;
  sourceName.textContent = sourceFile.name;
  state.clear();
  comparisonGrid.hidden = true;
  verdictPanel.hidden = true;
  exportButton.hidden = true;
  exportButton.disabled = true;
  runButton.disabled = false;
  showToast("文件已选择，请点击“分离并分析”。");
});

querySelect.addEventListener("change", renderVerdict);

runButton.addEventListener("click", async () => {
  if (!sourceFile) return showToast("请先选择音频或视频文件。");
  if (location.protocol === "file:") {
    return showToast("请通过 http://127.0.0.1:8768 访问，不能直接双击 HTML。");
  }
  const query = querySelect.value;
  runButton.disabled = true;
  runButton.setAttribute("aria-busy", "true");
  const original = runButton.innerHTML;
  runButton.textContent = "分离并分析中…";
  try {
    const form = new FormData();
    form.append("file", sourceFile, sourceFile.name || "mixture");
    form.append("query", query);
    const response = await fetch("/api/separate", { method: "POST", body: form });
    if (!response.ok) throw new Error(`AudioSep API ${response.status}`);
    const result = await response.json();
    await updatePanel(panels[0], result.mixture_url, `original_${sourceFile.name.replace(/\.[^.]+$/, "")}.wav`);
    await updatePanel(panels[1], result.target_url, `audiosep_${query.replaceAll(" ", "_")}.wav`);
    comparisonGrid.hidden = false;
    verdictPanel.hidden = false;
    exportButton.hidden = false;
    showToast("AudioSep 分离完成，分析结果已生成。");
  } catch (error) {
    console.error(error);
    showToast("处理失败，请确认文件可播放且本地服务正在运行。");
  } finally {
    runButton.innerHTML = original;
    runButton.removeAttribute("aria-busy");
    runButton.disabled = !sourceFile;
  }
});

exportButton.addEventListener("click", () => {
  const columns = [...document.querySelectorAll(".audio-panel")];
  const out = document.createElement("canvas");
  out.width = 2200; out.height = 1700;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#0f0f23"; ctx.fillRect(0, 0, out.width, out.height);
  ctx.fillStyle = "#f8fafc"; ctx.font = "700 44px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("Audio Visual Lab · Waveform & Spectrogram", 80, 88);
  ctx.fillStyle = "#86efac"; ctx.font = "600 20px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("Uploaded audio analysis · generated locally in browser", 80, 126);
  columns.forEach((panel, col) => {
    const x = 80 + col * 1040;
    const title = panel.querySelector("h2").textContent;
    ctx.fillStyle = "#f8fafc"; ctx.font = "700 28px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(title, x, 195);
    [panel.querySelector("[data-wave]"), panel.querySelector("[data-spectrogram]")].forEach((canvas, row) => {
      const y = 230 + row * 660;
      ctx.drawImage(canvas, x, y, 920, row === 0 ? 250 : 360);
    });
  });
  ctx.fillStyle = "#86efac";
  ctx.font = "700 24px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(`Screening: ${verdictBadge.textContent} · Evidence score: ${scoreFact.textContent}`, 80, 1628);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "16px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(`${subjectFact.textContent} · ${typeFact.textContent}`, 80, 1660);
  const link = document.createElement("a");
  link.download = "audio_waveform_spectrogram_comparison.png";
  link.href = out.toDataURL("image/png");
  link.click();
  showToast("对比图已导出");
});

window.addEventListener("resize", () => {
  clearTimeout(window.__chartResize);
  window.__chartResize = setTimeout(() => {
    for (const entry of state.values()) {
      const panel = [...panels].find(p => state.get(p.dataset.panel) === entry);
      if (panel) {
        renderWaveform(panel.querySelector("[data-wave]"), entry.audioBuffer);
        renderSpectrogram(panel.querySelector("[data-spectrogram]"), entry.audioBuffer);
      }
    }
  }, 160);
});
