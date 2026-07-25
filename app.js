'use strict';

/* ========================= constants ========================= */

const LS_KEY = 'timelines.v1';
const COLOR_NAMES = ['Blue', 'Green', 'Magenta', 'Yellow', 'Aqua', 'Orange', 'Violet', 'Red'];
const COLOR_COUNT = COLOR_NAMES.length;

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

function seed() {
  const st = { seq: 1, lastColor: 0, colorLabels: {}, tracks: [] };
  for (let i = 0; i < 3; i++) st.tracks.push({ id: 't' + st.seq++, label: '', regions: [] });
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

/* Portable document format (v1) — used by JSON export/import and share links.
   start/end accept epoch ms or any Date-parsable string. */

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
  const doc = { app: 'timelines', version: 1, colorLabels: {}, tracks: [] };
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
  return doc;
}

function parseDoc(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.tracks)) throw new Error('not a timeline document');
  const st = { seq: 1, lastColor: 0, colorLabels: {}, tracks: [] };
  if (doc.colorLabels && typeof doc.colorLabels === 'object') {
    for (const [k, v] of Object.entries(doc.colorLabels)) {
      const s = +k;
      if (Number.isInteger(s) && s >= 0 && s < COLOR_COUNT && typeof v === 'string' && v.trim()) {
        st.colorLabels[s] = v.trim();
      }
    }
  }
  for (const t of doc.tracks) {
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
    track.regions.sort((a, b) => a.start - b.start);
    st.tracks.push(track);
  }
  return st;
}

/* A share link carries the whole timeline in the hash: #d=<base64url JSON>, plus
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
  ? { seq: 1, lastColor: 0, colorLabels: {}, tracks: [] }
  : sharedState || load() || seed();

let saveT = 0;
function persist() {
  if (readOnly) return;
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* storage full or blocked */ }
  }, 150);
}
addEventListener('pagehide', () => {
  if (readOnly) return;
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
});

function findRegion(id) {
  for (const track of state.tracks) {
    const index = track.regions.findIndex(r => r.id === id);
    if (index >= 0) return { track, region: track.regions[index], index };
  }
  return null;
}

/* ========================= elements & view ========================= */

const $ = id => document.getElementById(id);
const chartEl = $('chart'), axisEl = $('axis'), gridEl = $('grid'), rowsEl = $('rows'), legendEl = $('legend');
const readoutEl = $('readout'), hintEl = $('hint'), tooltipEl = $('tooltip');
const editorEl = $('editor'), edLabel = $('edLabel'), edStart = $('edStart'), edEnd = $('edEnd');
const edSwatches = $('edSwatches'), embedErrorEl = $('embedError');

const view = { d0: 0, d1: 1, laneW: 1, pxPerMs: 1 };
const x = t => (t - view.d0) * view.pxPerMs;
const invT = px => view.d0 + px / view.pxPerMs;
let embedReportRaf = 0;

