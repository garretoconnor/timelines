'use strict';

/* ========================= constants ========================= */

const LS_KEY = 'timelines.v1';
const COLOR_NAMES = ['Blue', 'Green', 'Magenta', 'Yellow', 'Aqua', 'Orange', 'Violet', 'Red'];
const COLOR_COUNT = COLOR_NAMES.length;

/* Three charts share one document: the timeline, a 1D spectrum, and a 2D field.
   Plot coordinates are normalized 0–1, so points are laid out in percentages and
   a resize never touches the data. */
const MODES = ['timeline', 'spectrum', 'field'];
const PLOT_SNAP = 0.05;   // grid step used by shift-snapping
const FINE_DRAG = 0.18;   // alt/option drag speed
const KEY_STEP = 0.01, KEY_STEP_FINE = 0.002;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1800;

const S = 1000, MINU = 60 * S, HR = 60 * MINU, DAY = 24 * HR;
const MON = 30.4375 * DAY, YR = 365.25 * DAY;
const MAX_DATE_MS = 8.64e15;
const UNIT_MS = { s: S, m: MINU, h: HR, d: DAY, mo: MON, y: YR };
const MIN_TICK_PX = { s: 84, m: 66, h: 58, d: 62, mo: 58, y: 58 };
const STEPS = [
  ['s', 1], ['s', 2], ['s', 5], ['s', 10], ['s', 15], ['s', 30],
  ['m', 1], ['m', 2], ['m', 5], ['m', 10], ['m', 15], ['m', 30],
  ['h', 1], ['h', 2], ['h', 3], ['h', 6], ['h', 12],
  ['d', 1], ['d', 2], ['d', 7], ['d', 14],
  ['mo', 1], ['mo', 2], ['mo', 3], ['mo', 6],
  ['y', 1], ['y', 2], ['y', 5], ['y', 10], ['y', 20], ['y', 50],
  ['y', 100], ['y', 200], ['y', 500], ['y', 1000], ['y', 2000], ['y', 5000],
];

const F = {
  year: new Intl.DateTimeFormat(undefined, { year: 'numeric' }),
  mon: new Intl.DateTimeFormat(undefined, { month: 'short' }),
  dayMon: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }),
  fullDate: new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
  hm: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  hms: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }),
  exact: new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  exactS: new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }),
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const round4 = v => Math.round(v * 1e4) / 1e4;
const pct = v => (v * 100).toFixed(1).replace(/\.0$/, '') + '%';
const snapV = v => clamp(Math.round(v / PLOT_SNAP) * PLOT_SNAP, 0, 1);

function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/* ========================= state ========================= */

function seedPlot() {
  return {
    grid: true,
    axes: {
      x: { label: '', lo: '', hi: '', c0: 0, c1: 5 },
      y: { label: '', lo: '', hi: '', c0: 4, c1: 6 },
    },
    points: [],
  };
}

function seedTracks(st) {
  st.tracks = [];
  for (let i = 0; i < 3; i++) st.tracks.push({ id: 't' + st.seq++, label: '', regions: [] });
}

function seed() {
  const st = { seq: 1, lastColor: 0, mode: 'timeline', colorLabels: {}, tracks: [], plot: seedPlot(), images: [] };
  seedTracks(st);
  return st;
}

function load() {
  try {
    const st = JSON.parse(localStorage.getItem(LS_KEY));
    const normalized = parseDoc(st);
    if (Number.isInteger(st.lastColor) && st.lastColor >= 0 && st.lastColor < COLOR_COUNT) {
      normalized.lastColor = st.lastColor;
    }
    return normalized;
  } catch { return null; }
}

/* Portable document format (v2.1) — used by JSON export/import and share links.
   Region start/end accept epoch ms or any Date-parsable string; plot points use
   normalized 0–1 coordinates. Images are embedded as data URLs and refer to
   entities by document position, so runtime ids never leak into the format.
   v1 and v2 documents still load. */

function parseTime(v) {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const t = Math.round(v);
    return Number.isFinite(new Date(t).getTime()) ? t : null;
  }
  if (typeof v === 'string') {
    const t = Date.parse(v);
    if (Number.isFinite(t) && Number.isFinite(new Date(t).getTime())) return t;
  }
  return null;
}

function serializeDoc(iso) {
  const doc = { app: 'timelines', version: 2.1, mode: state.mode, colorLabels: {}, tracks: [], plot: serializePlot(), images: [] };
  for (const [k, v] of Object.entries(state.colorLabels)) if (v) doc.colorLabels[k] = v;
  for (const t of state.tracks) {
    doc.tracks.push({
      label: t.label,
      regions: t.regions.map(r => ({
        label: r.label,
        color: r.color,
        start: iso ? new Date(r.start).toISOString() : r.start,
        end: iso ? new Date(r.end).toISOString() : r.end,
      })),
    });
  }
  doc.images = serializeImages();
  return doc;
}

function serializePlot() {
  const out = { grid: state.plot.grid, axes: {}, points: [] };
  for (const k of ['x', 'y']) {
    const a = state.plot.axes[k], axis = { c0: a.c0, c1: a.c1 };
    for (const f of ['label', 'lo', 'hi']) if (a[f]) axis[f] = a[f];
    out.axes[k] = axis;
  }
  for (const p of state.plot.points) {
    const point = { x: round4(p.x), y: round4(p.y), color: p.color };
    if (p.label) point.label = p.label;
    out.points.push(point);
  }
  return out;
}

function serializeImages() {
  return state.images.map(img => {
    const out = { name: img.name, src: img.src };
    if (img.width) out.width = img.width;
    if (img.height) out.height = img.height;
    if (img.target?.kind === 'region') {
      for (let ti = 0; ti < state.tracks.length; ti++) {
        const ri = state.tracks[ti].regions.findIndex(r => r.id === img.target.id);
        if (ri >= 0) out.association = { type: 'region', track: ti, region: ri };
      }
    } else if (img.target?.kind === 'point') {
      const pi = state.plot.points.findIndex(p => p.id === img.target.id);
      if (pi >= 0) out.association = { type: 'point', point: pi };
    }
    return out;
  });
}

function parseSlot(v, fallback) {
  return Number.isInteger(v) && v >= 0 && v < COLOR_COUNT ? v : fallback;
}

function parseUnit(v) {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : null;
}

function parsePlot(src, st) {
  const plot = seedPlot();
  if (!src || typeof src !== 'object') return plot;
  if (src.grid === false) plot.grid = false;
  for (const k of ['x', 'y']) {
    const axis = plot.axes[k], a = src.axes && typeof src.axes === 'object' ? src.axes[k] : null;
    if (!a || typeof a !== 'object') continue;
    for (const f of ['label', 'lo', 'hi']) if (typeof a[f] === 'string') axis[f] = a[f];
    axis.c0 = parseSlot(a.c0, axis.c0);
    axis.c1 = parseSlot(a.c1, axis.c1);
  }
  for (const p of Array.isArray(src.points) ? src.points : []) {
    if (!p || typeof p !== 'object') continue;
    const px = parseUnit(p.x), py = parseUnit(p.y);
    if (px == null || py == null) continue;
    plot.points.push({
      id: 'p' + st.seq++,
      x: px,
      y: py,
      label: typeof p.label === 'string' ? p.label : '',
      color: parseSlot(p.color, 0),
    });
  }
  return plot;
}

function validImageSource(v) {
  return typeof v === 'string' && /^data:image\/[a-z0-9.+-]+(?:;[^,]*)?;base64,/i.test(v);
}

function parseImages(src, st) {
  const images = [];
  for (const item of Array.isArray(src) ? src : []) {
    if (!item || typeof item !== 'object' || !validImageSource(item.src)) continue;
    let target = null;
    const a = item.association;
    if (a?.type === 'region' && Number.isInteger(a.track) && Number.isInteger(a.region)) {
      const region = st.tracks[a.track]?.regions[a.region];
      if (region) target = { kind: 'region', id: region.id };
    } else if (a?.type === 'point' && Number.isInteger(a.point)) {
      const point = st.plot.points[a.point];
      if (point) target = { kind: 'point', id: point.id };
    } else if (item.target?.kind === 'region' && findRegionInState(st, item.target.id)) {
      target = { kind: 'region', id: item.target.id };
    } else if (item.target?.kind === 'point' && st.plot.points.some(p => p.id === item.target.id)) {
      target = { kind: 'point', id: item.target.id };
    }
    images.push({
      id: 'i' + st.seq++,
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 240) : 'Untitled image',
      src: item.src,
      width: Number.isInteger(item.width) && item.width > 0 ? item.width : 0,
      height: Number.isInteger(item.height) && item.height > 0 ? item.height : 0,
      target,
    });
  }
  return images;
}

function findRegionInState(st, id) {
  return st.tracks.some(t => t.regions.some(r => r.id === id));
}

function parseDoc(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('not a timeline document');
  if (!Array.isArray(doc.tracks) && !doc.plot) throw new Error('not a timeline document');
  const st = { seq: 1, lastColor: 0, mode: 'timeline', colorLabels: {}, tracks: [], plot: null, images: [] };
  if (MODES.includes(doc.mode)) st.mode = doc.mode;
  if (doc.colorLabels && typeof doc.colorLabels === 'object') {
    for (const [k, v] of Object.entries(doc.colorLabels)) {
      const s = +k;
      if (Number.isInteger(s) && s >= 0 && s < COLOR_COUNT && typeof v === 'string' && v.trim()) {
        st.colorLabels[s] = v.trim();
      }
    }
  }
  for (const t of Array.isArray(doc.tracks) ? doc.tracks : []) {
    if (!t || typeof t !== 'object') continue;
    const track = { id: 't' + st.seq++, label: typeof t.label === 'string' ? t.label : '', regions: [] };
    for (const r of Array.isArray(t.regions) ? t.regions : []) {
      if (!r || typeof r !== 'object') continue;
      const start = parseTime(r.start), end = parseTime(r.end);
      if (start == null || end == null || start >= end) continue;
      track.regions.push({
        id: 'r' + st.seq++,
        start,
        end,
        label: typeof r.label === 'string' ? r.label : '',
        color: Number.isInteger(r.color) && r.color >= 0 && r.color < COLOR_COUNT ? r.color : 0,
      });
    }
    st.tracks.push(track);
  }
  st.plot = parsePlot(doc.plot, st);
  st.images = parseImages(doc.images, st);
  for (const track of st.tracks) track.regions.sort((a, b) => a.start - b.start);
  return st;
}

