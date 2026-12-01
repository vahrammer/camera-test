'use strict';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Пресеты ограничений getUserMedia. Каждый меняет угол обзора по-своему.
// ---------------------------------------------------------------------------
const PRESETS = [
  {
    id: 'bare',
    title: 'video:true',
    hint: 'Как в большинстве приложений по умолчанию',
    video: true,
  },
  {
    id: 'env-ideal',
    title: 'environment (ideal)',
    hint: 'Задняя камера, если есть',
    video: { facingMode: { ideal: 'environment' } },
  },
  {
    id: 'env-exact',
    title: 'environment (exact)',
    hint: 'Строго задняя; если нет — ошибка',
    video: { facingMode: { exact: 'environment' } },
  },
  {
    id: 'qvga',
    title: '640×480',
    hint: 'Низкое разрешение → частый источник кропа/зума',
    video: { width: { ideal: 640 }, height: { ideal: 480 } },
  },
  {
    id: 'hd',
    title: '1280×720',
    video: { width: { ideal: 1280 }, height: { ideal: 720 } },
  },
  {
    id: 'fhd',
    title: '1920×1080',
    video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
  },
  {
    id: 'uhd',
    title: '3840×2160',
    hint: '4K — обычно самый широкий нативный угол',
    video: { width: { ideal: 3840 }, height: { ideal: 2160 } },
  },
  {
    id: 'resize-none',
    title: '1080p resizeMode:none',
    hint: 'Не давать браузеру ресемплить/кропать',
    video: { width: { ideal: 1920 }, height: { ideal: 1080 }, resizeMode: 'none' },
  },
  {
    id: 'zoom1',
    title: '1080p zoom:1',
    hint: 'Явно попросить минимальный зум',
    video: { width: { ideal: 1920 }, height: { ideal: 1080 }, zoom: { ideal: 1 } },
  },
];

const SETTINGS_LABELS = {
  width: 'Ширина, px',
  height: 'Высота, px',
  aspectRatio: 'Соотношение',
  frameRate: 'Кадров/с',
  facingMode: 'Направление',
  deviceId: 'deviceId',
  groupId: 'groupId',
  zoom: 'Zoom',
  resizeMode: 'resizeMode',
  focusMode: 'focusMode',
  focusDistance: 'focusDistance',
  exposureMode: 'exposureMode',
  whiteBalanceMode: 'whiteBalanceMode',
  torch: 'Вспышка',
  latency: 'latency',
  displaySurface: 'displaySurface',
};

const CAPS_LABELS = {
  zoom: 'Zoom (диапазон)',
  width: 'Ширина (макс)',
  height: 'Высота (макс)',
  aspectRatio: 'Соотношение',
  frameRate: 'Кадров/с',
  facingMode: 'Направления',
  focusMode: 'focusMode',
  exposureMode: 'exposureMode',
  whiteBalanceMode: 'whiteBalanceMode',
  torch: 'Вспышка',
  resizeMode: 'resizeMode',
};

const state = {
  devices: [],
  stream: null,
  presetId: 'fhd',
  deviceId: '',
  last: { settings: {}, capabilities: {}, constraints: {} },
  snapshots: [],
  scan: [],
  log: [],
  busy: false,
  scanCancelled: false,
};

// ---------------------------------------------------------------------------
// Утилиты
// ---------------------------------------------------------------------------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'title') node.title = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

function fmt(v, depth = 0) {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'boolean') return v ? 'да' : 'нет';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  if (Array.isArray(v)) return v.length ? v.map((x) => fmt(x)).join(', ') : '—';
  if (typeof v === 'object') {
    if (('min' in v) || ('max' in v) || ('ideal' in v)) {
      const lo = v.min ?? v.ideal ?? '?';
      const hi = v.max ?? v.ideal ?? '?';
      const step = v.step != null ? `, шаг ${fmt(v.step)}` : '';
      return `${fmt(lo)} … ${fmt(hi)}${step}`;
    }
    if (depth > 1) return '{…}';
    return Object.entries(v).map(([k, val]) => `${k}: ${fmt(val, depth + 1)}`).join('; ');
  }
  return String(v);
}

const short = (s) => (s ? s.slice(0, 10) + '…' : '—');

