/*
 * The controls. The preview here follows every movement of a slider; the
 * browser's own theme follows when the slider is let go.
 */
'use strict';

const S = LavaShared;
const $ = (id) => document.getElementById(id);
const sliders = Object.keys(S.RANGES), toggles = ['on', 'wide', 'outline'], choices = ['look', 'sidebar'];
const radios = (name) => [...document.querySelectorAll(`input[name=${name}]`)];
let settings = S.clean(null);

for (const id of sliders) {
  const [min, max, step] = S.RANGES[id];
  Object.assign($(id), { min, max, step });
}

// ---------- preview ----------
const canvas = $('preview'), ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const image = ctx.createImageData(W, H), pixels = new Uint32Array(image.data.buffer);
const idx = new Uint8Array(W * H), colours = new Uint32Array(256);
let plan, space, shape, palette, phase = 0, last = 0;

function prepare() {
  if (shape !== S.shapeKey(settings)) {
    shape = S.shapeKey(settings);
    plan = LavaWax.plan(S.previewScene(settings, W, H), S.FRAMES);
    space = LavaWax.workspace(plan.scene);
  }
  palette = S.theme(settings).palette;
  for (let i = 0; i < 256; i++) colours[i] = (255 << 24) | (palette[i * 3 + 2] << 16) | (palette[i * 3 + 1] << 8) | palette[i * 3];
}
function draw(now) {
  requestAnimationFrame(draw);
  if (now - last < 1000 / S.FPS - 1) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (last && !still) phase = (phase + ((now - last) / 1000) * settings.speed / S.LOOP_SECONDS) % 1;
  last = now;
  LavaWax.frame(plan, Math.floor(phase * S.FRAMES) % S.FRAMES, idx, S.LEVELS, S.SHADING, space);
  for (let i = 0; i < pixels.length; i++) pixels[i] = colours[idx[i]];
  ctx.putImageData(image, 0, 0);
}

// ---------- colour sliders ----------
// Each one's track shows what its positions give for the chosen look, and
// its knob the colour chosen. `lift` brightens a colour for display: a dark
// look's liquid is close to black, and a track of near-blacks says nothing.
const WAX = Lava.WAX0 + Math.round(0.7 * 158), LIQUID = Lava.WAX0 - 1; // a typical wax shade; the liquid beside the wax
const css = (table, i, lift) => `rgb(${[0, 1, 2].map((c) => Math.min(255, Math.round(table[i * 3 + c] * lift))).join(', ')})`;
const tracks = {};
function track(key, entry, lift) {
  const id = settings.look + key;
  if (!tracks[id]) {
    const stops = [];
    for (let v = 0; v <= 360; v += 30) stops.push(css(S.theme(S.clean({ look: settings.look, [key]: Math.min(v, 359) })).palette, entry, lift));
    tracks[id] = `linear-gradient(to right, ${stops.join(', ')})`;
  }
  return tracks[id];
}
function paint(id, entry, lift) {
  $(id).style.setProperty('--track', track(id, entry, lift));
  $(id).style.setProperty('--now', css(palette, entry, lift));
}

// ---------- controls ----------
const times = (v) => v.toFixed(2).replace(/0$/, '') + '×';
function show() {
  for (const id of sliders) $(id).value = settings[id];
  for (const id of toggles) $(id).checked = settings[id];
  for (const name of choices) for (const el of radios(name)) el.checked = el.value === settings[name];
  for (const id of ['speed', 'size', 'amount']) $(id + 'Out').textContent = times(settings[id]);
  $('tabOut').textContent = Math.round(settings.tab * 100) + '%';
  $('wideRow').hidden = settings.sidebar === 'off';
  document.body.classList.toggle('off', !settings.on);
  document.documentElement.className = (S.isLight(settings) ? 'light ' : '') + settings.look;
  prepare();
  paint('hue', WAX, 1);
  paint('bg', LIQUID, S.isLight(settings) ? 1 : 2.6);
  showSwatches();
}
function read() {
  const next = {};
  for (const id of sliders) next[id] = $(id).value;
  for (const id of toggles) next[id] = $(id).checked;
  for (const name of choices) next[name] = (radios(name).find((el) => el.checked) || {}).value;
  next.swatch = settings.swatch;
  next.custom = settings.custom;
  settings = S.clean(next);
}
function showStatus(status) {
  const el = $('status');
  el.className = status.state === 'error' ? 'error' : '';
  el.textContent = status.state === 'building' ? `Building ${Math.round(status.progress * 100)}%`
    : status.state === 'applying' ? 'Applying…'
    : status.state === 'error' ? 'Failed: ' + status.text : '';
}
const send = () => browser.runtime.sendMessage({ type: 'set', settings }).then((r) => showStatus(r.status));

for (const id of sliders) {
  $(id).addEventListener('input', () => { read(); show(); });
  $(id).addEventListener('change', () => { read(); send(); });
  // Double-click a slider to put just that one back.
  $(id).addEventListener('dblclick', () => {
    settings = S.clean(Object.assign({}, settings, { [id]: S.DEFAULTS[id] }));
    show();
    send();
  });
}
for (const el of toggles.map($).concat(...choices.map(radios))) el.addEventListener('change', () => { read(); show(); send(); });
// Reset puts everything back except the On switch.
$('reset').addEventListener('click', () => {
  settings = S.clean({ on: settings.on });
  $('picker').hidden = true;
  show();
  send();
});

