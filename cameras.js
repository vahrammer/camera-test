'use strict';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_TILES = 4;

const state = {
  inputs: [],
  back: [],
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

function capZoom(c) {
  const z = c && c.zoom;
  if (!z || z.max === undefined) return 'нет (браузер не управляет)';
  return `${z.min} … ${z.max}${z.step ? `, шаг ${z.step}` : ''}`;
}

function metaText(s, c, w, h) {
  const L = [];
  L.push(`кадр: ${w}×${h}`);
  if (s.frameRate != null) L.push(`fps: ${s.frameRate}`);
  if (s.facingMode) L.push(`facing: ${s.facingMode}`);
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

async function probeDevice(deviceId) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  });
  try {
    const track = stream.getVideoTracks()[0];
    const settings = track.getSettings ? track.getSettings() : {};
    let capabilities = {};
    try { capabilities = track.getCapabilities ? track.getCapabilities() : {}; } catch {}
    let facing = settings.facingMode;
    if (!facing && capabilities.facingMode) {
      facing = Array.isArray(capabilities.facingMode) ? capabilities.facingMode[0] : capabilities.facingMode;
    }
    const frame = await grabFrame(stream);
    return { settings, capabilities, facing, width: frame.width, height: frame.height, dataUrl: frame.dataUrl };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

function isBack(info) {
  if (info.facing === 'environment') return true;
  return /back|rear|environment/i.test(info.label || '');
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
      video: { deviceId: { exact: info.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } },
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
    if (img) img.hidden = !info.dataUrl;
  }
}

function renderTiles(list) {
  const grid = $('grid');
  grid.textContent = '';
  for (let i = 0; i < MAX_TILES; i++) {
    const info = list[i];
    if (!info) {
      grid.append(el('div', { class: 'cam-empty', text: `Слот ${i + 1}: нет камеры` }));
      continue;
    }
    const facing = info.facing ? ` · ${info.facing}` : '';
    const view = el('div', { class: 'cam-view' },
      el('video', { autoplay: true, playsinline: true, muted: true }),
      info.dataUrl ? el('img', { src: info.dataUrl, alt: info.label || 'камера', hidden: true }) : null,
      el('span', { class: 'tag', text: `#${i + 1}${facing}` }),
    );
    const status = el('div', { class: 'status', text: info.error ? 'ошибка: ' + info.error : 'подключение…' });
    if (info.error) status.classList.add('err');
    const card = el('div', { class: 'cam-card' },
      view,
      el('div', { class: 'cam-body' },
        el('div', { class: 'name', text: info.label || `Камера ${i + 1}` }),
        el('div', { class: 'meta', text: info.error ? '' : metaText(info.settings || {}, info.capabilities || {}, info.width || 0, info.height || 0) }),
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
  setStatus('Запрашиваю разрешение и сканирую камеры…');
  closeStreams();
  $('grid').textContent = '';
  try {
    const probe = await navigator.mediaDevices.getUserMedia({ video: true });
    probe.getTracks().forEach((t) => t.stop());
    const devices = await navigator.mediaDevices.enumerateDevices();
    state.inputs = devices.filter((d) => d.kind === 'videoinput');

    const infos = [];
    for (const d of state.inputs) {
      try {
        const info = await probeDevice(d.deviceId);
        infos.push({ ...d, ...info });
      } catch (e) {
        infos.push({ ...d, error: errString(e) });
      }
      await sleep(150);
    }

    const backs = infos.filter(isBack);
    state.back = backs.length ? backs : infos;
    await sleep(200);
    renderTiles(state.back.slice(0, MAX_TILES));
    setStatus(`Задних камер: ${backs.length || '(не определено — показаны все)'} · показано до ${MAX_TILES}`);
  } catch (e) {
    setStatus('Ошибка: ' + errString(e));
  } finally {
    state.busy = false;
    $('btn-scan').disabled = false;
  }
}

function downloadJSON() {
  const data = state.back.map((b) => ({
    label: b.label || null,
    deviceId: b.deviceId,
    groupId: b.groupId,
    facing: b.facing || null,
    capabilities: b.capabilities || null,
    settings: b.settings || null,
    probeFrame: b.width ? { width: b.width, height: b.height } : null,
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