/* A share link carries the whole chart in the hash: #d=<base64url JSON>, plus
   #embed=1 for the chrome-less iframe view. Both open read-only. */

const bootParams = new URLSearchParams(location.hash.slice(1));
const embedMode = bootParams.get('embed') === '1';
let sharedState = null, bootErr = false;
if (bootParams.has('d')) {
  try { sharedState = parseDoc(JSON.parse(b64urlDecode(bootParams.get('d')))); }
  catch { bootErr = true; }
}
if (embedMode && !sharedState) bootErr = true;

const invalidEmbed = embedMode && !sharedState;
let readOnly = !!sharedState || invalidEmbed;
let state = invalidEmbed
  ? { seq: 1, lastColor: 0, mode: 'timeline', colorLabels: {}, tracks: [], plot: seedPlot(), images: [] }
  : sharedState || load() || seed();

let saveT = 0;
function persistNow() {
  if (readOnly) return false;
  clearTimeout(saveT);
  try {
    const doc = serializeDoc(false);
    doc.lastColor = state.lastColor;
    localStorage.setItem(LS_KEY, JSON.stringify(doc));
    return true;
  } catch { return false; }
}

function persist() {
  if (readOnly) return;
  clearTimeout(saveT);
  saveT = setTimeout(persistNow, 150);
}
addEventListener('pagehide', () => {
  persistNow();
});

function findRegion(id) {
  for (const track of state.tracks) {
    const index = track.regions.findIndex(r => r.id === id);
    if (index >= 0) return { track, region: track.regions[index], index };
  }
  return null;
}

function findPoint(id) {
  return state.plot.points.find(p => p.id === id) || null;
}

function attachmentCount(kind, id) {
  return state.images.reduce((n, img) => n + (img.target?.kind === kind && img.target.id === id ? 1 : 0), 0);
}

function detachAssociations(kind, ids) {
  const gone = ids instanceof Set ? ids : new Set(ids);
  for (const img of state.images) {
    if (img.target?.kind === kind && gone.has(img.target.id)) img.target = null;
  }
}

const isPlot = () => state.mode !== 'timeline';
const is1D = () => state.mode === 'spectrum';

function usedColors() {
  const used = new Set();
  if (isPlot()) for (const p of state.plot.points) used.add(p.color);
  else for (const t of state.tracks) for (const r of t.regions) used.add(r.color);
  return used;
}

/* ========================= elements & view ========================= */

const $ = id => document.getElementById(id);
const chartEl = $('chart'), axisEl = $('axis'), gridEl = $('grid'), rowsEl = $('rows'), legendEl = $('legend');
const readoutEl = $('readout'), hintEl = $('hint'), tooltipEl = $('tooltip');
const editorEl = $('editor'), edLabel = $('edLabel'), edStart = $('edStart'), edEnd = $('edEnd');
const edSwatches = $('edSwatches'), embedErrorEl = $('embedError');
const galleryEl = $('gallery'), imageGridEl = $('imageGrid'), galleryEmptyEl = $('galleryEmpty');
const gallerySummaryEl = $('gallerySummary'), fileImages = $('fileImages');

const view = { d0: 0, d1: 1, laneW: 1, pxPerMs: 1 };
const x = t => (t - view.d0) * view.pxPerMs;
const invT = px => view.d0 + px / view.pxPerMs;
let embedReportRaf = 0;

function scheduleEmbedSizeReport() {
  if (!embedMode || embedReportRaf) return;
  embedReportRaf = requestAnimationFrame(() => {
    embedReportRaf = 0;
    const chartTarget = invalidEmbed ? embedErrorEl : isPlot() ? plotEl : chartEl;
    const target = !invalidEmbed && !galleryEl.hidden ? galleryEl : chartTarget;
    if (!target || target.hidden) return;
    const height = Math.ceil(target.getBoundingClientRect().bottom + (invalidEmbed ? 16 : 0));
    parent.postMessage({ type: 'timelines:resize', height }, '*');
  });
}

function extent() {
  let a = Infinity, b = -Infinity;
  for (const t of state.tracks) for (const r of t.regions) {
    if (r.start < a) a = r.start;
    if (r.end > b) b = r.end;
  }
  return a < b ? [a, b] : null;
}

function computeDomain() {
  const e = extent();
  if (!e) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return [+d, +d + 14 * DAY];
  }
  const pad = Math.max((e[1] - e[0]) * 0.04, 1);
  return [Math.max(-MAX_DATE_MS, e[0] - pad), Math.min(MAX_DATE_MS, e[1] + pad)];
}

/* ========================= time formatting ========================= */

const fmtExact = (t, withSec) => (withSec ? F.exactS : F.exact).format(t);
const hasSeconds = (a, b) => a % MINU !== 0 || b % MINU !== 0;

function human(ms) {
  const parts = [['yr', YR], ['mo', MON], ['d', DAY], ['h', HR], ['min', MINU], ['s', S]];
  for (let i = 0; i < parts.length; i++) {
    const [lab, u] = parts[i];
    if (ms >= u || i === parts.length - 1) {
      const v = Math.floor(ms / u);
      let out = `${v} ${lab}`;
      if (i < parts.length - 1) {
        const [lab2, u2] = parts[i + 1];
        const v2 = Math.floor((ms - v * u) / u2);
        if (v2 > 0) out += ` ${v2} ${lab2}`;
      }
      return out;
    }
  }
}

