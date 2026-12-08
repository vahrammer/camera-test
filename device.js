'use strict';

const $ = (id) => document.getElementById(id);

const LOG = [];
let lastLive = null;
let updateTimer = null;

const LIVE_KEYS = [
  ['innerWidth', 'window.innerWidth'],
  ['innerHeight', 'window.innerHeight'],
  ['outerWidth', 'window.outerWidth'],
  ['outerHeight', 'window.outerHeight'],
  ['devicePixelRatio', 'devicePixelRatio'],
  ['doc.clientWidth', 'documentElement.clientWidth'],
  ['doc.clientHeight', 'documentElement.clientHeight'],
  ['visualViewport.width', 'visualViewport.width'],
  ['visualViewport.height', 'visualViewport.height'],
  ['visualViewport.scale', 'visualViewport.scale'],
];

const SCREEN_KEYS = [
  ['screen.width', 'screen.width'],
  ['screen.height', 'screen.height'],
  ['screen.availWidth', 'screen.availWidth'],
  ['screen.availHeight', 'screen.availHeight'],
  ['screen.colorDepth', 'screen.colorDepth'],
  ['screen.pixelDepth', 'screen.pixelDepth'],
  ['orientation.type', 'screen.orientation.type'],
  ['orientation.angle', 'screen.orientation.angle'],
  ['matchMedia portrait', '(orientation: portrait)'],
  ['matchMedia landscape', '(orientation: landscape)'],
  ['visualViewport.offsetLeft', 'visualViewport.offsetLeft'],
  ['visualViewport.offsetTop', 'visualViewport.offsetTop'],
  ['visualViewport.pageLeft', 'visualViewport.pageLeft'],
  ['visualViewport.pageTop', 'visualViewport.pageTop'],
];

const NAV_LABELS = {
  userAgent: 'userAgent',
  appCodeName: 'appCodeName',
  appName: 'appName',
  appVersion: 'appVersion',
  platform: 'platform',
  vendor: 'vendor',
  vendorSub: 'vendorSub',
  product: 'product',
  productSub: 'productSub',
  language: 'language',
  languages: 'languages',
  onLine: 'onLine',
  cookieEnabled: 'cookieEnabled',
  doNotTrack: 'doNotTrack',
  hardwareConcurrency: 'hardwareConcurrency',
  maxTouchPoints: 'maxTouchPoints',
  deviceMemory: 'deviceMemory',
  webdriver: 'webdriver',
  pdfViewerEnabled: 'pdfViewerEnabled',
  globalPrivacyControl: 'globalPrivacyControl',
  standalone: 'standalone (PWA)',
  connection: 'connection (NetworkInformation)',
  userAgentData: 'userAgentData (base)',
  'api:mediaDevices': 'API mediaDevices',
  'api:permissions': 'API permissions',
  'api:clipboard': 'API clipboard',
  'api:storage': 'API storage',
  'api:geolocation': 'API geolocation',
  'api:vibrate': 'API vibrate',
  'api:share': 'API share',
  'api:serviceWorker': 'API serviceWorker',
  'api:connection': 'API connection',
  'api:userAgentData': 'API userAgentData',
  'api:getBattery': 'API getBattery',
};

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

function fmt(v) {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'boolean') return v ? 'да' : 'нет';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  if (Array.isArray(v)) return v.length ? v.map((x) => fmt(x)).join(', ') : '[]';
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
}

function readLive() {
  const vv = window.visualViewport || {};
  const screen = window.screen || {};
  const orientation = screen.orientation || {};
  const conn = navigator.connection || {};
  const d = document.documentElement;
  const b = document.body;
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    devicePixelRatio: window.devicePixelRatio,
    'doc.clientWidth': d.clientWidth,
    'doc.clientHeight': d.clientHeight,
    'visualViewport.width': vv.width,
    'visualViewport.height': vv.height,
    'visualViewport.scale': vv.scale,
    'visualViewport.offsetLeft': vv.offsetLeft,
    'visualViewport.offsetTop': vv.offsetTop,
    'visualViewport.pageLeft': vv.pageLeft,
    'visualViewport.pageTop': vv.pageTop,
    'screen.width': screen.width,
    'screen.height': screen.height,
    'screen.availWidth': screen.availWidth,
    'screen.availHeight': screen.availHeight,
    'screen.colorDepth': screen.colorDepth,
    'screen.pixelDepth': screen.pixelDepth,
    'orientation.type': orientation.type,
    'orientation.angle': orientation.angle,
    'matchMedia portrait': matchMedia('(orientation: portrait)').matches,
    'matchMedia landscape': matchMedia('(orientation: landscape)').matches,
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    'connection.effectiveType': conn.effectiveType,
    'connection.downlink': conn.downlink,
    'connection.rtt': conn.rtt,
    'connection.saveData': conn.saveData,
  };
}

function renderGrid(id, keys, live) {
  const grid = $(id);
  grid.textContent = '';
  for (const [key, label] of keys) {
    const v = live[key];
    grid.append(el('div', { class: 'stat' },
      el('div', { class: 'k', text: label }),
      el('div', { class: 'v', text: fmt(v) }),
    ));
  }
}

