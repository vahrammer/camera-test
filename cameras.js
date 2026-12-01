'use strict';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_TILES = 4;

const state = {
  all: [],        // все камеры после пробы (с флагом isBack)
  back: [],       // только задние
  liveStreams: [],
  busy: false,
};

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

function errString(e) { return `${e && e.name ? e.name : 'Error'}: ${e && e.message ? e.message : e}`; }
function setStatus(text) { $('status-line').textContent = text; }

function facingLabel(f) {
  const s = String(f || '').toLowerCase();
  if (s === 'environment' || s === 'back' || s === 'rear') return 'задняя';
  if (s === 'user' || s === 'front') return 'передняя';
  return 'неизвестно';
}

function capZoom(c) {
  const z = c && c.zoom;
  if (!z || z.max === undefined) return 'нет (браузер не управляет)';
  return `${z.min} … ${z.max}${z.step ? `, шаг ${z.step}` : ''}`;
}

function metaText(s, c, w, h) {
  const L = [];
  L.push(`кадр: ${w}×${h}`);
  if (s.frameRate != null) L.push(`fps: ${s.frameRate}`);
  L.push(`направление: ${facingLabel(s.facingMode)}${s.facingMode ? ` (${s.facingMode})` : ''}`);
  L.push(`zoom: ${capZoom(c)}`);
  if (s.zoom != null) L.push(`zoom сейчас: ${s.zoom}`);
  if (c.width && c.width.max != null) L.push(`max: ${c.width.max}×${c.height ? c.height.max : '?'}`);
  return L.join('\n');
}

async function grabFrame(stream) {
  const v = document.createElement('video');
  v.muted = true; v.autoplay = true; v.playsInline = true;
  v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0';
  document.body.append(v);
  try {
    v.srcObject = stream;
    await v.play().catch(() => {});
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('нет кадра за 6 с')), 6000);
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

// Открыть камеру и прочитать settings/capabilities + кадр.
// facingExact — если задано, требуем именно эту сторону (exact) — так отделяем задние от передних.
async function openProbe(deviceId, facingExact) {
  const video = { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } };
  if (facingExact) video.facingMode = { exact: facingExact };
  const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
  try {
    const track = stream.getVideoTracks()[0];
    const settings = track.getSettings ? track.getSettings() : {};
    let capabilities = {};
    try { capabilities = track.getCapabilities ? track.getCapabilities() : {}; } catch {}
    const frame = await grabFrame(stream);
    return { settings, capabilities, frame };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

async function classify(d) {
  const r = { label: d.label, deviceId: d.deviceId, groupId: d.groupId, isBack: false, facing: null };
  const lab = String(d.label || '');
  const looksFront = /front|user|selfie|передн|фронт|frontal|自拍|前置|前面|前摄/i.test(lab);
  const looksBack = /back|rear|environment|задн|основн|тыльн|задня|главн|后置|后摄|主摄/i.test(lab);
  try {
    // Главный признак задней камеры: exact environment обязано совпасть.
    const info = await openProbe(d.deviceId, 'environment');
    if (info.settings.facingMode === 'user' || (looksFront && !looksBack)) {
      // Браузер вернул переднюю, несмотря на exact — не доверяем.
      r.isBack = false;
      r.facing = 'user';
    } else {
      r.isBack = true;
      r.facing = info.settings.facingMode || 'environment';
    }
    r.settings = info.settings;
    r.capabilities = info.capabilities;
    r.frame = info.frame;
  } catch (e) {
    if (e.name === 'OverconstrainedError' || e.name === 'ConstraintNotSatisfiedError') {
      // exact environment не сошлось → это передняя (или без environment). Берём инфу для JSON.
      try {
        const info = await openProbe(d.deviceId, null);
        r.facing = info.settings.facingMode || (looksFront ? 'user' : 'unknown');
        r.settings = info.settings;
        r.capabilities = info.capabilities;
        r.frame = info.frame;
      } catch (e2) {
        r.error = errString(e2);
      }
    } else {
      // Занята/иная ошибка: сохраняем, но без кадра.
      r.error = errString(e);
    }
  }
  return r;
}

function closeStreams() {
  state.liveStreams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  state.liveStreams = [];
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

async function openLive(card, info) {
  const video = card.querySelector('.cam-view video');
  const status = card.querySelector('.status');
  const meta = card.querySelector('.meta');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: { exact: info.deviceId },
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });
    state.liveStreams.push(stream);
    video.srcObject = stream;
    await video.play().catch(() => {});
    await waitVideoReady(video);
    const track = stream.getVideoTracks()[0];
    let capabilities = {};
    try { capabilities = track.getCapabilities ? track.getCapabilities() : {}; } catch {}
    const settings = track.getSettings ? track.getSettings() : {};
    meta.textContent = metaText(settings, capabilities, video.videoWidth, video.videoHeight);
    status.textContent = 'live';
    status.classList.add('ok');
  } catch (e) {
    status.textContent = 'live недоступно: ' + errString(e);
    status.classList.add('err');
    const img = card.querySelector('.cam-view img');
    if (img) img.hidden = !info.frame || !info.frame.dataUrl;
  }
}