function scheduleEmbedSizeReport() {
  if (!embedMode || embedReportRaf) return;
  embedReportRaf = requestAnimationFrame(() => {
    embedReportRaf = 0;
    const target = invalidEmbed ? embedErrorEl : chartEl;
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
  const side = innerWidth < 640 ? 104 : 172;
  document.documentElement.style.setProperty('--side', side + 'px');
  view.laneW = Math.max(50, axisEl.clientWidth);
  const [a, b] = computeDomain();
  view.d0 = a; view.d1 = b;
  view.pxPerMs = view.laneW / (b - a);
  renderAxis();
  renderLegend();
  renderTracks();
  renderReadout();
  renderHint();
  scheduleEmbedSizeReport();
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
  const e = extent();
  if (!e) { readoutEl.textContent = 'no regions yet'; return; }
  const ws = hasSeconds(e[0], e[1]);
  readoutEl.textContent = `${fmtExact(e[0], ws)} → ${fmtExact(e[1], ws)} · ${human(e[1] - e[0])}`;
}

function renderHint() {
  if (readOnly) { hintEl.hidden = true; return; }
  if (state.tracks.length === 0) {
    hintEl.textContent = 'Add a track to begin';
    hintEl.hidden = false;
  } else if (!extent()) {
    hintEl.textContent = 'Drag across a track, or focus it and press Enter, to create a region';
    hintEl.hidden = false;
  } else {
    hintEl.hidden = true;
  }
}

function sizeChipInput(inp) {
  inp.style.width = ((inp.value ? inp.value.length : inp.placeholder.length) + 1) + 'ch';
}

function renderLegend() {
  const used = new Set();
  for (const t of state.tracks) for (const r of t.regions) used.add(r.color);
  let slots = [...used].sort((a, b) => a - b);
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
      inp.setAttribute('aria-label', `Label for ${COLOR_NAMES[s].toLowerCase()} regions`);
      sizeChipInput(inp);
      inp.addEventListener('input', () => { state.colorLabels[s] = inp.value.trim(); sizeChipInput(inp); persist(); });
      inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') inp.blur(); });
      chip.append(inp);
    }
    chip.addEventListener('mouseenter', () => { if (!drag) emphasize(s, null); });
    chip.addEventListener('mouseleave', () => { if (!drag) clearEmphasis(); });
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

function emphasize(slot, hotEl) {
  for (const el of rowsEl.querySelectorAll('.region')) {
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
  for (const el of rowsEl.querySelectorAll('.region')) el.classList.remove('is-dim', 'is-mate', 'is-hot');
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

function buildSwatches() {
  for (let s = 0; s < COLOR_COUNT; s++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch-btn';
    b.dataset.slot = s;
    b.style.setProperty('--rc', `var(--c${s})`);
    b.addEventListener('click', () => {
      const f = editing && findRegion(editing);
      if (!f) return;
      f.region.color = s;
      state.lastColor = s;
      markSelSwatch(s);
      renderAll();
      persist();
    });
    edSwatches.append(b);
  }
}

function markSelSwatch(s) {
  for (const b of edSwatches.children) {
    const sel = +b.dataset.slot === s;
    b.classList.toggle('sel', sel);
    b.setAttribute('aria-pressed', sel ? 'true' : 'false');
  }
}

function updateSwatchTitles() {
  for (const b of edSwatches.children) {
    const s = +b.dataset.slot;
    const l = state.colorLabels[s];
    b.title = l ? `${l} (${COLOR_NAMES[s]})` : COLOR_NAMES[s];
    b.setAttribute('aria-label', b.title);
  }
}

function openEditor(id, cx, cy) {
  const f = findRegion(id);
  if (!f) return;
  editing = id;
  edLabel.value = f.region.label;
  markSelSwatch(f.region.color);
  updateSwatchTitles();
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
  if (!shareEl.hidden && !shareEl.contains(e.target) && !btnShare.contains(e.target)) closeShare();
}, true);

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeEditor();
    closeShare();
    clearEmphasis();
    hideTooltip();
  }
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
  a.download = `timeline-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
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
    state = st;
    try {
      renderAll();
    } catch (err) {
      state = previousState;
      renderAll();
      throw err;
    }
    persist();
    toast('Timeline imported');
  } catch {
    toast('Couldn’t import — not a valid timeline JSON file');
  }
});

function shareUrl(embed) {
  const enc = b64urlEncode(JSON.stringify(serializeDoc(false)));
  return location.href.split('#')[0] + '#' + (embed ? 'embed=1&' : '') + 'd=' + enc;
}

function embedSnippet() {
  const used = new Set();
  for (const t of state.tracks) for (const r of t.regions) used.add(r.color);
  const legendCount = [...used].filter(s => state.colorLabels[s]).length;
  const fallbackLegendH = legendCount ? 16 + legendCount * 30 + (legendCount - 1) * 8 : 0;
  const h = 46 + Math.max(state.tracks.length * 52, 56) + fallbackLegendH + 4;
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

$('btnClear').addEventListener('click', () => {
  closeEditor();
  closeShare();
  confirmClearEl.showModal();
});

$('cfCancel').addEventListener('click', () => confirmClearEl.close());

$('cfConfirm').addEventListener('click', () => {
  confirmClearEl.close();
  closeEditor();
  state = seed();
  renderAll();
  persist();
  toast('Timeline cleared');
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

/* ========================= init ========================= */

let resizeRaf = 0;
addEventListener('resize', () => {
  if (!resizeRaf) resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; renderAll(); });
});

addEventListener('hashchange', () => location.reload());

document.body.classList.toggle('readonly', readOnly);
document.body.classList.toggle('embed', embedMode);
document.body.classList.toggle('embed-invalid', invalidEmbed);
bannerEl.hidden = !(sharedState && !embedMode);
embedErrorEl.hidden = !invalidEmbed;
if (bootErr && !invalidEmbed) toast('Couldn’t read the shared timeline link — showing your local timeline');

buildSwatches();
renderAll();

if (embedMode && 'ResizeObserver' in window) {
  const embedObserver = new ResizeObserver(scheduleEmbedSizeReport);
  embedObserver.observe(invalidEmbed ? embedErrorEl : legendEl);
  if (!invalidEmbed) embedObserver.observe(chartEl);
}