function withTimeout(promise, ms, onLate) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      reject(new Error('таймаут'));
      promise.then((s) => onLate && onLate(s)).catch(() => {});
    }, ms);
    promise.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

function log(msg, data) {
  const entry = { t: new Date().toISOString(), msg, data };
  state.log.push(entry);
  if (state.log.length > 500) state.log.shift();
  renderLog();
}

function renderLog() {
  const node = $('log');
  if (!node) return;
  node.textContent = state.log
    .slice(-150)
    .map((e) => `${e.t.slice(11, 19)}  ${e.msg}${e.data ? '  ' + safeString(e.data) : ''}`)
    .join('\n');
}

function safeString(v) {
  try { return JSON.stringify(v); } catch { return String(v); }
}

function setStatus(text) { $('status-line').textContent = text; }

function setStreaming(on) {
  $('btn-stop').disabled = !on;
  $('btn-snapshot').disabled = !on;
  if (!on) {
    $('preview-badge').textContent = 'нет потока';
    $('zoom-value').textContent = '—';
  }
}

// ---------------------------------------------------------------------------
// Устройства
// ---------------------------------------------------------------------------
async function listDevices(withPermission = false) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('navigator.mediaDevices недоступен — нужен HTTPS или localhost');
  }
  if (withPermission) {
    const s = await navigator.mediaDevices.getUserMedia({ video: true });
    s.getTracks().forEach((t) => t.stop());
  }
  state.devices = await navigator.mediaDevices.enumerateDevices();
  renderDevices();
  log(`Устройства: ${state.devices.filter((d) => d.kind === 'videoinput').length} камер`, null);
}

function renderDevices() {
  const vids = state.devices.filter((d) => d.kind === 'videoinput');
  const auds = state.devices.filter((d) => d.kind === 'audioinput');
  $('device-count').textContent = `камер: ${vids.length} · аудио: ${auds.length}`;

  const select = $('device-select');
  select.textContent = '';
  select.append(el('option', { value: '' }, '— любая камера —'));
  vids.forEach((d, i) => {
    select.append(el('option', { value: d.deviceId }, `${i + 1}. ${d.label || 'Камера без имени'}`));
  });
  select.value = state.deviceId;
  if (select.value !== state.deviceId) state.deviceId = '';

  const list = $('device-list');
  list.textContent = '';
  if (!vids.length && !auds.length) {
    list.append(el('p', { class: 'muted' }, 'Пока пусто. Нажми «Разрешить камеру».'));
    return;
  }
  for (const d of state.devices) {
    if (d.kind === 'videoinput') {
      list.append(el('div', { class: 'device' },
        el('div', {},
          el('div', { class: 'device-label' }, d.label || '(нет имени — нет разрешения)'),
          el('div', { class: 'device-id', title: d.deviceId },
            `videoinput · id=${short(d.deviceId)} · group=${short(d.groupId)}`),
        ),
        el('button', { class: 'btn small', type: 'button', onclick: () => start(state.presetId, d.deviceId) }, 'Открыть'),
      ));
    } else {
      list.append(el('div', { class: 'device' },
        el('div', {},
          el('div', { class: 'device-label' }, d.label || '(нет имени)'),
          el('div', { class: 'device-id', title: d.deviceId }, `audioinput · id=${short(d.deviceId)}`),
        ),
      ));
    }
  }
}

function deviceLabelFor(deviceId) {
  const d = state.devices.find((x) => x.deviceId === deviceId);
  return d ? (d.label || 'Камера без имени') : '—';
}

// ---------------------------------------------------------------------------
// Пресеты
// ---------------------------------------------------------------------------
function renderPresets() {
  const box = $('presets');
  box.textContent = '';
  for (const p of PRESETS) {
    box.append(el('button', {
      class: 'chip' + (state.presetId === p.id ? ' active' : ''),
      type: 'button',
      title: p.hint || p.title,
      onclick: () => start(p.id, state.deviceId),
    }, p.title));
  }
}

