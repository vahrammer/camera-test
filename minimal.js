'use strict';

const video = document.getElementById('video');
const info = document.getElementById('info');
const toggleBtn = document.getElementById('btn-toggle');

let stream = null;
let cover = false;

function fmt(v) {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function renderInfo() {
  if (!stream) { info.textContent = 'нет потока'; return; }
  const track = stream.getVideoTracks()[0];
  const s = track.getSettings ? track.getSettings() : {};
  let caps = {};
  try { caps = track.getCapabilities ? track.getCapabilities() : {}; } catch {}
  const lines = [
    `кадр: ${video.videoWidth}×${video.videoHeight}`,
    `settings: ${s.width ?? '?'}×${s.height ?? '?'} @${s.frameRate ?? '?'}fps`,
    `facingMode: ${s.facingMode ?? '—'}`,
    `zoom: ${s.zoom ?? '—'} (capability: ${caps.zoom ? caps.zoom.min + '…' + caps.zoom.max : 'нет'})`,
    `deviceId: ${s.deviceId ?? '—'}`,
    `object-fit: ${cover ? 'cover' : 'contain'}`,
  ];
  info.textContent = lines.join('\n');
}

async function start() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: true });
    video.srcObject = stream;
    await video.play().catch(() => {});
    await new Promise((r) => {
      if (video.videoWidth) return r();
      video.addEventListener('loadedmetadata', r, { once: true });
    });
    const track = stream.getVideoTracks()[0];
    track.addEventListener('ended', () => { stream = null; renderInfo(); });
    renderInfo();
  } catch (e) {
    info.textContent = `Ошибка ${e.name}: ${e.message}`;
  }
}

toggleBtn.addEventListener('click', () => {
  cover = !cover;
  video.style.objectFit = cover ? 'cover' : 'contain';
  renderInfo();
});

if (window.isSecureContext && navigator.mediaDevices?.getUserMedia) {
  start();
} else {
  info.textContent = 'Нужен HTTPS или localhost. Открой по https (GitHub Pages).';
}