function renderTiles(list) {
  const grid = $('grid');
  grid.textContent = '';
  for (let i = 0; i < MAX_TILES; i++) {
    const info = list[i];
    if (!info) {
      grid.append(el('div', { class: 'cam-empty', text: `Слот ${i + 1}: нет задней камеры` }));
      continue;
    }
    const view = el('div', { class: 'cam-view' },
      el('video', { autoplay: true, playsinline: true, muted: true }),
      info.frame && info.frame.dataUrl ? el('img', { src: info.frame.dataUrl, alt: info.label || 'камера', hidden: true }) : null,
      el('span', { class: 'tag', text: `#${i + 1} · ${facingLabel(info.facing)}` }),
    );
    const status = el('div', { class: 'status', text: info.error ? 'ошибка: ' + info.error : 'подключение…' });
    if (info.error) status.classList.add('err');
    const card = el('div', { class: 'cam-card' },
      view,
      el('div', { class: 'cam-body' },
        el('div', { class: 'name', text: info.label || `Задняя камера ${i + 1}` }),
        el('div', { class: 'meta', text: info.error ? '' : metaText(info.settings || {}, info.capabilities || {}, info.frame ? info.frame.width : 0, info.frame ? info.frame.height : 0) }),
        status,
      ),
    );
    grid.append(card);
    if (!info.error) openLive(card, info);
  }
}

async function scan() {
  if (state.busy) return;
  state.busy = true;
  $('btn-scan').disabled = true;
  setStatus('Запрашиваю разрешение и ищу задние камеры…');
  closeStreams();
  $('grid').textContent = '';
  try {
    const p = await navigator.mediaDevices.getUserMedia({ video: true });
    p.getTracks().forEach((t) => t.stop());
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');

    const results = [];
    for (const d of devices) {
      results.push(await classify(d));
      await sleep(120);
    }

    state.all = results;
    state.back = results.filter((r) => r.isBack);
    await sleep(200);
    renderTiles(state.back.slice(0, MAX_TILES));
    setStatus(`Задних камер: ${state.back.length} из ${results.length} · показано до ${MAX_TILES}`);
  } catch (e) {
    setStatus('Ошибка: ' + errString(e));
  } finally {
    state.busy = false;
    $('btn-scan').disabled = false;
  }
}

function downloadJSON() {
  const data = state.all.map((b) => ({
    label: b.label || null,
    deviceId: b.deviceId,
    groupId: b.groupId,
    isBack: b.isBack,
    facing: b.facing || null,
    capabilities: b.capabilities || null,
    settings: b.settings || null,
    probeFrame: b.frame ? { width: b.frame.width, height: b.frame.height } : null,
    error: b.error || null,
  }));
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `cameras-capabilities-${Date.now()}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function init() {
  $('btn-scan').addEventListener('click', scan);
  $('btn-download').addEventListener('click', downloadJSON);
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus('Нужен HTTPS или localhost — камера недоступна.');
    $('btn-scan').disabled = true;
    return;
  }
  window.cameras = { state, scan, downloadJSON };
  scan();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
