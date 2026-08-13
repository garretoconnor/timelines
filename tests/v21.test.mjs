import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const marker = 'const bootParams =';
const prefix = source.slice(0, source.indexOf(marker));
assert.ok(prefix.length < source.length, 'document-model boundary should exist');

const context = vm.createContext({
  console,
  Intl,
  Date,
  TextEncoder,
  TextDecoder,
  btoa,
  atob,
  URLSearchParams,
});

vm.runInContext(`${prefix}
let state;
this.model = {
  parseDoc,
  serializeDoc,
  setState(value) { state = value; },
};`, context);

const pixel = 'data:image/png;base64,iVBORw0KGgo=';
const documentV21 = {
  app: 'timelines',
  version: 2.1,
  mode: 'field',
  tracks: [{
    label: 'People',
    regions: [{ label: 'Ada', color: 0, start: 0, end: 1000 }],
  }],
  plot: {
    grid: true,
    axes: {},
    points: [{ label: 'Grace', color: 1, x: 0.25, y: 0.75 }],
  },
  images: [
    { name: 'portrait.png', src: pixel, width: 2, height: 3, association: { type: 'region', track: 0, region: 0 } },
    { name: 'diagram.png', src: pixel, width: 3, height: 2, association: { type: 'point', point: 0 } },
    { name: 'free.png', src: pixel, association: { type: 'point', point: 99 } },
    { name: 'unsafe.png', src: 'javascript:alert(1)' },
  ],
};

const parsed = context.model.parseDoc(documentV21);
assert.equal(parsed.images.length, 3, 'valid embedded images should load');
assert.deepEqual({ ...parsed.images[0].target }, { kind: 'region', id: parsed.tracks[0].regions[0].id });
assert.deepEqual({ ...parsed.images[1].target }, { kind: 'point', id: parsed.plot.points[0].id });
assert.equal(parsed.images[2].target, null, 'missing association targets should detach safely');

context.model.setState(parsed);
const exported = context.model.serializeDoc(false);
assert.equal(exported.version, 2.1);
assert.deepEqual({ ...exported.images[0].association }, { type: 'region', track: 0, region: 0 });
assert.deepEqual({ ...exported.images[1].association }, { type: 'point', point: 0 });
assert.equal(exported.images[2].association, undefined);

const roundTrip = context.model.parseDoc(exported);
assert.equal(roundTrip.images.length, 3);
assert.equal(roundTrip.images[0].target.id, roundTrip.tracks[0].regions[0].id);
assert.equal(roundTrip.images[1].target.id, roundTrip.plot.points[0].id);

const legacy = context.model.parseDoc({ version: 2, tracks: [], plot: { points: [] } });
assert.deepEqual([...legacy.images], [], 'v2 documents should remain compatible');

const rawSavedState = JSON.parse(JSON.stringify(parsed));
const reloadedRawState = context.model.parseDoc(rawSavedState);
assert.equal(reloadedRawState.images[0].target.id, reloadedRawState.tracks[0].regions[0].id);
assert.equal(reloadedRawState.images[1].target.id, reloadedRawState.plot.points[0].id);

const unsorted = context.model.parseDoc({
  tracks: [{ regions: [
    { label: 'Later', start: 2000, end: 3000 },
    { label: 'Earlier', start: 0, end: 1000 },
  ] }],
  images: [{ name: 'later.png', src: pixel, association: { type: 'region', track: 0, region: 0 } }],
});
assert.equal(unsorted.images[0].target.id, unsorted.tracks[0].regions[1].id, 'association should survive region sorting');
assert.equal(unsorted.tracks[0].regions[1].label, 'Later');

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
assert.match(html, /id="modes" role="tablist"/);
assert.equal((html.match(/role="tab"/g) || []).length, 3);
assert.doesNotMatch(html, /role="radio"|aria-checked/);
assert.match(html, /id="fileImages"[^>]+accept="image\/\*"[^>]+multiple/);
assert.ok(html.indexOf('id="gallery"') > html.indexOf('id="plot"'), 'gallery should follow the charts');
assert.match(source, /fileImages\.addEventListener\('change',[\s\S]+Promise\.allSettled\(files\.map\(prepareImage\)\)/);
assert.match(source, /regions\.label = 'Timeline blocks'/);
assert.match(source, /points\.label = 'Spectrum and grid points'/);
assert.match(source, /attachmentCount\('region'/);
assert.match(source, /attachmentCount\('point'/);
assert.match(css, /\.image-grid\s*\{[^}]*columns:/s);
assert.match(css, /\.image-card img\s*\{[^}]*border-radius:\s*0/s);
assert.match(css, /\.pl-ramp\s*\{[^}]*height:\s*30px/s);

console.log('v2.1 document model checks passed');