function toLocalInput(ms) {
  const d = new Date(ms);
  const p = (n, l = 2) => String(Math.abs(n)).padStart(l, '0');
  const y = d.getFullYear();
  const ys = y < 0 ? '-' + p(y, 6) : p(y, 4);
  return `${ys}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function parseLocal(v) {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
}

/* ========================= axis ticks ========================= */

function pickStep(span, width) {
  for (const [u, n] of STEPS) {
    if (width / (span / (n * UNIT_MS[u])) >= MIN_TICK_PX[u]) return [u, n];
  }
  return STEPS[STEPS.length - 1];
}

function alignFirst(t0, u, n) {
  const d = new Date(t0);
  if (u === 'y') { d.setMonth(0, 1); d.setHours(0, 0, 0, 0); d.setFullYear(Math.floor(d.getFullYear() / n) * n); }
  else if (u === 'mo') { d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(Math.floor(d.getMonth() / n) * n); }
  else if (u === 'd') { d.setHours(0, 0, 0, 0); if (n >= 7) d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); }
  else if (u === 'h') { d.setMinutes(0, 0, 0); d.setHours(Math.floor(d.getHours() / n) * n); }
  else if (u === 'm') { d.setSeconds(0, 0); d.setMinutes(Math.floor(d.getMinutes() / n) * n); }
  else { d.setMilliseconds(0); d.setSeconds(Math.floor(d.getSeconds() / n) * n); }
  while (+d < t0) stepDate(d, u, n);
  return d;
}

function stepDate(d, u, n) {
  if (u === 'y') d.setFullYear(d.getFullYear() + n);
  else if (u === 'mo') d.setMonth(d.getMonth() + n);
  else if (u === 'd') d.setDate(d.getDate() + n);
  else if (u === 'h') d.setHours(d.getHours() + n);
  else if (u === 'm') d.setMinutes(d.getMinutes() + n);
  else d.setSeconds(d.getSeconds() + n);
}

function tickInfo(t, u) {
  const isTime = u === 'h' || u === 'm' || u === 's';
  const lab =
    u === 'y' ? F.year.format(t) :
    u === 'mo' ? F.mon.format(t) :
    u === 'd' ? F.dayMon.format(t) :
    u === 's' ? F.hms.format(t) : F.hm.format(t);
  const ctx = u === 'y' ? null : isTime ? F.fullDate.format(t) : F.year.format(t);
  return { t, lab, ctx };
}

function genTicks() {
  const [u, n] = pickStep(view.d1 - view.d0, view.laneW);
  const d = alignFirst(view.d0, u, n);
  const ticks = [];
  let guard = 0;
  while (+d <= view.d1 && guard++ < 400) {
    ticks.push(tickInfo(+d, u));
    stepDate(d, u, n);
  }
  return ticks;
}

/* ========================= rendering ========================= */

function renderAll() {
  if (isPlot()) renderPlot(); else renderTimeline();
  renderLegend();
  renderReadout();
  renderHint();
  renderGallery();
  scheduleEmbedSizeReport();
}

function renderTimeline() {
  const side = innerWidth < 640 ? 104 : 172;
  document.documentElement.style.setProperty('--side', side + 'px');
  view.laneW = Math.max(50, axisEl.clientWidth);
  const [a, b] = computeDomain();
  view.d0 = a; view.d1 = b;
  view.pxPerMs = view.laneW / (b - a);
  renderAxis();
  renderTracks();
}

function renderAxis() {
  const ticks = genTicks();
  let ah = '', gh = '', prev = null, prevCtxX = -Infinity;
  for (const k of ticks) {
    const pxN = x(k.t);
    const px = pxN.toFixed(1);
    const showCtx = k.ctx && k.ctx !== prev && pxN - prevCtxX >= 100;
    if (showCtx) prevCtxX = pxN;
    if (k.ctx) prev = k.ctx;
    ah += `<div class="tick" style="left:${px}px">${showCtx ? `<span class="ctx">${esc(k.ctx)}</span>` : ''}<span class="lab">${esc(k.lab)}</span></div>`;
    gh += `<i style="left:${px}px"></i>`;
  }
  axisEl.innerHTML = ah;
  gridEl.innerHTML = gh;
}

function renderReadout() {
  if (isPlot()) {
    const n = state.plot.points.length;
    readoutEl.textContent = n ? `${n} point${n === 1 ? '' : 's'}` : 'no points yet';
    return;
  }
  const e = extent();
  if (!e) { readoutEl.textContent = 'no regions yet'; return; }
  const ws = hasSeconds(e[0], e[1]);
  readoutEl.textContent = `${fmtExact(e[0], ws)} → ${fmtExact(e[1], ws)} · ${human(e[1] - e[0])}`;
}

function renderHint() {
  hintEl.hidden = true;
  plHintEl.hidden = true;
  if (readOnly) return;
  if (isPlot()) {
    if (state.plot.points.length) return;
    plHintEl.textContent = 'Double-click to place a point';
    plHintEl.hidden = false;
    return;
  }
  if (state.tracks.length === 0) {
    hintEl.textContent = 'Add a track to begin';
    hintEl.hidden = false;
  } else if (!extent()) {
    hintEl.textContent = 'Drag across a track, or focus it and press Enter, to create a region';
    hintEl.hidden = false;
  }
}

function sizeChipInput(inp) {
  inp.style.width = ((inp.value ? inp.value.length : inp.placeholder.length) + 1) + 'ch';
}

function renderLegend() {
  let slots = [...usedColors()].sort((a, b) => a - b);
  if (readOnly) slots = slots.filter(s => state.colorLabels[s]);
  legendEl.hidden = slots.length === 0;
  legendEl.innerHTML = '';
  for (const s of slots) {
    const chip = document.createElement('div');
    chip.className = 'chip';
    chip.dataset.slot = s;
    chip.style.setProperty('--rc', `var(--c${s})`);
    const sw = document.createElement('span');
    sw.className = 'chip-swatch';
    chip.append(sw);
    if (readOnly) {
      const span = document.createElement('span');
      span.className = 'chip-label';
      span.textContent = state.colorLabels[s];
      chip.append(span);
    } else {
      const inp = document.createElement('input');
      inp.className = 'chip-label';
      inp.type = 'text';
      inp.placeholder = 'Label color';
      inp.value = state.colorLabels[s] || '';
      inp.setAttribute('aria-label', `Label for ${COLOR_NAMES[s].toLowerCase()} ${isPlot() ? 'points' : 'regions'}`);
      sizeChipInput(inp);
      inp.addEventListener('input', () => { state.colorLabels[s] = inp.value.trim(); sizeChipInput(inp); persist(); });
      inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') inp.blur(); });
      chip.append(inp);
    }
    chip.addEventListener('mouseenter', () => { if (!drag && !ptDrag) emphasize(s, null); });
    chip.addEventListener('mouseleave', () => { if (!drag && !ptDrag) clearEmphasis(); });
    legendEl.append(chip);
  }
}

function regionAriaLabel(r) {
  const ws = hasSeconds(r.start, r.end);
  const label = r.label.trim() || 'Untitled region';
  return `${label}, ${fmtExact(r.start, ws)} to ${fmtExact(r.end, ws)}. ${human(r.end - r.start)}.`;
}

function regionEl(r) {
  const el = document.createElement('div');
  el.className = 'region';
  el.dataset.id = r.id;
  el.dataset.color = r.color;
  el.tabIndex = 0;
  el.setAttribute('role', 'group');
  el.setAttribute(
    'aria-label',
    regionAriaLabel(r) + (readOnly ? '' : ' Press Enter to edit or use the arrow keys to move.')
  );
  el.style.setProperty('--rc', `var(--c${r.color})`);
  el.style.left = x(r.start) + 'px';
  el.style.width = Math.max(x(r.end) - x(r.start), 2) + 'px';
  const lab = document.createElement('span'); lab.className = 'r-label'; lab.textContent = r.label;
  const imageCount = attachmentCount('region', r.id);
  if (imageCount) {
    const badge = document.createElement('span');
    badge.className = 'image-count';
    badge.textContent = imageCount;
    badge.title = `${imageCount} associated image${imageCount === 1 ? '' : 's'}`;
    el.append(badge);
  }
  if (readOnly) {
    el.append(lab);
  } else {
    const hl = document.createElement('button');
    hl.type = 'button';
    hl.className = 'hL';
    hl.setAttribute('aria-label', 'Adjust region start with the arrow keys');
    const hr = document.createElement('button');
    hr.type = 'button';
    hr.className = 'hR';
    hr.setAttribute('aria-label', 'Adjust region end with the arrow keys');
    el.append(hl, lab, hr);
  }
  return el;
}

function renderTracks() {
  hoverEl = null;
  hideTooltip();
  rowsEl.innerHTML = '';
  for (const t of state.tracks) {
    const row = document.createElement('div');
    row.className = 'track';
    row.dataset.trackId = t.id;

    const side = document.createElement('div');
    side.className = 'side';
    const li = document.createElement('input');
    li.className = 't-label';
    li.type = 'text';
    li.placeholder = 'Untitled track';
    li.value = t.label;
    li.setAttribute('aria-label', 'Track label');
    if (readOnly) {
      li.readOnly = true;
    } else {
      li.addEventListener('input', () => {
        t.label = li.value;
        const lane = row.querySelector('.lane');
        if (lane) {
          lane.setAttribute('aria-label', `${t.label.trim() || 'Untitled track'} timeline. Press Enter to add a region.`);
        }
        persist();
      });
      li.addEventListener('keydown', ev => { if (ev.key === 'Enter') li.blur(); });
    }
    side.append(li);
    if (!readOnly) {
      const rm = document.createElement('button');
      rm.className = 't-remove';
      rm.type = 'button';
      rm.title = 'Remove track';
      rm.setAttribute('aria-label', 'Remove track');
      rm.textContent = '×';
      rm.addEventListener('click', () => requestTrackRemoval(t));
      side.append(rm);
    }

    const lane = document.createElement('div');
    lane.className = 'lane';
    lane.dataset.trackId = t.id;
    if (!readOnly) {
      lane.tabIndex = 0;
      lane.setAttribute('role', 'group');
      lane.setAttribute('aria-label', `${t.label.trim() || 'Untitled track'} timeline. Press Enter to add a region.`);
    }
    for (const r of t.regions) lane.append(regionEl(r));

    row.append(side, lane);
    rowsEl.append(row);
  }
  fitLabels();
}

/* Region labels show only when they fit (spec) — measure after layout. */
let fitRaf = 0;
function fitLabels() {
  cancelAnimationFrame(fitRaf);
  fitRaf = requestAnimationFrame(() => {
    const labs = rowsEl.querySelectorAll('.r-label');
    const over = [];
    for (const el of labs) {
      if (el.textContent && el.scrollWidth > el.clientWidth + 1) over.push(el);
    }
    for (const el of labs) el.parentElement.classList.remove('no-fit');
    for (const el of over) el.parentElement.classList.add('no-fit');
  });
}

function checkFit(el) {
  const lab = el.querySelector('.r-label');
  if (!lab) return;
  el.classList.toggle('no-fit', !!lab.textContent && lab.scrollWidth > lab.clientWidth + 1);
}

/* ========================= hover & tooltip ========================= */

let hoverEl = null;

const markSel = '.region, .pt';

function emphasize(slot, hotEl) {
  for (const el of document.querySelectorAll(markSel)) {
    const same = +el.dataset.color === slot;
    el.classList.toggle('is-dim', !same);
    el.classList.toggle('is-mate', same && el !== hotEl);
    el.classList.toggle('is-hot', el === hotEl);
  }
  for (const chip of legendEl.querySelectorAll('.chip')) {
    chip.classList.toggle('is-hot', +chip.dataset.slot === slot);
  }
}

function clearEmphasis() {
  for (const el of document.querySelectorAll(markSel)) el.classList.remove('is-dim', 'is-mate', 'is-hot');
  for (const chip of legendEl.querySelectorAll('.chip')) chip.classList.remove('is-hot');
}

function buildTooltip(r, track) {
  tooltipEl.innerHTML = '';
  const title = document.createElement('div');
  title.className = 'tt-title' + (r.label ? '' : ' tt-untitled');
  title.textContent = r.label || 'Untitled region';
  const ws = hasSeconds(r.start, r.end);
  const time = document.createElement('div');
  time.className = 'tt-time';
  time.textContent = `${fmtExact(r.start, ws)} → ${fmtExact(r.end, ws)}`;
  const sub = document.createElement('div');
  sub.className = 'tt-sub';
  sub.textContent = human(r.end - r.start);
  tooltipEl.append(title, time, sub);
  const colorLabel = state.colorLabels[r.color];
  const trackLabel = track.label.trim();
  if (colorLabel || trackLabel) {
    const meta = document.createElement('div');
    meta.className = 'tt-meta';
    if (colorLabel) {
      const sw = document.createElement('span');
      sw.className = 'tt-swatch';
      sw.style.setProperty('--rc', `var(--c${r.color})`);
      meta.append(sw, document.createTextNode(colorLabel));
    }
    if (colorLabel && trackLabel) {
      const dot = document.createElement('span');
      dot.className = 'tt-dot';
      dot.textContent = '·';
      meta.append(dot);
    }
    if (trackLabel) meta.append(document.createTextNode(trackLabel));
    tooltipEl.append(meta);
  }
}

function positionTooltip(ev) {
  const w = tooltipEl.offsetWidth, h = tooltipEl.offsetHeight;
  let px = ev.clientX + 14, py = ev.clientY + 16;
  if (px + w > innerWidth - 8) px = ev.clientX - w - 12;
  if (py + h > innerHeight - 8) py = ev.clientY - h - 12;
  tooltipEl.style.left = px + 'px';
  tooltipEl.style.top = py + 'px';
}

function hideTooltip() { tooltipEl.hidden = true; }

rowsEl.addEventListener('pointerover', e => {
  if (drag) return;
  const el = e.target.closest('.region');
  if (!el || el.classList.contains('draft')) return;
  const found = findRegion(el.dataset.id);
  if (!found) return;
  hoverEl = el;
  emphasize(+el.dataset.color, el);
  buildTooltip(found.region, found.track);
  tooltipEl.hidden = false;
  positionTooltip(e);
});

rowsEl.addEventListener('pointerout', e => {
  const el = e.target.closest('.region');
  if (el && (!e.relatedTarget || !el.contains(e.relatedTarget))) {
    hoverEl = null;
    clearEmphasis();
    hideTooltip();
  }
});

rowsEl.addEventListener('pointermove', e => {
  if (hoverEl && !drag && !tooltipEl.hidden) positionTooltip(e);
});

/* ========================= dragging ========================= */

let drag = null, dragRaf = 0, lastEv = null;

rowsEl.addEventListener('pointerdown', e => {
  if (readOnly || e.button !== 0) return;
  const lane = e.target.closest('.lane');
  if (!lane) return;
  const regionElm = e.target.closest('.region');
  const rect = lane.getBoundingClientRect();
  const px = clamp(e.clientX - rect.left, 0, rect.width);

  if (regionElm && !regionElm.classList.contains('draft')) {
    const found = findRegion(regionElm.dataset.id);
    if (!found) return;
    e.preventDefault();
    const mode = e.target.classList.contains('hL') ? 'resize-l'
      : e.target.classList.contains('hR') ? 'resize-r' : 'move';
    const t = invT(px);
    const anchor = mode === 'resize-r' ? found.region.end : found.region.start;
    drag = { mode, lane, el: regionElm, r: found.region, off: t - anchor, moved: false };
    regionElm.style.zIndex = 5;
    startDrag(e, regionElm, mode === 'move' ? 'move' : 'resize');
  } else {
    if (performance.now() - editorClosedAt < 250) return; // click-away that just closed the editor
    e.preventDefault();
    drag = { mode: 'create', lane, px0: px, el: null, started: false, tA: 0, tB: 0 };
    startDrag(e, lane, 'create');
  }
});

function startDrag(e, captureEl, kind) {
  try { captureEl.setPointerCapture(e.pointerId); } catch { /* capture unsupported */ }
  document.body.classList.add('dragging', 'drag-' + kind);
  hoverEl = null;
  clearEmphasis();
  hideTooltip();
  addEventListener('pointermove', onDragMove);
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
}

function onDragMove(e) {
  lastEv = e;
  if (!dragRaf) dragRaf = requestAnimationFrame(applyDrag);
}

function applyDrag() {
  dragRaf = 0;
  if (!drag || !lastEv) return;
  const rect = drag.lane.getBoundingClientRect();
  const px = clamp(lastEv.clientX - rect.left, 0, rect.width);
  const t = invT(px);
  const minDur = 2 / view.pxPerMs;

  if (drag.mode === 'create') {
    if (!drag.started) {
      if (Math.abs(px - drag.px0) < 3) return;
      drag.started = true;
      drag.el = document.createElement('div');
      drag.el.className = 'region draft';
      drag.el.style.setProperty('--rc', `var(--c${state.lastColor})`);
      drag.lane.append(drag.el);
    }
    const a = Math.min(px, drag.px0), b = Math.max(px, drag.px0);
    drag.tA = invT(a);
    drag.tB = invT(b);
    drag.el.style.left = a + 'px';
    drag.el.style.width = Math.max(2, b - a) + 'px';
  } else if (drag.mode === 'move') {
    const r = drag.r, dur = r.end - r.start;
    r.start = clamp(t - drag.off, view.d0, view.d1 - dur);
    r.end = r.start + dur;
    drag.moved = true;
    drag.el.style.left = x(r.start) + 'px';
  } else if (drag.mode === 'resize-l') {
    const r = drag.r;
    r.start = clamp(t - drag.off, view.d0, r.end - minDur);
    drag.moved = true;
    drag.el.style.left = x(r.start) + 'px';
    drag.el.style.width = Math.max(2, x(r.end) - x(r.start)) + 'px';
    checkFit(drag.el);
  } else {
    const r = drag.r;
    r.end = clamp(t - drag.off, r.start + minDur, view.d1);
    drag.moved = true;
    drag.el.style.width = Math.max(2, x(r.end) - x(r.start)) + 'px';
    checkFit(drag.el);
  }
  if (drag.mode !== 'create' && editing === drag.r.id) syncEditorTimes();
}

function endDrag() {
  removeEventListener('pointermove', onDragMove);
  removeEventListener('pointerup', endDrag);
  removeEventListener('pointercancel', endDrag);
  document.body.classList.remove('dragging', 'drag-move', 'drag-resize', 'drag-create');
  if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; applyDrag(); }
  const d = drag;
  drag = null;
  lastEv = null;
  if (!d) return;

  if (d.mode === 'create') {
    if (!d.started) return;
    d.el.remove();
    if (d.tB - d.tA >= 3 / view.pxPerMs) {
      const track = state.tracks.find(t => t.id === d.lane.dataset.trackId);
      if (track) {
        track.regions.push({
          id: 'r' + state.seq++,
          start: Math.round(d.tA),
          end: Math.round(d.tB),
          label: '',
          color: state.lastColor,
        });
        track.regions.sort((a, b) => a.start - b.start);
      }
    }
  } else {
    if (!d.moved) { d.el.style.zIndex = ''; return; }
    d.r.start = Math.round(d.r.start);
    d.r.end = Math.round(d.r.end);
  }
  renderAll();
  persist();
}

/* Keyboard users can add a region from a focused lane, open the precise
   editor with Enter, and move or resize by 10 px (1 px with Shift). */

function keyboardTimeStep(e) {
  const px = e.shiftKey ? 1 : 10;
  return Math.max(1, Math.round(px / view.pxPerMs));
}

function createRegionFromKeyboard(lane) {
  const track = state.tracks.find(t => t.id === lane.dataset.trackId);
  if (!track) return;
  const span = view.d1 - view.d0;
  const start = Math.round(view.d0 + span * 0.4);
  const end = Math.max(start + 1, Math.round(view.d0 + span * 0.6));
  const region = {
    id: 'r' + state.seq++,
    start,
    end,
    label: '',
    color: state.lastColor,
  };
  track.regions.push(region);
  track.regions.sort((a, b) => a.start - b.start);
  renderAll();
  persist();
  const el = rowsEl.querySelector(`.region[data-id="${region.id}"]`);
  if (!el) return;
  const rect = el.getBoundingClientRect();
  openEditor(region.id, rect.left + rect.width / 2, rect.bottom);
}

rowsEl.addEventListener('keydown', e => {
  if (readOnly) return;
  const lane = e.target.closest('.lane');
  if (!lane) return;

  const regionElm = e.target.closest('.region');
  if (!regionElm) {
    if (e.target === lane && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      createRegionFromKeyboard(lane);
    }
    return;
  }

  const found = findRegion(regionElm.dataset.id);
  if (!found) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const rect = regionElm.getBoundingClientRect();
    openEditor(found.region.id, rect.left + rect.width / 2, rect.bottom);
    return;
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;

  e.preventDefault();
  const direction = e.key === 'ArrowLeft' ? -1 : 1;
  const delta = direction * keyboardTimeStep(e);
  const minDur = Math.max(1, Math.ceil(2 / view.pxPerMs));
  const r = found.region;
  const handle = e.target.closest('.hL, .hR');
  let focusSelector = null;

  if (handle?.classList.contains('hL')) {
    r.start = clamp(r.start + delta, Math.ceil(view.d0), r.end - minDur);
    focusSelector = '.hL';
  } else if (handle?.classList.contains('hR')) {
    r.end = clamp(r.end + delta, r.start + minDur, Math.floor(view.d1));
    focusSelector = '.hR';
  } else {
    const dur = r.end - r.start;
    r.start = clamp(r.start + delta, Math.ceil(view.d0), Math.floor(view.d1 - dur));
    r.end = r.start + dur;
  }

  found.track.regions.sort((a, b) => a.start - b.start);
  renderAll();
  persist();
  const next = rowsEl.querySelector(`.region[data-id="${r.id}"]`);
  (focusSelector ? next?.querySelector(focusSelector) : next)?.focus();
});

/* ========================= region editor ========================= */

let editing = null;
let editorClosedAt = 0;

function buildSwatchRow(host, onPick) {
  for (let s = 0; s < COLOR_COUNT; s++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch-btn';
    b.dataset.slot = s;
    b.style.setProperty('--rc', `var(--c${s})`);
    b.addEventListener('click', () => onPick(s));
    host.append(b);
  }
}

function markSwatchRow(host, s) {
  for (const b of host.children) {
    const sel = +b.dataset.slot === s;
    b.classList.toggle('sel', sel);
    b.setAttribute('aria-pressed', sel ? 'true' : 'false');
  }
}

function labelSwatchRow(host) {
  for (const b of host.children) {
    const s = +b.dataset.slot;
    const l = state.colorLabels[s];
    b.title = l ? `${l} (${COLOR_NAMES[s]})` : COLOR_NAMES[s];
    b.setAttribute('aria-label', b.title);
  }
}

function openEditor(id, cx, cy) {
  const f = findRegion(id);
  if (!f) return;
  closePointEditor();
  closeAxPop();
  editing = id;
  edLabel.value = f.region.label;
  markSwatchRow(edSwatches, f.region.color);
  labelSwatchRow(edSwatches);
  syncEditorTimes();
  edStart.classList.remove('invalid');
  edEnd.classList.remove('invalid');
  editorEl.hidden = false;
  const w = editorEl.offsetWidth, h = editorEl.offsetHeight;
  editorEl.style.left = Math.max(8, Math.min(cx, innerWidth - w - 12)) + 'px';
  editorEl.style.top = Math.max(8, Math.min(cy + 4, innerHeight - h - 12)) + 'px';
  hideTooltip();
  clearEmphasis();
  edLabel.focus();
  edLabel.select();
}

function syncEditorTimes() {
  const f = editing && findRegion(editing);
  if (!f) return;
  edStart.value = toLocalInput(f.region.start);
  edEnd.value = toLocalInput(f.region.end);
}

function closeEditor() {
  if (editorEl.hidden) return;
  editing = null;
  editorEl.hidden = true;
  editorClosedAt = performance.now();
  persist();
}

edLabel.addEventListener('input', () => {
  const f = editing && findRegion(editing);
  if (!f) return;
  f.region.label = edLabel.value;
  const el = rowsEl.querySelector(`.region[data-id="${editing}"]`);
  if (el) {
    el.querySelector('.r-label').textContent = f.region.label;
    el.setAttribute('aria-label', regionAriaLabel(f.region) + ' Press Enter to edit or use the arrow keys to move.');
    checkFit(el);
  }
  persist();
});
edLabel.addEventListener('keydown', e => { if (e.key === 'Enter') closeEditor(); });

function onTimeChange() {
  const f = editing && findRegion(editing);
  if (!f) return;
  const s = parseLocal(edStart.value), en = parseLocal(edEnd.value);
  const ok = s != null && en != null && s < en;
  edStart.classList.toggle('invalid', !ok);
  edEnd.classList.toggle('invalid', !ok);
  if (!ok) return;
  f.region.start = s;
  f.region.end = en;
  renderAll();
  persist();
}
edStart.addEventListener('change', onTimeChange);
edEnd.addEventListener('change', onTimeChange);

$('edDelete').addEventListener('click', () => {
  const f = editing && findRegion(editing);
  if (!f) return;
  detachAssociations('region', [f.region.id]);
  f.track.regions.splice(f.index, 1);
  closeEditor();
  renderAll();
  persist();
});
$('edDone').addEventListener('click', closeEditor);

rowsEl.addEventListener('contextmenu', e => {
  if (readOnly) return;
  const el = e.target.closest('.region');
  if (!el || el.classList.contains('draft')) return;
  e.preventDefault();
  openEditor(el.dataset.id, e.clientX, e.clientY);
});

rowsEl.addEventListener('dblclick', e => {
  if (readOnly) return;
  const el = e.target.closest('.region');
  if (!el || el.classList.contains('draft')) return;
  openEditor(el.dataset.id, e.clientX, e.clientY);
});

document.addEventListener('pointerdown', e => {
  if (!editorEl.hidden && !editorEl.contains(e.target)) closeEditor();
  if (!ptEditorEl.hidden && !ptEditorEl.contains(e.target)) closePointEditor();
  if (!axPopEl.hidden && !axPopEl.contains(e.target) && !e.target.closest('.ax-ramp')) closeAxPop();
  if (!shareEl.hidden && !shareEl.contains(e.target) && !btnShare.contains(e.target)) closeShare();
}, true);

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeEditor();
    closePointEditor();
    closeAxPop();
    closeShare();
    clearEmphasis();
    hideTooltip();
  }
});

/* ========================= image gallery ========================= */

function targetLabel(target) {
  if (!target) return 'Not associated';
  if (target.kind === 'region') {
    const found = findRegion(target.id);
    if (!found) return 'Not associated';
    const track = found.track.label.trim() || 'Untitled track';
    const region = found.region.label.trim() || 'Untitled block';
    return `${track} / ${region}`;
  }
  const point = findPoint(target.id);
  if (!point) return 'Not associated';
  const label = point.label.trim() || 'Untitled point';
  return `${label} (${pct(point.x)}, ${pct(point.y)})`;
}

function appendAssociationOptions(select, selected) {
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'Not associated';
  select.append(none);

  const regions = document.createElement('optgroup');
  regions.label = 'Timeline blocks';
  for (const track of state.tracks) {
    for (const region of track.regions) {
      const option = document.createElement('option');
      option.value = `region:${region.id}`;
      option.textContent = `${track.label.trim() || 'Untitled track'} / ${region.label.trim() || 'Untitled block'}`;
      regions.append(option);
    }
  }
  if (regions.children.length) select.append(regions);

  const points = document.createElement('optgroup');
  points.label = 'Spectrum and grid points';
  for (const point of state.plot.points) {
    const option = document.createElement('option');
    option.value = `point:${point.id}`;
    option.textContent = `${point.label.trim() || 'Untitled point'} (${pct(point.x)}, ${pct(point.y)})`;
    points.append(option);
  }
  if (points.children.length) select.append(points);
  select.value = selected ? `${selected.kind}:${selected.id}` : '';
}

function clearAssociationHighlight() {
  document.querySelectorAll('.association-hot').forEach(el => el.classList.remove('association-hot'));
}

function showAssociationHighlight(target) {
  clearAssociationHighlight();
  if (!target) return;
  const host = target.kind === 'region' && !isPlot() ? rowsEl
    : target.kind === 'point' && isPlot() ? pointsEl : null;
  host?.querySelector(`[data-id="${CSS.escape(target.id)}"]`)?.classList.add('association-hot');
}

function renderGallery() {
  clearAssociationHighlight();
  const count = state.images.length;
  galleryEl.hidden = invalidEmbed || (readOnly && count === 0);
  if (galleryEl.hidden) return;
  gallerySummaryEl.textContent = count
    ? `${count} image${count === 1 ? '' : 's'} · associate each with a timeline block, spectrum point, or grid point.`
    : 'Upload images and associate them with a block or point.';
  galleryEmptyEl.hidden = readOnly || count > 0;
  imageGridEl.hidden = count === 0;
  imageGridEl.innerHTML = '';

  for (const item of state.images) {
    const card = document.createElement('article');
    card.className = 'image-card';
    card.dataset.id = item.id;
    card.setAttribute('role', 'listitem');
    const image = document.createElement('img');
    image.src = item.src;
    image.alt = item.name;
    image.loading = 'lazy';
    image.addEventListener('load', scheduleEmbedSizeReport, { once: true });
    if (item.width && item.height) {
      image.width = item.width;
      image.height = item.height;
    }

    const meta = document.createElement('div');
    meta.className = 'image-meta';
    const name = document.createElement('div');
    name.className = 'image-name';
    name.textContent = item.name;
    name.title = item.name;
    meta.append(name);

    if (readOnly) {
      if (item.target) {
        const association = document.createElement('div');
        association.className = 'image-association';
        association.textContent = targetLabel(item.target);
        meta.append(association);
      }
    } else {
      const actions = document.createElement('div');
      actions.className = 'image-actions';
      const select = document.createElement('select');
      select.className = 'image-target';
      select.setAttribute('aria-label', `Associate ${item.name} with a chart item`);
      appendAssociationOptions(select, item.target);
      select.addEventListener('change', () => {
        if (!select.value) item.target = null;
        else {
          const [kind, id] = select.value.split(':');
          item.target = { kind, id };
        }
        renderAll();
        persist();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn image-remove';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${item.name}`);
      remove.addEventListener('click', () => {
        state.images = state.images.filter(img => img.id !== item.id);
        renderAll();
        persist();
      });
      actions.append(select, remove);
      meta.append(actions);
    }
    card.append(image, meta);
    card.addEventListener('pointerenter', () => showAssociationHighlight(item.target));
    card.addEventListener('pointerleave', clearAssociationHighlight);
    card.addEventListener('focusin', () => showAssociationHighlight(item.target));
    card.addEventListener('focusout', e => { if (!card.contains(e.relatedTarget)) clearAssociationHighlight(); });
    imageGridEl.append(card);
  }
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read image'));
    reader.readAsDataURL(blob);
  });
}

function decodeImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Unsupported image'));
    image.src = src;
  });
}

async function prepareImage(file) {
  if (!file.type.startsWith('image/') || file.size > MAX_IMAGE_BYTES) throw new Error('Unsupported image');
  let src = await readAsDataUrl(file);
  const decoded = await decodeImage(src);
  let width = decoded.naturalWidth, height = decoded.naturalHeight;
  if (!width || !height) throw new Error('Unsupported image');

  const shouldOptimize = file.type !== 'image/gif' && (Math.max(width, height) > MAX_IMAGE_EDGE || file.size > 1200 * 1024);
  if (shouldOptimize) {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not optimize image');
    context.drawImage(decoded, 0, 0, width, height);
    src = canvas.toDataURL('image/webp', 0.86);
  }
  return { id: 'i' + state.seq++, name: file.name || 'Untitled image', src, width, height, target: null };
}

function chooseImages() {
  if (!readOnly) fileImages.click();
}

$('btnImages').addEventListener('click', chooseImages);
$('galleryAdd').addEventListener('click', chooseImages);
galleryEmptyEl.addEventListener('click', chooseImages);

fileImages.addEventListener('change', async () => {
  const files = [...fileImages.files];
  fileImages.value = '';
  if (!files.length) return;
  const settled = await Promise.allSettled(files.map(prepareImage));
  const added = settled.filter(result => result.status === 'fulfilled').map(result => result.value);
  state.images.push(...added);
  renderAll();
  const saved = persistNow();
  const rejected = settled.length - added.length;
  if (!saved && added.length) toast('Images added, but browser storage is full — export to keep them');
  else if (added.length && rejected) toast(`${added.length} added · ${rejected} couldn’t be read`);
  else if (added.length) toast(`${added.length} image${added.length === 1 ? '' : 's'} added`);
  else toast('Couldn’t add those images');
});