// ---------- active tab colour ----------
// Swatches: Auto (the Background colour's tint, as before), six colours, and
// a seventh you pick yourself. The picker opens in the popup, not as the
// system's colour dialog: that is a separate window, and the popup closes
// when it loses focus.
const NAMES = { auto: 'Auto', white: 'White', gray: 'Gray', violet: 'Violet', pink: 'Pink', orange: 'Orange', teal: 'Teal' };
const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgbHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
function hsvRgb([h, s, v]) {
  const f = (n) => { const k = (n + h / 60) % 6; return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); };
  return [f(5), f(3), f(1)];
}
function rgbHsv(c) {
  const [r, g, b] = c.map((x) => x / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}
let pick = [270, 0.6, 0.9];
/** The selected tab's fill as it looks over open liquid: what a swatch shows. */
function seen(colors) {
  const m = /rgba\(([^)]+)\)/.exec(colors.tab_selected), [r, g, b, a] = m[1].split(',').map(Number);
  return rgbHex([r, g, b].map((v, i) => v * a + palette[S.OPEN * 3 + i] * (1 - a)));
}
function showSwatches() {
  const auto = S.theme(Object.assign({}, settings, { swatch: 'auto' })).colors;
  const button = (id, title, fill, text) => {
    const el = document.createElement('button');
    Object.assign(el, { type: 'button', title, textContent: text || '' });
    el.dataset.id = id;
    el.setAttribute('role', 'radio');
    el.setAttribute('aria-label', title);
    el.setAttribute('aria-checked', settings.swatch === id);
    if (fill) el.style.setProperty('--c', fill);
    return el;
  };
  const a = button('auto', 'Auto: follows Background', seen(auto), 'A');
  a.style.setProperty('--a', auto.tab_text);
  const mine = settings.custom ? button('custom', 'Your color: click to edit', settings.custom) : button('custom', 'Pick your own color', null, '+');
  mine.className = settings.custom ? 'add set' : 'add';
  // Rebuilding the buttons would drop keyboard focus; put it back on the same swatch.
  const had = document.activeElement && document.activeElement.closest('#swatches button');
  $('swatches').replaceChildren(a, ...Object.keys(S.SWATCHES).map((id) => button(id, NAMES[id], S.SWATCHES[id])), mine);
  if (had) $('swatches').querySelector(`[data-id="${had.dataset.id}"]`).focus();
  $('sv').style.setProperty('--h', pick[0]);
  $('svKnob').style.left = pick[1] * 100 + '%';
  $('svKnob').style.top = (1 - pick[2]) * 100 + '%';
  $('pickHue').value = pick[0];
  $('pickHue').style.setProperty('--track', 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)');
  $('pickHue').style.setProperty('--now', rgbHex(hsvRgb([pick[0], 1, 1])));
  $('chip').style.background = settings.custom || 'transparent';
  if (document.activeElement !== $('hex')) $('hex').value = settings.custom;
}
// While the picker is moving only the popup follows; the theme follows when it stops.
function choose(hex) {
  settings = S.clean(Object.assign({}, settings, { swatch: 'custom', custom: hex }));
  show();
}
$('swatches').addEventListener('click', (e) => {
  const el = e.target.closest('button');
  if (!el) return;
  if (el.dataset.id === 'custom') {
    const start = settings.custom || seen(S.theme(settings).colors);
    pick = rgbHsv(hexRgb(start));
    $('picker').hidden = false;
    choose(start);
  } else {
    $('picker').hidden = true;
    settings = S.clean(Object.assign({}, settings, { swatch: el.dataset.id }));
    show();
  }
  send();
});
function svAt(e) {
  const r = $('sv').getBoundingClientRect(), clamp = (v) => Math.max(0, Math.min(1, v));
  pick = [pick[0], clamp((e.clientX - r.left) / r.width), 1 - clamp((e.clientY - r.top) / r.height)];
  choose(rgbHex(hsvRgb(pick)));
}
$('sv').addEventListener('pointerdown', (e) => { $('sv').setPointerCapture(e.pointerId); svAt(e); });
$('sv').addEventListener('pointermove', (e) => { if (e.buttons) svAt(e); });
$('sv').addEventListener('pointerup', send);
$('pickHue').addEventListener('input', () => { pick[0] = Number($('pickHue').value); choose(rgbHex(hsvRgb(pick))); });
$('pickHue').addEventListener('change', send);
$('hex').addEventListener('input', () => {
  const m = /^#?([0-9a-f]{6})$/i.exec($('hex').value.trim());
  if (!m) return;
  pick = rgbHsv(hexRgb('#' + m[1]));
  choose('#' + m[1].toLowerCase());
  send();
});
$('done').addEventListener('click', () => {
  $('picker').hidden = true;
  $('swatches').querySelector('[data-id="custom"]').focus(); // not lost with the hidden picker
});

browser.runtime.onMessage.addListener((message) => {
  if (message.type === 'status') showStatus(message.status);
});
browser.runtime.sendMessage({ type: 'get' }).then((r) => {
  settings = S.clean(r.settings);
  show();
  showStatus(r.status);
});

show();
requestAnimationFrame(draw);
