'use strict';

const statusEl = document.getElementById('status');
const tableEl = document.getElementById('results');
const tbodyEl = tableEl.querySelector('tbody');
const summaryEl = document.getElementById('summary');
const searchEl = document.getElementById('search');
const jsOnlyEl = document.getElementById('jsOnly');

// All scanned assets: { url, type, md5, error, bytes }
let assets = [];
const CONCURRENCY = 6;

// Runs in the page context. Returns [{ url, type }] deduped, no inline scripts.
function collectResources() {
  const map = new Map();
  const add = (url, type) => {
    if (!url) return;
    if (!/^https?:/i.test(url)) return; // skip data:, blob:, about:, etc.
    if (!map.has(url)) map.set(url, type);
  };

  // Resources the page actually fetched, with an initiator hint.
  for (const e of performance.getEntriesByType('resource')) {
    add(e.name, e.initiatorType || 'other');
  }

  // DOM-declared assets (covers entries dropped from the buffer).
  document.querySelectorAll('script[src]').forEach((n) => add(n.src, 'script'));
  document
    .querySelectorAll('link[rel~="stylesheet"][href], link[rel="preload"][href]')
    .forEach((n) => add(n.href, 'link'));
  document.querySelectorAll('img[src]').forEach((n) => add(n.currentSrc || n.src, 'img'));
  document.querySelectorAll('source[src]').forEach((n) => add(n.src, 'media'));

  // The document itself.
  add(location.href, 'document');

  return Array.from(map, ([url, type]) => ({ url, type }));
}

function normalizeType(type, url) {
  const t = (type || '').toLowerCase();
  if (t === 'script') return 'js';
  if (t === 'css') return 'css';
  if (t === 'img' || t === 'image') return 'img';
  // `link` covers stylesheets but also preloads (fonts, scripts, images), so
  // let the extension decide before falling back to a generic css label.
  const ext = ((url.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
  if (ext === 'js' || ext === 'mjs') return 'js';
  if (ext === 'css') return 'css';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'avif'].includes(ext)) return 'img';
  if (['woff', 'woff2', 'ttf', 'otf', 'eot'].includes(ext)) return 'font';
  if (t === 'link') return 'css';
  return t || 'other';
}

async function hashAsset(asset) {
  try {
    const resp = await fetch(asset.url, { credentials: 'include', cache: 'force-cache' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const buf = await resp.arrayBuffer();
    asset.bytes = buf.byteLength;
    asset.md5 = md5Bytes(new Uint8Array(buf));
  } catch (err) {
    asset.error = err && err.message ? err.message : String(err);
  }
}

// Bounded-concurrency worker pool.
async function runPool(items, worker) {
  let i = 0;
  const runners = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await worker(items[idx], idx);
      scheduleRender();
    }
  });
  await Promise.all(runners);
}

// Coalesce the frequent per-asset updates into one render per frame; each
// render rebuilds the whole table, so calling it on every completion is O(n²).
let renderScheduled = false;
function scheduleRender() {
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    render();
  });
}

function typeBadge(t) {
  return t;
}

function render() {
  const q = searchEl.value.trim().toLowerCase();
  const jsOnly = jsOnlyEl.checked;
  const rows = assets.filter((a) => {
    if (jsOnly && a.type !== 'js') return false;
    if (q && !a.url.toLowerCase().includes(q)) return false;
    return true;
  });

  tbodyEl.textContent = '';
  for (const a of rows) {
    const tr = document.createElement('tr');

    const tdType = document.createElement('td');
    tdType.textContent = typeBadge(a.type);
    tr.appendChild(tdType);

    const tdUrl = document.createElement('td');
    tdUrl.textContent = a.url;
    tdUrl.title = a.url;
    tr.appendChild(tdUrl);

    const tdMd5 = document.createElement('td');
    tdMd5.className = 'md5';
    if (a.error) {
      tdMd5.classList.add('err');
      tdMd5.textContent = a.error;
    } else if (a.md5) {
      tdMd5.textContent = a.md5;
      tdMd5.title = 'Click to copy';
      tdMd5.addEventListener('click', () => {
        navigator.clipboard.writeText(a.md5);
        tdMd5.classList.add('copied');
        setTimeout(() => tdMd5.classList.remove('copied'), 1000);
      });
    } else {
      tdMd5.textContent = '…';
    }
    tr.appendChild(tdMd5);

    tbodyEl.appendChild(tr);
  }

  tableEl.hidden = rows.length === 0;
  const done = assets.filter((a) => a.md5 || a.error).length;
  const failed = assets.filter((a) => a.error).length;
  summaryEl.textContent =
    `${rows.length} shown · ${done}/${assets.length} hashed` +
    (failed ? ` · ${failed} failed` : '');
}

async function scan() {
  assets = [];
  statusEl.textContent = 'Scanning…';
  tableEl.hidden = true;
  summaryEl.textContent = '';

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https?:/i.test(tab.url || '')) {
    statusEl.textContent = 'This page cannot be scanned (only http/https tabs are supported).';
    return;
  }

  let found;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: collectResources,
    });
    found = res.result || [];
  } catch (err) {
    statusEl.textContent = 'Could not read the page: ' + err.message;
    return;
  }

  assets = found.map((r) => ({ url: r.url, type: normalizeType(r.type, r.url) }));
  assets.sort((a, b) => a.type.localeCompare(b.type) || a.url.localeCompare(b.url));

  if (assets.length === 0) {
    statusEl.textContent = 'No hashable assets found on this page.';
    return;
  }

  statusEl.textContent = '';
  render();
  await runPool(assets, hashAsset);
  render();
}

document.getElementById('rescan').addEventListener('click', scan);
document.getElementById('copy').addEventListener('click', () => {
  const out = assets.map((a) => ({
    url: a.url,
    type: a.type,
    bytes: a.bytes ?? null,
    md5: a.md5 || null,
    error: a.error || null,
  }));
  navigator.clipboard.writeText(JSON.stringify(out, null, 2));
  const btn = document.getElementById('copy');
  const label = btn.textContent;
  btn.textContent = 'Copied ✓';
  setTimeout(() => (btn.textContent = label), 1200);
});
searchEl.addEventListener('input', render);
jsOnlyEl.addEventListener('change', render);

scan();