// ---------------------------------------------------------------------------
// Запуск / остановка потока
// ---------------------------------------------------------------------------
async function start(presetId, deviceId) {
  const preset = PRESETS.find((p) => p.id === presetId) || PRESETS[0];
  if (deviceId !== undefined) state.deviceId = deviceId || '';
  state.presetId = preset.id;
  renderPresets();
  renderDevices();

  let v = preset.video;
  if (state.deviceId) {
    v = v === true
      ? { deviceId: { exact: state.deviceId } }
      : { ...v, deviceId: { exact: state.deviceId } };
  }
  const constraints = { video: v, audio: false };

  hideError();
  setStatus('Запрашиваю камеру…');
  stopStream(true);

  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    state.stream = stream;
    const video = $('preview');
    video.srcObject = stream;
    await video.play().catch(() => {});
    await waitVideoReady(video);
    bindClones(stream);

    const track = stream.getVideoTracks()[0];
    track.addEventListener('ended', () => {
      log('Поток завершён (ended)');
      setStreaming(false);
    });

    refreshTrack();
    setStreaming(true);
    const d = state.deviceId ? ' · выбранная камера' : '';
    setStatus(`Поток: ${preset.title}${d}`);
    log('Поток открыт', { preset: preset.id, settings: state.last.settings });
  } catch (err) {
    showError(err, constraints);
    setStatus('Ошибка запуска');
  }
}

function stopStream(silent = false) {
  if (state.stream) {
    state.stream.getTracks().forEach((t) => t.stop());
    state.stream = null;
  }
  for (const id of ['preview', 'tile-contain', 'tile-cover-square', 'tile-cover-portrait']) {
    const v = $(id);
    if (v) { v.pause(); v.srcObject = null; }
  }
  if (!silent) {
    setStreaming(false);
    setStatus('Поток остановлен');
    renderZoom();
  }
}

function waitVideoReady(video) {
  return new Promise((resolve) => {
    if (video.videoWidth > 0 && video.readyState >= 2) return resolve();
    let done = false;
    const finish = () => { if (!done) { done = true; cleanup(); resolve(); } };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('loadedmetadata', finish);
      video.removeEventListener('resize', finish);
    };
    const timer = setTimeout(finish, 6000);
    video.addEventListener('loadedmetadata', finish);
    video.addEventListener('resize', finish);
  });
}

function bindClones(stream) {
  for (const id of ['tile-contain', 'tile-cover-square', 'tile-cover-portrait']) {
    const v = $(id);
    v.srcObject = stream;
    v.play().catch(() => {});
  }
}

function refreshTrack() {
  const track = state.stream && state.stream.getVideoTracks()[0];
  if (!track) return;
  let capabilities = {};
  try { capabilities = track.getCapabilities ? track.getCapabilities() : {}; } catch (e) {
    log('getCapabilities недоступен', String(e));
  }
  const settings = track.getSettings ? track.getSettings() : {};
  const constraints = track.getConstraints ? track.getConstraints() : {};
  const video = $('preview');
  state.last = {
    settings,
    capabilities,
    constraints,
    actual: { width: video.videoWidth, height: video.videoHeight },
  };

  const s = { ...settings, 'кадр (video)': `${video.videoWidth}×${video.videoHeight}` };
  renderKV($('settings-body'), s, { ...SETTINGS_LABELS, 'кадр (video)': 'Кадр (video)' });
  renderKV($('caps-body'), capabilities, CAPS_LABELS);
  $('constraints-pre').textContent = JSON.stringify(constraints, null, 2);

  $('preview-badge').textContent =
    `${video.videoWidth}×${video.videoHeight}` +
    (settings.frameRate ? ` @${settings.frameRate}fps` : '') +
    (settings.facingMode ? ` · ${settings.facingMode}` : '') +
    (settings.zoom != null ? ` · zoom ${settings.zoom}` : '');

  renderZoom();
  checkZoomWarning();
}

function renderKV(tbody, obj, labels) {
  tbody.textContent = '';
  const keys = Object.keys(obj || {});
  const ordered = [
    ...Object.keys(labels).filter((k) => keys.includes(k)),
    ...keys.filter((k) => !(k in labels)).sort(),
  ];
  for (const k of ordered) {
    tbody.append(el('tr', {},
      el('th', { text: labels[k] || k }),
      el('td', { text: fmt(obj[k]) }),
    ));
  }
  if (!ordered.length) {
    tbody.append(el('tr', {}, el('td', { colspan: '2', class: 'muted' }, 'нет данных')));
  }
}

// ---------------------------------------------------------------------------
// Zoom
// ---------------------------------------------------------------------------
let zoomTimer = null;