/* ========================= export / import / share ========================= */

const btnExport = $('btnExport'), btnImport = $('btnImport'), btnShare = $('btnShare');
const fileImport = $('fileImport'), shareEl = $('share'), toastEl = $('toast');
const shLink = $('shLink'), shEmbed = $('shEmbed'), bannerEl = $('banner');

let toastT = 0;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { toastEl.hidden = true; }, 2600);
}

btnExport.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(serializeDoc(true), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date(), p = n => String(n).padStart(2, '0');
  a.href = url;
  a.download = `${isPlot() ? state.mode : 'timeline'}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

btnImport.addEventListener('click', () => fileImport.click());

fileImport.addEventListener('change', async () => {
  const f = fileImport.files[0];
  fileImport.value = '';
  if (!f) return;
  try {
    const st = parseDoc(JSON.parse(await f.text()));
    const previousState = state;
    closeEditor();
    closePointEditor();
    closeAxPop();
    state = st;
    try {
      applyMode();
      renderAll();
    } catch (err) {
      state = previousState;
      applyMode();
      renderAll();
      throw err;
    }
    persist();
    toast('Chart imported');
  } catch {
    toast('Couldn’t import — not a valid Timelines JSON file');
  }
});

function shareUrl(embed) {
  const enc = b64urlEncode(JSON.stringify(serializeDoc(false)));
  return location.href.split('#')[0] + '#' + (embed ? 'embed=1&' : '') + 'd=' + enc;
}

function embedSnippet() {
  const legendCount = [...usedColors()].filter(s => state.colorLabels[s]).length;
  const fallbackLegendH = legendCount ? 16 + legendCount * 30 + (legendCount - 1) * 8 : 0;
  const fallbackGalleryH = state.images.length ? 92 + Math.ceil(state.images.length / 3) * 230 : 0;
  /* A rough first paint only — the embed reports its real height by postMessage. */
  const h = fallbackLegendH + fallbackGalleryH + (isPlot()
    ? 22 + 34 + (is1D() ? 168 : 480) + 34 + 22
    : 46 + Math.max(state.tracks.length * 52, 56) + 4);
  const src = shareUrl(true);
  return `<iframe src="${esc(src)}" style="width:100%;height:${h}px;border:1px solid #d0d0ca;border-radius:10px" loading="lazy" title="Timeline"></iframe>
<script>(function(s){var f=s.previousElementSibling,o=new URL(f.src,location.href).origin;addEventListener("message",function(e){var d=e.data;if(e.source===f.contentWindow&&e.origin===o&&d&&d.type==="timelines:resize"&&Number.isFinite(d.height)){f.style.height=Math.max(1,Math.min(20000,Math.ceil(d.height)))+"px";}});})(document.currentScript);</script>`;
}

function openShare() {
  shLink.value = shareUrl(false);
  shEmbed.value = embedSnippet();
  shareEl.hidden = false;
  const r = btnShare.getBoundingClientRect();
  const w = shareEl.offsetWidth;
  shareEl.style.left = clamp(r.right - w, 8, Math.max(8, innerWidth - w - 8)) + 'px';
  shareEl.style.top = Math.min(r.bottom + 8, innerHeight - shareEl.offsetHeight - 8) + 'px';
}

function closeShare() { shareEl.hidden = true; }

btnShare.addEventListener('click', () => { shareEl.hidden ? openShare() : closeShare(); });

async function copyText(text, btn, src) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { /* use selection fallback */ }
  if (!ok && src) {
    src.focus();
    src.select();
    try { ok = document.execCommand('copy'); } catch { /* copy remains unsuccessful */ }
  }
  const old = btn.textContent;
  btn.textContent = ok ? 'Copied' : 'Copy failed';
  btn.disabled = true;
  setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 1200);
}

$('shCopyLink').addEventListener('click', e => copyText(shLink.value, e.currentTarget, shLink));
$('shCopyEmbed').addEventListener('click', e => copyText(shEmbed.value, e.currentTarget, shEmbed));

/* track removal */

const confirmRemoveEl = $('confirmRemove');
const cfRemoveText = $('cfRemoveText');
let pendingTrackRemoval = null;

function removeTrack(track) {
  detachAssociations('region', new Set(track.regions.map(r => r.id)));
  state.tracks = state.tracks.filter(t => t !== track);
  if (editing && !findRegion(editing)) closeEditor();
  renderAll();
  persist();
}

function requestTrackRemoval(track) {
  if (track.regions.length === 0) {
    removeTrack(track);
    return;
  }
  pendingTrackRemoval = track;
  const count = track.regions.length;
  cfRemoveText.textContent =
    `This track contains ${count} ${count === 1 ? 'region' : 'regions'}. Removing it can’t be undone.`;
  confirmRemoveEl.showModal();
}

$('cfRemoveCancel').addEventListener('click', () => confirmRemoveEl.close());
$('cfRemoveConfirm').addEventListener('click', () => {
  const track = pendingTrackRemoval;
  confirmRemoveEl.close();
  if (track && state.tracks.includes(track)) removeTrack(track);
});
confirmRemoveEl.addEventListener('close', () => { pendingTrackRemoval = null; });

/* clear */

const confirmClearEl = $('confirmClear');

/* Clear resets only the chart you are looking at — the others keep their data. */

$('btnClear').addEventListener('click', () => {
  closeEditor();
  closePointEditor();
  closeAxPop();
  closeShare();
  $('cfClearTitle').textContent = isPlot() ? 'Clear chart?' : 'Clear timeline?';
  $('cfClearText').textContent = isPlot()
    ? 'All points and axis labels will be removed. Associated images will stay in the gallery without an association. This can’t be undone.'
    : 'All tracks and regions will be removed. Associated images will stay in the gallery without an association. This can’t be undone.';
  confirmClearEl.showModal();
});

$('cfCancel').addEventListener('click', () => confirmClearEl.close());

$('cfConfirm').addEventListener('click', () => {
  confirmClearEl.close();
  closeEditor();
  closePointEditor();
  if (isPlot()) {
    detachAssociations('point', new Set(state.plot.points.map(p => p.id)));
    state.plot = seedPlot();
  } else {
    detachAssociations('region', new Set(state.tracks.flatMap(t => t.regions.map(r => r.id))));
    seedTracks(state);
  }
  renderAll();
  persist();
  toast(isPlot() ? 'Chart cleared' : 'Timeline cleared');
});

/* shared-view banner */

function leaveSharedView() {
  readOnly = false;
  document.body.classList.remove('readonly');
  bannerEl.hidden = true;
  history.replaceState(null, '', location.pathname + location.search);
}

$('bnCopy').addEventListener('click', () => {
  leaveSharedView();
  renderAll();
  persist();
  toast('Copied — edits now save in this browser');
});

$('bnMine').addEventListener('click', () => {
  state = load() || seed();
  leaveSharedView();
  applyMode();
  renderAll();
});

/* ========================= tracks ========================= */

$('addTrack').addEventListener('click', () => {
  state.tracks.push({ id: 't' + state.seq++, label: '', regions: [] });
  renderAll();
  persist();
  const inputs = rowsEl.querySelectorAll('.t-label');
  inputs[inputs.length - 1]?.focus();
});

/* ========================= plot: spectrum & field ========================= */

const plotEl = $('plot'), fieldEl = $('field'), pointsEl = $('points'), plHintEl = $('plHint');
const ptEditorEl = $('ptEditor'), ptLabelEl = $('ptLabel'), ptSwatches = $('ptSwatches');
const ptXEl = $('ptX'), ptYEl = $('ptY'), ptYField = $('ptYField');
const axPopEl = $('axPop'), axFromEl = $('axFrom'), axToEl = $('axTo');
const modesEl = $('modes'), btnGrid = $('btnGrid');

function axisName(k) {
  return state.plot.axes[k].label.trim() || k.toUpperCase();
}

function coordText(p) {
  const s = `${axisName('x')} ${pct(p.x)}`;
  return is1D() ? s : `${s} · ${axisName('y')} ${pct(p.y)}`;
}

function pointAriaLabel(p) {
  return `${p.label.trim() || 'Untitled point'}, ${coordText(p)}.`;
}

function renderPlot() {
  const axes = state.plot.axes;
  for (const k of ['x', 'y']) {
    plotEl.style.setProperty(`--${k}a`, `var(--c${axes[k].c0})`);
    plotEl.style.setProperty(`--${k}b`, `var(--c${axes[k].c1})`);
  }
  for (const inp of plotEl.querySelectorAll('.ax-label')) {
    const axis = axes[inp.dataset.axis];
    inp.value = axis.label;
    inp.readOnly = readOnly;
    sizeChipInput(inp);
    inp.closest('.axchip').hidden = readOnly && !axis.label.trim();
  }
  for (const inp of plotEl.querySelectorAll('.pole')) {
    const v = axes[inp.dataset.axis][inp.dataset.end];
    inp.value = v;
    inp.readOnly = readOnly;
    inp.hidden = readOnly && !v.trim();
  }
  for (const b of plotEl.querySelectorAll('.ax-ramp')) b.disabled = readOnly;
  plotEl.classList.toggle('nogrid', !state.plot.grid);
  if (readOnly) {
    fieldEl.removeAttribute('tabindex');
    fieldEl.removeAttribute('role');
    fieldEl.removeAttribute('aria-label');
  } else {
    fieldEl.tabIndex = 0;
    fieldEl.setAttribute('role', 'group');
    fieldEl.setAttribute('aria-label', `${is1D() ? 'Spectrum' : 'Grid'} plot. Press Enter to place a point.`);
  }
  renderPoints();
}

/* In 1D every point sits on the ramp, so labels alternate above and below in
   x order to keep neighbours legible. In 2D they sit beside the dot and flip
   to the left when they would otherwise run past the edge of the field. */

const LABEL_GAP = 25; // .pt-label offset from the dot, in px

function renderPoints() {
  hoverEl = null;
  hideTooltip();
  pointsEl.innerHTML = '';
  const oneD = is1D();
  const list = oneD ? [...state.plot.points].sort((a, b) => a.x - b.x) : state.plot.points;
  let i = 0;
  for (const p of list) {
    pointsEl.append(pointEl(p, oneD ? (i++ % 2 === 0 ? 'above' : 'below') : p.x > 0.78 ? 'flip' : ''));
  }
  if (!oneD) fitPointLabels();
}

/* The guess above avoids a flash; this corrects it once widths are known. */
let fitPtRaf = 0;
function fitPointLabels() {
  cancelAnimationFrame(fitPtRaf);
  fitPtRaf = requestAnimationFrame(() => {
    const w = fieldEl.clientWidth;
    for (const el of pointsEl.children) {
      const lab = el.querySelector('.pt-label');
      if (!lab || !lab.textContent) continue;
      el.classList.toggle('flip', overflowsRight(parseFloat(el.style.left) / 100, lab.offsetWidth, w));
    }
  });
}

function overflowsRight(x, labelW, fieldW) {
  return x * fieldW + LABEL_GAP + labelW > fieldW;
}

function pointEl(p, placement) {
  const el = document.createElement('div');
  el.className = 'pt' + (placement ? ' ' + placement : '');
  el.dataset.id = p.id;
  el.dataset.color = p.color;
  el.style.setProperty('--rc', `var(--c${p.color})`);
  el.style.left = (p.x * 100).toFixed(3) + '%';
  el.style.top = (is1D() ? 50 : (1 - p.y) * 100).toFixed(3) + '%';
  el.setAttribute('role', 'group');
  el.setAttribute(
    'aria-label',
    pointAriaLabel(p) + (readOnly ? '' : ' Press Enter to edit or use the arrow keys to move.')
  );
  if (!readOnly) el.tabIndex = 0;
  const dot = document.createElement('span');
  dot.className = 'pt-dot';
  const lab = document.createElement('span');
  lab.className = 'pt-label';
  lab.textContent = p.label;
  el.append(dot, lab);
  const imageCount = attachmentCount('point', p.id);
  if (imageCount) {
    const badge = document.createElement('span');
    badge.className = 'image-count';
    badge.textContent = imageCount;
    badge.title = `${imageCount} associated image${imageCount === 1 ? '' : 's'}`;
    el.append(badge);
  }
  return el;
}

function addPoint(x, y, edit) {
  const p = { id: 'p' + state.seq++, x: round4(x), y: round4(y), label: '', color: state.lastColor };
  state.plot.points.push(p);
  renderAll();
  persist();
  const el = pointsEl.querySelector(`.pt[data-id="${p.id}"]`);
  if (!el) return;
  if (!edit) { el.focus(); return; }
  const rect = el.getBoundingClientRect();
  openPointEditor(p.id, rect.left + rect.width / 2, rect.bottom);
}

function deletePoint(id) {
  const i = state.plot.points.findIndex(p => p.id === id);
  if (i < 0) return;
  detachAssociations('point', [id]);
  state.plot.points.splice(i, 1);
  if (ptEditing === id) closePointEditor();
  renderAll();
  persist();
  fieldEl.focus(); // the deleted point held focus
}

/* ---- placing ---- */

fieldEl.addEventListener('dblclick', e => {
  if (readOnly) return;
  const el = e.target.closest('.pt');
  if (el) { openPointEditor(el.dataset.id, e.clientX, e.clientY); return; }
  const rect = fieldEl.getBoundingClientRect();
  let nx = clamp((e.clientX - rect.left) / (rect.width || 1), 0, 1);
  let ny = is1D() ? 0.5 : clamp(1 - (e.clientY - rect.top) / (rect.height || 1), 0, 1);
  if (e.shiftKey) { nx = snapV(nx); if (!is1D()) ny = snapV(ny); }
  addPoint(nx, ny);
});

fieldEl.addEventListener('contextmenu', e => {
  if (readOnly) return;
  const el = e.target.closest('.pt');
  if (!el) return;
  e.preventDefault();
  openPointEditor(el.dataset.id, e.clientX, e.clientY);
});

fieldEl.addEventListener('keydown', e => {
  if (readOnly || e.target !== fieldEl) return;
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  addPoint(0.5, 0.5, true);
});

/* ---- dragging ----
   Shift snaps to the grid, alt/option slows the pointer down. The continuous
   position is kept alongside the committed one so releasing a modifier resumes
   smoothly instead of jumping. Only a transform moves during the drag. */

let ptDrag = null, ptRaf = 0, ptLastEv = null;

fieldEl.addEventListener('pointerdown', e => {
  if (readOnly || e.button !== 0) return;
  const el = e.target.closest('.pt');
  if (!el) return;
  const p = findPoint(el.dataset.id);
  if (!p) return;
  e.preventDefault();
  el.focus();
  ptDrag = {
    el, p,
    px: e.clientX, py: e.clientY,
    ax: p.x, ay: p.y,
    cx: p.x, cy: p.y,
    sx: p.x, sy: p.y,
    labW: el.querySelector('.pt-label').offsetWidth,
    fine: e.altKey, moved: false,
  };
  ptLastEv = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey, altKey: e.altKey };
  el.classList.add('is-drag');
  try { el.setPointerCapture(e.pointerId); } catch { /* capture unsupported */ }
  document.body.classList.add('dragging', 'drag-move');
  hoverEl = null;
  clearEmphasis();
  hideTooltip();
  addEventListener('pointermove', onPtMove);
  addEventListener('pointerup', endPtDrag);
  addEventListener('pointercancel', endPtDrag);
  addEventListener('keydown', onPtModifier);
  addEventListener('keyup', onPtModifier);
});

function onPtMove(e) {
  ptLastEv = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey, altKey: e.altKey };
  if (!ptRaf) ptRaf = requestAnimationFrame(applyPtDrag);
}

/* Pressing or releasing shift/alt mid-drag re-applies without pointer movement. */
function onPtModifier(e) {
  if (!ptDrag || !ptLastEv || (e.key !== 'Shift' && e.key !== 'Alt')) return;
  ptLastEv = { clientX: ptLastEv.clientX, clientY: ptLastEv.clientY, shiftKey: e.shiftKey, altKey: e.altKey };
  if (!ptRaf) ptRaf = requestAnimationFrame(applyPtDrag);
}

function applyPtDrag() {
  ptRaf = 0;
  const d = ptDrag, e = ptLastEv;
  if (!d || !e) return;
  const rect = fieldEl.getBoundingClientRect();
  const w = rect.width || 1, h = rect.height || 1;
  if (e.altKey !== d.fine) {
    d.px = e.clientX; d.py = e.clientY;
    d.ax = d.cx; d.ay = d.cy;
    d.fine = e.altKey;
  }
  const k = d.fine ? FINE_DRAG : 1;
  d.cx = clamp(d.ax + (e.clientX - d.px) * k / w, 0, 1);
  d.cy = clamp(d.ay - (e.clientY - d.py) * k / h, 0, 1);
  const oneD = is1D();
  const nx = e.shiftKey ? snapV(d.cx) : d.cx;
  const ny = oneD ? d.p.y : e.shiftKey ? snapV(d.cy) : d.cy;
  plotEl.classList.toggle('snapping', e.shiftKey);
  if (nx === d.p.x && ny === d.p.y) return;
  d.p.x = nx;
  d.p.y = ny;
  d.moved = true;
  d.el.style.transform = `translate(${((nx - d.sx) * w).toFixed(2)}px, ${(-(ny - d.sy) * h).toFixed(2)}px)`;
  if (!oneD) d.el.classList.toggle('flip', overflowsRight(nx, d.labW, w));
  readoutEl.textContent = coordText(d.p);
}

function endPtDrag() {
  removeEventListener('pointermove', onPtMove);
  removeEventListener('pointerup', endPtDrag);
  removeEventListener('pointercancel', endPtDrag);
  removeEventListener('keydown', onPtModifier);
  removeEventListener('keyup', onPtModifier);
  document.body.classList.remove('dragging', 'drag-move');
  plotEl.classList.remove('snapping');
  if (ptRaf) { cancelAnimationFrame(ptRaf); ptRaf = 0; applyPtDrag(); }
  const d = ptDrag;
  ptDrag = null;
  ptLastEv = null;
  if (!d) return;
  d.el.classList.remove('is-drag');
  d.el.style.transform = '';
  if (!d.moved) { renderReadout(); return; }
  d.p.x = round4(d.p.x);
  d.p.y = round4(d.p.y);
  renderAll();
  persist();
  pointsEl.querySelector(`.pt[data-id="${d.p.id}"]`)?.focus();
}

/* ---- keyboard ----
   Arrows nudge, alt/option nudges finer, shift jumps to the next grid line. */

function stepToGrid(v, dir) {
  if (!dir) return v;
  const n = v / PLOT_SNAP;
  const next = dir > 0 ? Math.floor(n + 1e-6) + 1 : Math.ceil(n - 1e-6) - 1;
  return clamp(next * PLOT_SNAP, 0, 1);
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

pointsEl.addEventListener('keydown', e => {
  if (readOnly) return;
  const el = e.target.closest('.pt');
  if (!el) return;
  const p = findPoint(el.dataset.id);
  if (!p) return;

  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    openPointEditor(p.id, rect.left + rect.width / 2, rect.bottom);
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    deletePoint(p.id);
    return;
  }

  const dir = ARROWS[e.key];
  if (!dir) return;
  e.preventDefault();
  if (is1D() && dir[1]) return;
  const step = e.altKey ? KEY_STEP_FINE : KEY_STEP;
  const nx = e.shiftKey ? stepToGrid(p.x, dir[0]) : clamp(p.x + dir[0] * step, 0, 1);
  const ny = is1D() ? p.y : e.shiftKey ? stepToGrid(p.y, dir[1]) : clamp(p.y + dir[1] * step, 0, 1);
  if (nx === p.x && ny === p.y) return;
  p.x = round4(nx);
  p.y = round4(ny);
  renderPoints();
  persist();
  pointsEl.querySelector(`.pt[data-id="${p.id}"]`)?.focus();
});

/* ---- hover ---- */

pointsEl.addEventListener('pointerover', e => {
  if (ptDrag) return;
  const el = e.target.closest('.pt');
  if (!el) return;
  const p = findPoint(el.dataset.id);
  if (!p) return;
  hoverEl = el;
  emphasize(p.color, el);
  buildPointTooltip(p);
  tooltipEl.hidden = false;
  positionTooltip(e);
});

pointsEl.addEventListener('pointerout', e => {
  const el = e.target.closest('.pt');
  if (el && (!e.relatedTarget || !el.contains(e.relatedTarget))) {
    hoverEl = null;
    clearEmphasis();
    hideTooltip();
  }
});

pointsEl.addEventListener('pointermove', e => {
  if (hoverEl && !ptDrag && !tooltipEl.hidden) positionTooltip(e);
});

function buildPointTooltip(p) {
  tooltipEl.innerHTML = '';
  const title = document.createElement('div');
  title.className = 'tt-title' + (p.label ? '' : ' tt-untitled');
  title.textContent = p.label || 'Untitled point';
  const coords = document.createElement('div');
  coords.className = 'tt-time';
  coords.textContent = coordText(p);
  tooltipEl.append(title, coords);
  const colorLabel = state.colorLabels[p.color];
  if (colorLabel) {
    const meta = document.createElement('div');
    meta.className = 'tt-meta';
    const sw = document.createElement('span');
    sw.className = 'tt-swatch';
    sw.style.setProperty('--rc', `var(--c${p.color})`);
    meta.append(sw, document.createTextNode(colorLabel));
    tooltipEl.append(meta);
  }
}

/* ---- axis labels & colors ---- */

plotEl.addEventListener('input', e => {
  const t = e.target;
  const axis = state.plot.axes[t.dataset.axis];
  if (!axis) return;
  if (t.classList.contains('ax-label')) {
    axis.label = t.value;
    sizeChipInput(t);
  } else if (t.classList.contains('pole')) {
    axis[t.dataset.end] = t.value;
  } else {
    return;
  }
  persist();
});

plotEl.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.target.classList.contains('ax-label') || e.target.classList.contains('pole'))) {
    e.target.blur();
  }
});

let axEditing = null, axTrigger = null;

function setAxisColor(end, slot) {
  const axis = axEditing && state.plot.axes[axEditing];
  if (!axis) return;
  axis[end] = slot;
  markSwatchRow(end === 'c0' ? axFromEl : axToEl, slot);
  renderPlot();
  persist();
}

function openAxPop(axis, btn) {
  closeEditor();
  closePointEditor();
  axEditing = axis;
  axTrigger = btn;
  const a = state.plot.axes[axis];
  markSwatchRow(axFromEl, a.c0);
  markSwatchRow(axToEl, a.c1);
  labelSwatchRow(axFromEl);
  labelSwatchRow(axToEl);
  axPopEl.setAttribute('aria-label', `${axis === 'x' ? 'Horizontal' : 'Vertical'} axis colors`);
  axPopEl.hidden = false;
  const r = btn.getBoundingClientRect();
  const w = axPopEl.offsetWidth, h = axPopEl.offsetHeight;
  axPopEl.style.left = clamp(r.left, 8, Math.max(8, innerWidth - w - 8)) + 'px';
  axPopEl.style.top = clamp(r.bottom + 6, 8, Math.max(8, innerHeight - h - 8)) + 'px';
  axFromEl.firstChild?.focus();
}

function closeAxPop() {
  if (axPopEl.hidden) return;
  const hadFocus = axPopEl.contains(document.activeElement);
  axPopEl.hidden = true;
  axEditing = null;
  if (hadFocus) axTrigger?.focus();
  axTrigger = null;
}

plotEl.addEventListener('click', e => {
  const btn = e.target.closest('.ax-ramp');
  if (!btn || btn.disabled) return;
  if (!axPopEl.hidden && axEditing === btn.dataset.axis) closeAxPop();
  else openAxPop(btn.dataset.axis, btn);
});

/* ---- point editor ---- */

let ptEditing = null;

function openPointEditor(id, cx, cy) {
  if (readOnly) return;
  const p = findPoint(id);
  if (!p) return;
  closeEditor();
  closeAxPop();
  ptEditing = id;
  ptLabelEl.value = p.label;
  markSwatchRow(ptSwatches, p.color);
  labelSwatchRow(ptSwatches);
  ptYField.hidden = is1D();
  syncPointFields();
  ptXEl.classList.remove('invalid');
  ptYEl.classList.remove('invalid');
  ptEditorEl.hidden = false;
  const w = ptEditorEl.offsetWidth, h = ptEditorEl.offsetHeight;
  ptEditorEl.style.left = Math.max(8, Math.min(cx, innerWidth - w - 12)) + 'px';
  ptEditorEl.style.top = Math.max(8, Math.min(cy + 4, innerHeight - h - 12)) + 'px';
  hideTooltip();
  clearEmphasis();
  ptLabelEl.focus();
  ptLabelEl.select();
}

function syncPointFields() {
  const p = ptEditing && findPoint(ptEditing);
  if (!p) return;
  ptXEl.value = (p.x * 100).toFixed(1);
  ptYEl.value = (p.y * 100).toFixed(1);
}

function closePointEditor() {
  if (ptEditorEl.hidden) return;
  ptEditing = null;
  ptEditorEl.hidden = true;
  persist();
}

ptLabelEl.addEventListener('input', () => {
  const p = ptEditing && findPoint(ptEditing);
  if (!p) return;
  p.label = ptLabelEl.value;
  const el = pointsEl.querySelector(`.pt[data-id="${p.id}"]`);
  if (el) {
    el.querySelector('.pt-label').textContent = p.label;
    el.setAttribute('aria-label', pointAriaLabel(p) + ' Press Enter to edit or use the arrow keys to move.');
    if (!is1D()) fitPointLabels();
  }
  persist();
});
ptLabelEl.addEventListener('keydown', e => { if (e.key === 'Enter') closePointEditor(); });

function onPointCoordChange() {
  const p = ptEditing && findPoint(ptEditing);
  if (!p) return;
  const vx = parseFloat(ptXEl.value), vy = parseFloat(ptYEl.value);
  const okX = Number.isFinite(vx), okY = Number.isFinite(vy) || is1D();
  ptXEl.classList.toggle('invalid', !okX);
  ptYEl.classList.toggle('invalid', !okY);
  if (okX) p.x = round4(clamp(vx / 100, 0, 1));
  if (okY && !is1D()) p.y = round4(clamp(vy / 100, 0, 1));
  if (!okX && !okY) return;
  renderAll();
  persist();
  syncPointFields();
}
ptXEl.addEventListener('change', onPointCoordChange);
ptYEl.addEventListener('change', onPointCoordChange);

$('ptDelete').addEventListener('click', () => {
  if (ptEditing) deletePoint(ptEditing);
});
$('ptDone').addEventListener('click', closePointEditor);

/* ---- mode switching & grid ---- */

function applyMode() {
  for (const m of MODES) document.body.classList.toggle('mode-' + m, state.mode === m);
  chartEl.hidden = isPlot();
  plotEl.hidden = !isPlot();
  btnGrid.hidden = !isPlot();
  for (const b of modesEl.children) {
    const on = b.dataset.mode === state.mode;
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
  }
  plotEl.setAttribute('aria-labelledby', state.mode === 'field' ? 'tabField' : 'tabSpectrum');
  syncGridBtn();
}

function setMode(m) {
  if (!MODES.includes(m) || state.mode === m) return;
  closeEditor();
  closePointEditor();
  closeAxPop();
  closeShare();
  state.mode = m;
  applyMode();
  renderAll();
  persist();
}

modesEl.addEventListener('click', e => {
  const b = e.target.closest('.mode-btn');
  if (b) setMode(b.dataset.mode);
});

modesEl.addEventListener('keydown', e => {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1
    : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  const list = [...modesEl.children];
  if (e.key === 'Home' || e.key === 'End') {
    e.preventDefault();
    const next = e.key === 'Home' ? list[0] : list[list.length - 1];
    setMode(next.dataset.mode);
    next.focus();
    return;
  }
  if (!step) return;
  e.preventDefault();
  const i = list.indexOf(document.activeElement);
  const next = list[(Math.max(0, i) + step + list.length) % list.length];
  setMode(next.dataset.mode);
  next.focus();
});

function syncGridBtn() {
  btnGrid.setAttribute('aria-pressed', state.plot.grid ? 'true' : 'false');
  btnGrid.title = state.plot.grid ? 'Hide the grid' : 'Show the grid';
}

btnGrid.addEventListener('click', () => {
  state.plot.grid = !state.plot.grid;
  plotEl.classList.toggle('nogrid', !state.plot.grid);
  syncGridBtn();
  persist();
});

/* ========================= init ========================= */

/* Plot points lay out in percentages, so only the timeline needs a re-measure. */
let resizeRaf = 0;
addEventListener('resize', () => {
  if (isPlot() || resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; renderAll(); });
});

addEventListener('hashchange', () => location.reload());

document.body.classList.toggle('readonly', readOnly);
document.body.classList.toggle('embed', embedMode);
document.body.classList.toggle('embed-invalid', invalidEmbed);
bannerEl.hidden = !(sharedState && !embedMode);
embedErrorEl.hidden = !invalidEmbed;
if (bootErr && !invalidEmbed) toast('Couldn’t read the shared link — showing your local chart');

buildSwatchRow(edSwatches, s => {
  const f = editing && findRegion(editing);
  if (!f) return;
  f.region.color = s;
  state.lastColor = s;
  markSwatchRow(edSwatches, s);
  renderAll();
  persist();
});
buildSwatchRow(ptSwatches, s => {
  const p = ptEditing && findPoint(ptEditing);
  if (!p) return;
  p.color = s;
  state.lastColor = s;
  markSwatchRow(ptSwatches, s);
  renderAll();
  persist();
});
buildSwatchRow(axFromEl, s => setAxisColor('c0', s));
buildSwatchRow(axToEl, s => setAxisColor('c1', s));

applyMode();
renderAll();

if (embedMode && 'ResizeObserver' in window) {
  const embedObserver = new ResizeObserver(scheduleEmbedSizeReport);
  embedObserver.observe(invalidEmbed ? embedErrorEl : legendEl);
  if (!invalidEmbed) {
    embedObserver.observe(chartEl);
    embedObserver.observe(plotEl);
    embedObserver.observe(galleryEl);
  }
}