function readNavigator() {
  const nav = navigator;
  const out = {};
  const keys = [
    'userAgent', 'appCodeName', 'appName', 'appVersion', 'platform', 'vendor', 'vendorSub',
    'product', 'productSub', 'language', 'languages', 'onLine', 'cookieEnabled',
    'doNotTrack', 'hardwareConcurrency', 'maxTouchPoints', 'deviceMemory', 'webdriver',
    'pdfViewerEnabled', 'globalPrivacyControl', 'standalone',
  ];
  for (const k of keys) {
    try { out[k] = nav[k]; } catch { out[k] = '<недоступно>'; }
  }
  try {
    out.connection = nav.connection
      ? { effectiveType: nav.connection.effectiveType, downlink: nav.connection.downlink, rtt: nav.connection.rtt, saveData: nav.connection.saveData, type: nav.connection.type }
      : null;
  } catch {}
  try {
    out.userAgentData = nav.userAgentData
      ? { brands: nav.userAgentData.brands, mobile: nav.userAgentData.mobile, platform: nav.userAgentData.platform }
      : null;
  } catch {}
  for (const a of ['mediaDevices', 'permissions', 'clipboard', 'storage', 'geolocation', 'vibrate', 'share', 'serviceWorker', 'connection', 'userAgentData', 'getBattery']) {
    out['api:' + a] = a in nav ? 'да' : 'нет';
  }
  return out;
}

function renderNavigator() {
  const tbody = $('nav-body');
  tbody.textContent = '';
  const data = readNavigator();
  const ordered = [...Object.keys(NAV_LABELS).filter((k) => k in data), ...Object.keys(data).filter((k) => !(k in NAV_LABELS)).sort()];
  for (const k of ordered) {
    tbody.append(el('tr', {},
      el('th', { text: NAV_LABELS[k] || k }),
      el('td', { text: fmt(data[k]) }),
    ));
  }
}

async function readUAData() {
  const ua = navigator.userAgentData;
  if (!ua) return null;
  const base = { brands: ua.brands, mobile: ua.mobile, platform: ua.platform };
  try {
    const he = await ua.getHighEntropyValues([
      'architecture', 'bitness', 'model', 'platform', 'platformVersion',
      'uaFullVersion', 'fullVersionList', 'wow64',
    ]);
    return { ...base, ...he };
  } catch {
    return base;
  }
}

async function renderUA() {
  $('ua-pre').textContent = navigator.userAgent;
  const d = await readUAData();
  $('uadata-pre').textContent = d ? JSON.stringify(d, null, 2) : 'navigator.userAgentData недоступен';
}

function fmtLog(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return fmt(v);
}

function diffLive(a, b) {
  if (!a) return [];
  const out = [];
  for (const k of Object.keys(b)) {
    if (a[k] !== b[k]) out.push([k, a[k], b[k]]);
  }
  return out;
}

function pushLog(diffs) {
  const t = new Date();
  const ts = t.toTimeString().slice(0, 8) + '.' + String(t.getMilliseconds()).padStart(3, '0');
  const line = diffs.map(([k, a, b]) => `${k}: ${fmtLog(a)} → ${fmtLog(b)}`).join('  |  ');
  LOG.push(`${ts}  ${line}`);
  if (LOG.length > 200) LOG.shift();
  renderLog();
}

function renderLog() {
  $('log').textContent = LOG.length ? LOG.join('\n') : 'Изменений пока нет. Поверни/раскрой телефон или поверни экран.';
}

function update() {
  const live = readLive();
  const diffs = diffLive(lastLive, live);
  if (lastLive && diffs.length) pushLog(diffs);
  lastLive = live;
  renderGrid('live-grid', LIVE_KEYS, live);
  renderGrid('screen-grid', SCREEN_KEYS, live);
}

function scheduleUpdate() {
  clearTimeout(updateTimer);
  updateTimer = setTimeout(update, 80);
}

function triggerDownload(filename, json) {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  // Не удаляем сразу: синхронное удаление на части мобильных браузеров отменяет загрузку.
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

function downloadJSON() {
  const payload = {
    generatedAt: new Date().toISOString(),
    live: lastLive,
    navigator: readNavigator(),
    userAgent: navigator.userAgent,
    log: LOG,
  };
  triggerDownload(`device-info-${Date.now()}.json`, JSON.stringify(payload, null, 2));
}

// Только блоки 1 (окно), 2 (screen/ориентация), 3 (navigator).
function buildTopPayload() {
  const live = readLive();
  const pick = (keys) => Object.fromEntries(keys.map(([k]) => [k, live[k]]));
  return {
    generatedAt: new Date().toISOString(),
    window: pick(LIVE_KEYS),
    screen: pick(SCREEN_KEYS),
    navigator: readNavigator(),
  };
}

function exportTopJSON() {
  triggerDownload(`device-top-${Date.now()}.json`, JSON.stringify(buildTopPayload(), null, 2));
  const btn = $('btn-export-top');
  if (btn) {
    const prev = btn.textContent;
    btn.textContent = 'Готово ✓';
    setTimeout(() => { btn.textContent = prev; }, 1500);
  }
}

function init() {
  renderNavigator();
  renderUA();
  update();

  $('btn-clear-log').addEventListener('click', () => { LOG.length = 0; renderLog(); });
  $('btn-download').addEventListener('click', downloadJSON);
  $('btn-export-top').addEventListener('click', exportTopJSON);

  window.deviceInfo = { buildTopPayload, exportTopJSON, readLive, readNavigator };

  window.addEventListener('resize', scheduleUpdate);
  window.addEventListener('orientationchange', scheduleUpdate);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleUpdate);
    window.visualViewport.addEventListener('scroll', scheduleUpdate);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