function renderZoom() {
  const panel = $('zoom-panel');
  const range = $('zoom-range');
  const out = $('zoom-value');
  const note = $('zoom-note');
  const reset = $('zoom-reset');
  const caps = state.last.capabilities || {};
  const settings = state.last.settings || {};
  const z = caps.zoom;

  if (!z || z.max === undefined || z.min === undefined || z.max <= z.min) {
    panel.style.display = '';
    range.disabled = true;
    reset.disabled = true;
    out.textContent = '—';
    note.textContent = 'Эта камера не сообщает о поддержке zoom в браузере — зум, скорее всего, аппаратный или это кроп.';
    return;
  }

  range.disabled = !state.stream;
  reset.disabled = !state.stream;
  range.min = z.min;
  range.max = z.max;
  range.step = z.step || 0.1;
  range.value = settings.zoom ?? z.min;
  out.textContent = String(range.value);
  note.textContent = `диапазон ${z.min} … ${z.max} (шаг ${z.step ?? 0.1}); 1 = обычно самый широкий угол`;
}

async function applyZoom(value) {
  const track = state.stream && state.stream.getVideoTracks()[0];
  if (!track) return;
  const c = Number(value);
  try {
    await track.applyConstraints({ zoom: c });
    log('zoom применён (basic)', { zoom: c });
  } catch (e1) {
    try {
      await track.applyConstraints({ advanced: [{ zoom: c }] });
      log('zoom применён (advanced)', { zoom: c });
    } catch (e2) {
      log('zoom не применился', { basic: String(e1), advanced: String(e2) });
    }
  }
  refreshTrack();
}

function scheduleZoom(value) {
  $('zoom-value').textContent = value;
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => applyZoom(value), 150);
}

function checkZoomWarning() {
  const box = $('zoom-warning');
  const caps = state.last.capabilities || {};
  const settings = state.last.settings || {};
  const z = caps.zoom;
  if (z && settings.zoom != null && settings.zoom > z.min + (z.step || 0.1) / 2) {
    box.hidden = false;
    box.textContent = `Внимание: камера сейчас в зуме ${settings.zoom}, а минимум — ${z.min}. Нажми «Сбросить на минимум».`;
  } else {
    box.hidden = true;
  }
}

// ---------------------------------------------------------------------------
// Снимки
// ---------------------------------------------------------------------------
function takeSnapshot(label) {
  const video = $('preview');
  if (!state.stream || !video.videoWidth) { setStatus('Нет кадра для снимка'); return; }
  const scale = Math.min(1, 720 / video.videoWidth);
  const w = Math.max(1, Math.round(video.videoWidth * scale));
  const h = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(video, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);

  const s = state.last.settings || {};
  const preset = PRESETS.find((p) => p.id === state.presetId);
  const item = {
    id: (crypto.randomUUID && crypto.randomUUID()) || String(Date.now() + Math.random()),
    label: label || `${preset ? preset.title : 'снимок'}${state.deviceId ? ' · выбранная' : ''}`,
    dataUrl,
    width: video.videoWidth,
    height: video.videoHeight,
    settings: { ...s },
    presetId: state.presetId,
    deviceLabel: deviceLabelFor(s.deviceId),
    at: new Date().toISOString(),
  };
  state.snapshots.push(item);
  renderGallery();
  log('Снимок', { label: item.label, size: `${item.width}×${item.height}`, zoom: s.zoom });
}

function renderGallery() {
  const box = $('gallery');
  box.textContent = '';
  if (!state.snapshots.length) {
    box.append(el('p', { class: 'muted' }, 'Снимков пока нет. Открой поток и жми «Снять кадр».'));
    return;
  }
  for (const s of state.snapshots) {
    box.append(el('div', { class: 'snap-card' },
      el('img', { src: s.dataUrl, alt: s.label }),
      el('div', { class: 'body' },
        el('div', { class: 'snap-label' }, s.label),
        el('div', { class: 'snap-meta' },
          `${s.width}×${s.height}` +
          (s.settings.facingMode ? ` · ${s.settings.facingMode}` : '') +
          (s.settings.zoom != null ? ` · zoom ${s.settings.zoom}` : '') +
          `\n${s.deviceLabel}`),
        el('button', { class: 'btn small', type: 'button', onclick: () => removeSnapshot(s.id) }, 'Удалить'),
      ),
    ));
  }
}

function removeSnapshot(id) {
  state.snapshots = state.snapshots.filter((s) => s.id !== id);
  renderGallery();
}

// ---------------------------------------------------------------------------
// Скан всех камер
// ---------------------------------------------------------------------------
async function grabFrame(stream) {
  const v = document.createElement('video');
  v.muted = true; v.autoplay = true; v.playsInline = true;
  v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0';
  document.body.append(v);
  try {
    v.srcObject = stream;
    await v.play().catch(() => {});
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('кадр не появился за 6 с')), 6000);
      const ok = () => { clearTimeout(t); resolve(); };
      if (v.videoWidth) return ok();
      v.addEventListener('loadedmetadata', ok, { once: true });
      v.addEventListener('resize', ok, { once: true });
    });
    await sleep(300);
    const W = v.videoWidth, H = v.videoHeight;
    if (!W || !H) throw new Error('нулевой кадр');
    const scale = Math.min(1, 640 / W);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(W * scale));
    c.height = Math.max(1, Math.round(H * scale));
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return { width: W, height: H, dataUrl: c.toDataURL('image/jpeg', 0.8) };
  } finally {
    v.srcObject = null;
    v.remove();
  }
}

async function scanCameras() {
  if (state.busy) return;
  state.busy = true;
  state.scanCancelled = false;
  state.scan = [];
  $('btn-scan').disabled = true;
  $('btn-cancel-scan').hidden = false;
  renderScan();
  try {
    if (!state.devices.some((d) => d.kind === 'videoinput')) await listDevices(true);
    const vids = state.devices.filter((d) => d.kind === 'videoinput');
    if (!vids.length) throw new Error('Не вижу ни одной камеры');
    stopStream(true);

    for (let i = 0; i < vids.length; i++) {
      if (state.scanCancelled) { log('Скан отменён'); break; }
      const d = vids[i];
      $('scan-status').textContent = `Проверяю ${i + 1}/${vids.length}: ${d.label || 'без имени'}…`;
      const result = { index: i, label: d.label, deviceId: d.deviceId, groupId: d.groupId };
      try {
        const stream = await withTimeout(
          navigator.mediaDevices.getUserMedia({
            video: { deviceId: { exact: d.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: false,
          }),
          12000,
          (late) => late.getTracks().forEach((t) => t.stop()),
        );
        const track = stream.getVideoTracks()[0];
        let caps = {};
        try { caps = track.getCapabilities ? track.getCapabilities() : {}; } catch {}
        const frame = await grabFrame(stream);
        result.settings = track.getSettings ? track.getSettings() : {};
        result.capabilities = caps;
        result.width = frame.width;
        result.height = frame.height;
        result.dataUrl = frame.dataUrl;
        stream.getTracks().forEach((t) => t.stop());
      } catch (e) {
        result.error = String(e && e.name ? `${e.name}: ${e.message}` : e);
      }
      state.scan.push(result);
      renderScan();
      await sleep(120);
    }
    $('scan-status').textContent = state.scanCancelled
      ? `Остановлено после ${state.scan.length} камер`
      : `Готово: ${state.scan.length} камер(ы)`;
  } catch (e) {
    log('Скан не удался', String(e));
    $('scan-status').textContent = 'Ошибка: ' + e.message;
  } finally {
    state.busy = false;
    $('btn-scan').disabled = false;
    $('btn-cancel-scan').hidden = true;
  }
}

function renderScan() {
  const box = $('scan-results');
  box.textContent = '';
  if (!state.scan.length) return;
  for (const r of state.scan) {
    const body = [];
    if (r.error) {
      body.push(el('p', { class: 'snap-meta' }, 'ОШИБКА: ' + r.error));
    } else {
      body.push(
        el('dl', {},
          el('dt', { text: 'Кадр' }), el('dd', { text: `${r.width}×${r.height}` }),
          el('dt', { text: 'settings.zoom' }), el('dd', { text: fmt(r.settings.zoom) }),
          el('dt', { text: 'facingMode' }), el('dd', { text: fmt(r.settings.facingMode) }),
          el('dt', { text: 'zoom capabilities' }), el('dd', { text: fmt(r.capabilities.zoom) }),
          el('dt', { text: 'deviceId' }), el('dd', { text: short(r.deviceId), title: r.deviceId }),
        ),
      );
    }
    box.append(el('div', { class: 'scan-card' + (r.error ? ' error' : '') },
      r.dataUrl ? el('img', { src: r.dataUrl, alt: r.label || 'камера' }) : null,
      el('div', { class: 'body' },
        el('h3', { text: `${r.index + 1}. ${r.label || 'Камера без имени'}` }),
        ...body,
        el('button', { class: 'btn small', type: 'button', onclick: () => start(state.presetId, r.deviceId) }, 'Открыть эту камеру'),
      ),
    ));
  }
}

// ---------------------------------------------------------------------------
// Отчёт
// ---------------------------------------------------------------------------
function buildReport() {
  return {
    app: 'camera-zoom-lab',
    version: 1,
    generatedAt: new Date().toISOString(),
    page: location.href,
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    isSecureContext: window.isSecureContext,
    supportedConstraints: navigator.mediaDevices?.getSupportedConstraints
      ? navigator.mediaDevices.getSupportedConstraints()
      : null,
    devices: state.devices.map((d) => ({ kind: d.kind, label: d.label, deviceId: d.deviceId, groupId: d.groupId })),
    presetId: state.presetId,
    last: state.last,
    snapshots: state.snapshots.map((s) => ({ ...s, id: undefined })),
    scan: state.scan.map((r) => ({ ...r, dataUrl: undefined })),
    log: state.log.slice(-120),
  };
}

function textReport() {
  const r = buildReport();
  const L = [];
  L.push('=== Camera Lab отчёт ===');
  L.push(`Дата: ${r.generatedAt}`);
  L.push(`URL: ${r.page}`);
  L.push(`UA: ${r.userAgent}`);
  L.push(`Secure context: ${r.isSecureContext}`);
  const vids = r.devices.filter((d) => d.kind === 'videoinput');
  L.push(`Камер: ${vids.length}`);
  vids.forEach((d, i) => L.push(`  ${i + 1}. ${d.label || '(без имени)'} | id=${d.deviceId} | group=${d.groupId}`));
  const s = r.last.settings || {};
  const c = r.last.capabilities || {};
  L.push('Последний поток:');
  L.push(`  пресет: ${r.presetId}`);
  L.push(`  кадр: ${s.width}×${s.height} @${s.frameRate ?? '?'}fps, facing=${s.facingMode ?? '?'}, zoom=${s.zoom ?? '—'}`);
  L.push(`  zoom capability: ${fmt(c.zoom)}`);
  L.push(`  width.max=${c.width?.max ?? '—'}, height.max=${c.height?.max ?? '—'}`);
  L.push(`  управление зумом: ${c.zoom ? 'есть' : 'нет (аппаратный зум или кроп)'}`);
  L.push(`Снимков: ${r.snapshots.length}`);
  if (r.scan.length) {
    L.push('Скан камер:');
    for (const x of r.scan) {
      L.push(`  ${x.index + 1}. ${x.label || '(без имени)'} → ${x.error ? 'ОШИБКА ' + x.error : `${x.width}×${x.height}, zoom=${x.settings?.zoom ?? '—'}, facing=${x.settings?.facingMode ?? '?'}, zoomCaps=${fmt(x.capabilities?.zoom)}`}`);
    }
  }
  return L.join('\n');
}

function downloadReport() {
  const blob = new Blob([JSON.stringify(buildReport(), null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `camera-report-${Date.now()}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function copyTextReport() {
  const text = textReport();
  try {
    await navigator.clipboard.writeText(text);
    setStatus('Текстовый отчёт скопирован');
  } catch {
    const ta = el('textarea', { value: text });
    ta.style.cssText = 'position:fixed;left:-9999px';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    setStatus('Текстовый отчёт скопирован (fallback)');
  }
  log('Отчёт скопирован');
}

// ---------------------------------------------------------------------------
// Ошибки
// ---------------------------------------------------------------------------
function showError(err, constraints) {
  const box = $('error');
  const name = err && err.name ? err.name : 'Error';
  const msg = err && err.message ? err.message : String(err);
  $('error-title').textContent = name;
  $('error-text').textContent = msg;
  $('error-hint').textContent = hintForError(name, err) + '\nЗапрошенные ограничения: ' + safeString(constraints);
  box.hidden = false;
}

function hintForError(name, err) {
  switch (name) {
    case 'NotAllowedError':
      return 'Доступ запрещён. Разреши камеру в настройках сайта/браузера и повтори.';
    case 'NotFoundError':
      return 'Камера не найдена. Проверь, что она есть и не занята.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Камера занята другим приложением или вкладкой. Закрой их.';
    case 'OverconstrainedError':
      return `Ограничение не поддерживается (constraint: ${err && err.constraint}). Попробуй другой пресет.`;
    case 'SecurityError':
      return 'Нужен HTTPS или localhost.';
    default:
      return '';
  }
}

function hideError() { $('error').hidden = true; }

// ---------------------------------------------------------------------------
// Инициализация
// ---------------------------------------------------------------------------
function updatePermission() {
  if (!navigator.permissions?.query) { $('perm-status').textContent = 'Разрешение: ?'; return; }
  navigator.permissions.query({ name: 'camera' }).then((p) => {
    $('perm-status').textContent = `Разрешение: ${p.state}`;
    p.onchange = () => { $('perm-status').textContent = `Разрешение: ${p.state}`; };
  }).catch(() => { $('perm-status').textContent = 'Разрешение: ?'; });
}

function init() {
  renderPresets();
  renderKV($('settings-body'), {}, SETTINGS_LABELS);
  renderKV($('caps-body'), {}, CAPS_LABELS);
  $('constraints-pre').textContent = '—';
  renderZoom();
  renderGallery();
  renderScan();
  updatePermission();

  $('ua').textContent = navigator.userAgent;
  $('secure').textContent = window.isSecureContext ? 'да (HTTPS / localhost)' : 'НЕТ — камера недоступна';

  const supported = navigator.mediaDevices?.getSupportedConstraints
    ? navigator.mediaDevices.getSupportedConstraints()
    : {};
  $('apis').textContent = navigator.mediaDevices
    ? `getUserMedia: ${!!navigator.mediaDevices.getUserMedia}, enumerateDevices: ${!!navigator.mediaDevices.enumerateDevices}, zoom: ${!!supported.zoom}, resizeMode: ${!!supported.resizeMode}`
    : 'navigator.mediaDevices отсутствует';

  if (!window.isSecureContext) $('insecure').hidden = false;
  if (!navigator.mediaDevices?.getUserMedia) {
    showError({ name: 'SecurityError', message: 'navigator.mediaDevices.getUserMedia недоступен' }, {});
  }

  $('btn-enable').addEventListener('click', async () => {
    try {
      setStatus('Запрашиваю разрешение…');
      await listDevices(true);
      await start('fhd', state.deviceId);
    } catch (e) {
      showError(e, { video: true });
      setStatus('Не удалось получить доступ');
    }
  });
  $('btn-refresh').addEventListener('click', () => listDevices(false).catch((e) => showError(e, {})));
  $('btn-stop').addEventListener('click', () => stopStream());
  $('btn-snapshot').addEventListener('click', () => {
    const preset = PRESETS.find((p) => p.id === state.presetId);
    takeSnapshot(preset ? preset.title : undefined);
  });
  $('btn-scan').addEventListener('click', scanCameras);
  $('btn-cancel-scan').addEventListener('click', () => { state.scanCancelled = true; });
  $('btn-report-json').addEventListener('click', downloadReport);
  $('btn-report-text').addEventListener('click', copyTextReport);
  $('btn-clear-gallery').addEventListener('click', () => { state.snapshots = []; renderGallery(); });

  $('device-select').addEventListener('change', (e) => {
    state.deviceId = e.target.value;
    log('Выбрана камера', { deviceId: state.deviceId || 'any' });
    if (state.stream) start(state.presetId, state.deviceId);
  });

  $('zoom-range').addEventListener('input', (e) => scheduleZoom(e.target.value));
  $('zoom-reset').addEventListener('click', () => {
    const z = state.last.capabilities?.zoom;
    if (z) applyZoom(z.min);
  });

  // отдать наружу для отладки/автотестов
  window.camlab = { state, PRESETS, start, stopStream, takeSnapshot, scanCameras, listDevices, textReport, buildReport };

  // список камер без разрешения (только количество и id)
  listDevices(false).catch(() => {});
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
