import { Drum, ballColor, NUM_COLOR } from './drum3d.js';
import * as Store from './store.js';
import { Sound } from './sound.js';
import { icon, hydrateIcons } from './icons.js';

// ---------------------------------------------------------------------------
// Sorteo en dos etapas:
//   1) se saca una RIFA (talonario) del rango configurado, ej. 1 al 100
//   2) se saca un NÚMERO dentro de esa rifa: siempre del 1 al 15
// ---------------------------------------------------------------------------
const PER = 15; // números por rifa (fijo)

// ---------------------------------------------------------------- utilidades
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad2 = (n) => String(n).padStart(2, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const fmtLong = new Intl.DateTimeFormat('es-CL', { dateStyle: 'full', timeStyle: 'short' });
const fmtShort = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
const fmtTime = new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

const DEFAULT_TITLE = 'Gran Rifa a beneficio de la operación de Osvaldo Terán';
const DEFAULT_PRIZES = [
  'Horno eléctrico 60 litros',
  'Batería acero inoxidable 15 piezas',
  'Juego de vajilla 60 piezas',
  'Manicure y pedicura con esmaltado',
  'Canasta familiar + Set de vasos',
  'Torta 30 personas + Bebida 3 litros',
  'Promo sushi 60 piezas + Bebida 3 litros',
];

const TYPE = {
  ganador: { label: 'Ganador', cls: 't-win' },
  agua: { label: 'Al agua', cls: 't-agua' },
  noexiste: { label: 'Rifa no existe', cls: 't-no' },
};

let S = null;            // sorteo abierto
let drum = null;
let busy = false;        // animación en curso
let current = null;      // { stage:'rifa'|'num', r, n, mode, prize, kind }
let selectedPrize = null;
let confetti = null;
import('https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.3/+esm').then((m) => (confetti = m.default)).catch(() => {});

// ---------------------------------------------------------------- dominio
const pkey = (r, n) => `${r}-${n}`;
function person(r, n) { return S.participants[pkey(r, n)] || {}; }

function index() {
  const dead = new Set(S.excluded);
  const nums = new Map();
  for (const d of S.draws) {
    if (d.type === 'noexiste') dead.add(d.r);
    else { if (!nums.has(d.r)) nums.set(d.r, new Set()); nums.get(d.r).add(d.n); }
  }
  return { dead, nums };
}
function rifaPool() {
  const { dead, nums } = index();
  const out = [];
  for (let r = S.min; r <= S.max; r++) if (!dead.has(r) && (nums.get(r)?.size || 0) < PER) out.push(r);
  return out;
}
function numPool(r) {
  const used = index().nums.get(r) || new Set();
  const out = [];
  for (let n = 1; n <= PER; n++) if (!used.has(n)) out.push(n);
  return out;
}
function randInt(n) {
  const a = new Uint32Array(1);
  const lim = Math.floor(0x100000000 / n) * n;
  let x;
  do { crypto.getRandomValues(a); x = a[0]; } while (x >= lim);
  return x % n;
}
function winnerOf(i) { return S.draws.find((d) => d.type === 'ganador' && d.prize === i) || null; }
function prizeOrder() { const idx = S.prizes.map((_, i) => i); return S.order === 'asc' ? idx : idx.reverse(); }
function nextPrize() { const i = prizeOrder().find((i) => !winnerOf(i)); return i ?? null; }
function prizeLabel(i) { return `Premio ${pad2(i + 1)} · ${S.prizes[i]}`; }
function comboText(d) { return d.n != null ? `Rifa ${d.r} · N° ${d.n}` : `Rifa ${d.r}`; }

function parseNumbers(text, min, max) {
  const out = new Set();
  String(text || '').replace(/\s*[-–]\s*/g, '-').split(/[,;\s]+/).forEach((tok) => {
    const m = tok.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return;
    let a = +m[1], b = m[2] ? +m[2] : a;
    if (a > b) [a, b] = [b, a];
    for (let i = Math.max(a, min); i <= Math.min(b, max); i++) out.add(i);
  });
  return [...out].sort((a, b) => a - b);
}
function compressNumbers(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    parts.push(j - i >= 2 ? `${s[i]}-${s[j]}` : j > i ? `${s[i]}, ${s[j]}` : `${s[i]}`);
    i = j;
  }
  return parts.join(', ');
}

let saveTimer = null;
function persist() {
  Store.upsert(S);
  $('#saved').innerHTML = `${icon('check')} Guardado ${fmtTime.format(new Date())}`;
}
function persistSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 350); }

function record({ type, r, n = null, prize = null, name = '', phone = '' }) {
  S.draws.push({ type, r, n, prize, name, phone, at: new Date().toISOString() });
  persist();
  renderAll();
}
function saveParticipant(r, n, name, phone) {
  const k = pkey(r, n);
  S.participants[k] = { ...(S.participants[k] || {}), name, ...(phone ? { phone } : {}) };
}

// ---------------------------------------------------------------- render
function miniBall(v, num = false) {
  const len = String(v).length;
  return `<span class="mini-ball l${len} ${num ? 'num' : ''}" style="--c:${num ? NUM_COLOR : ballColor(v)}">${v}</span>`;
}
function comboBalls(d) {
  return `<span class="combo">${miniBall(d.r)}${d.n != null ? miniBall(d.n, true) : ''}</span>`;
}

function renderAll() {
  if (!S) return;
  renderHeader();
  renderPrizes();
  renderBoard();
  renderHistory();
  renderStats();
  renderControls();
}

function renderHeader() {
  $('#title').textContent = S.title;
  $('#created').innerHTML = `${icon('calendar')} ${esc(fmtLong.format(new Date(S.createdAt)))} · Rifas ${S.min} al ${S.max} · ${PER} números c/u`;
  document.title = `Tómbola · ${S.title}`;
}

function renderPrizes() {
  const won = S.prizes.filter((_, i) => winnerOf(i)).length;
  $('#prizeCount').textContent = `${won}/${S.prizes.length}`;
  $('#prizeList').innerHTML = prizeOrder().map((i) => {
    const w = winnerOf(i);
    const sel = i === selectedPrize;
    const state = w
      ? `<div class="p-winner">${comboBalls(w)}<span>${esc(w.name || 'Sin nombre')}</span></div>`
      : sel ? '<div class="p-state live">En juego</div>' : '<div class="p-state">Pendiente</div>';
    return `<li class="prize ${w ? 'won' : ''} ${sel ? 'active' : ''}" data-i="${i}">
      <span class="p-badge">${pad2(i + 1)}</span>
      <div class="p-body"><div class="p-name">${esc(S.prizes[i])}</div>${state}</div>
      ${w ? `<span class="p-trophy">${icon('trophy')}</span>` : ''}
    </li>`;
  }).join('');
}

function renderBoard() {
  const { dead, nums } = index();
  const total = S.max - S.min + 1;
  const b = $('#board');
  b.style.setProperty('--cols', total <= 20 ? 5 : 10);
  let html = '';
  for (let r = S.min; r <= S.max; r++) {
    const ds = S.draws.filter((d) => d.r === r);
    const st = dead.has(r) ? 'noexiste'
      : ds.some((d) => d.type === 'ganador') ? 'ganador'
      : ds.some((d) => d.type === 'agua') ? 'agua'
      : (nums.get(r)?.size || 0) >= PER ? 'noexiste' : 'libre';
    const used = nums.get(r)?.size || 0;
    const tip = `Rifa ${r}${dead.has(r) ? ' · No existe' : used ? ` · ${used} de ${PER} números sacados` : ''}`;
    html += `<button class="cell s-${st} ${current?.r === r ? 'is-current' : ''}" data-r="${r}" title="${esc(tip)}">${r}</button>`;
  }
  b.innerHTML = html;
  $('#boardCount').textContent = `${rifaPool().length} rifas en tómbola`;
}

function renderHistory() {
  const el = $('#history');
  if (!S.draws.length) {
    el.innerHTML = '<li class="empty">Aún no se han sacado números.<br>Presiona <b>Sortear</b> para comenzar.</li>';
    return;
  }
  el.innerHTML = S.draws.map((d, i) => ({ d, i })).reverse().map(({ d, i }) => `
    <li class="h-item ${TYPE[d.type].cls}">
      ${comboBalls(d)}
      <div class="h-body">
        <div class="h-top"><span class="chip">${TYPE[d.type].label}</span>${d.prize != null ? `<span class="h-prize">Premio ${pad2(d.prize + 1)}</span>` : ''}</div>
        <div class="h-name">${esc(comboText(d))}${d.name ? ` · ${esc(d.name)}` : ''}</div>
      </div>
      <time>${fmtTime.format(new Date(d.at))}</time>
      <button class="h-undo" data-i="${i}" title="Deshacer">${icon('undo')}</button>
    </li>`).join('');
}

function renderStats() {
  const c = { ganador: 0, agua: 0, noexiste: 0 };
  S.draws.forEach((d) => c[d.type]++);
  $('#stats').innerHTML = `
    <div class="stat"><b>${rifaPool().length}</b><span>Rifas en tómbola</span></div>
    <div class="stat gold"><b>${c.ganador}<small>/${S.prizes.length}</small></b><span>Ganadores</span></div>
    <div class="stat water"><b>${c.agua}</b><span>Al agua</span></div>
    <div class="stat muted"><b>${c.noexiste + S.excluded.length}</b><span>Rifas no existen</span></div>`;
}

function renderControls() {
  if (!S) { $('#btnDraw').disabled = $('#btnAgua').disabled = true; return; }
  const left = rifaPool().length;
  const p = selectedPrize;
  $('#nowPrize').textContent = p == null ? 'Todos los premios fueron sorteados' : prizeLabel(p);
  const lock = busy || !!current;
  $('#btnDraw').disabled = lock || p == null || !left;
  $('#btnAgua').disabled = lock || !left;
  $('#btnDraw span').textContent = p == null ? 'Premios completos' : `Sortear premio ${pad2(p + 1)}`;
}

function setStatus(text) {
  const el = $('#status');
  el.innerHTML = text ? `<span class="spinner"></span>${esc(text)}` : '';
  el.classList.toggle('on', !!text);
}

// ---------------------------------------------------------------- sorteo
/** Etapa 1: saca una rifa (talonario). */
async function doDraw(mode = 'premio') {
  if (busy || current || !S) return;
  const p = rifaPool();
  if (!p.length) { toast('No quedan rifas en la tómbola', 'warn'); return; }
  if (mode === 'premio' && selectedPrize == null) { toast('Todos los premios ya tienen ganador 🎉'); return; }
  busy = true;
  renderControls();
  hideResult();
  const r = p[randInt(p.length)];
  setStatus(mode === 'agua' ? 'Al agua · sacando la rifa…' : 'Sacando la rifa…');
  Sound.rattle(2.4);
  await drum.draw(r);
  Sound.reveal();
  setStatus('');
  busy = false;
  current = { stage: 'rifa', r, n: null, mode, prize: mode === 'premio' ? selectedPrize : null };
  S.pending = { step: 'askRifa', r, n: null, mode, prize: current.prize };
  persist();
  renderAll();
  showResult('askRifa');
}

/** Etapa 2: dentro de la rifa elegida, saca un número del 1 al 15. */
async function drawNumber() {
  const { r } = current;
  const np = numPool(r);
  busy = true;
  hideResult();
  renderControls();
  await drum.dismiss('winner');
  drum.reset(np, 'num');
  setStatus(`Rifa ${r} · sacando el número (1 al ${PER})…`);
  await sleep(500);
  Sound.rattle(2.4);
  const n = np[randInt(np.length)];
  await drum.draw(n);
  Sound.reveal();
  setStatus('');
  busy = false;
  current.stage = 'num';
  current.n = n;
  if (current.mode === 'agua') {
    current.kind = 'agua';
    S.pending = null;
    record({ type: 'agua', r, n, name: person(r, n).name || '' });
    showResult('agua');
  } else {
    S.pending = { step: 'name', r, n, mode: current.mode, prize: current.prize };
    persist();
    renderAll();
    showResult('name');
  }
}

/** Retira la pelota presentada y vuelve a mostrar las rifas en la tómbola. */
async function finishBall(kind) {
  current = null;
  busy = true;
  renderAll();
  if (kind === 'agua') splashFx();
  await drum.dismiss(kind);
  drum.reset(rifaPool(), 'rifa');
  busy = false;
  if (selectedPrize == null || winnerOf(selectedPrize)) selectedPrize = nextPrize();
  renderAll();
}

async function act(a) {
  if (!current || busy) return;
  const { r, n, mode } = current;
  const val = (id) => ($(id)?.value || '').trim();

  if (a === 'rifaYes') return drawNumber();
  if (a === 'rifaNo') {
    S.pending = null;
    record({ type: 'noexiste', r, prize: current.prize });
    hideResult();
    Sound.buzz();
    toast(`La rifa ${r} no existe · sacando otra rifa…`, 'warn');
    await finishBall('fade');
    await sleep(250);
    return doDraw(mode);
  }
  if (a === 'winner') {
    const name = val('#rName'), phone = val('#rPhone');
    if (!name) { shake($('#rName')); return; }
    saveParticipant(r, n, name, phone);
    S.pending = null;
    current.kind = 'winner';
    current.name = name;
    record({ type: 'ganador', r, n, prize: current.prize, name, phone });
    Sound.fanfare();
    celebrate();
    showResult('winner');
    return;
  }
  if (a === 'aguaFromName') {
    const name = val('#rName'), phone = val('#rPhone');
    if (name) saveParticipant(r, n, name, phone);
    S.pending = null;
    record({ type: 'agua', r, n, prize: current.prize, name: name || person(r, n).name || '', phone });
    hideResult();
    Sound.splash();
    toast(`Rifa ${r} · N° ${n} se fue al agua · sacando otra rifa…`, 'water');
    await finishBall('agua');
    await sleep(250);
    return doDraw('premio');
  }
  if (a === 'continue') {
    hideResult();
    if (current.kind === 'agua') Sound.splash();
    await finishBall(current.kind || 'fade');
    return;
  }
  if (a === 'otroAgua') {
    hideResult();
    Sound.splash();
    await finishBall('agua');
    return doDraw('agua');
  }
}

function showResult(step) {
  const el = $('#result');
  const c = current;
  const { r, n } = c;
  const reg = n != null ? person(r, n) : {};
  const kicker = c.mode === 'agua' ? `${icon('drop')} Al agua` : c.prize != null ? esc(prizeLabel(c.prize)) : '';
  const combo = `<div class="r-combo">
      <div class="r-part"><span>Rifa</span><b>${r}</b></div>
      ${n != null ? `<div class="r-sep">·</div><div class="r-part num"><span>Número</span><b>${n}</b></div>` : ''}
    </div>`;
  const regLine = reg.name
    ? `<div class="r-reg">${icon('user')} Registrado a <b>${esc(reg.name)}</b>${reg.phone ? ` · ${esc(reg.phone)}` : ''}</div>`
    : '';
  let body = '';
  if (step === 'askRifa') {
    body = `<div class="r-kicker ${c.mode === 'agua' ? 'water' : ''}">${kicker}</div>${combo}
      <div class="r-q">¿Existe la rifa N° ${r}? <small>¿se vendió este talonario?</small></div>
      <div class="r-actions">
        <button class="btn btn-primary" data-act="rifaYes">${icon('check')} Sí existe · sacar número</button>
        <button class="btn btn-ghost" data-act="rifaNo">${icon('ban')} No existe</button>
      </div>
      <p class="r-hint">Si existe, se saca un número del 1 al ${PER} dentro de esta rifa.</p>`;
  } else if (step === 'name') {
    body = `<div class="r-kicker">${kicker}</div>${combo}
      <div class="r-fields">
        <label class="field"><span>Nombre</span><input id="rName" autocomplete="off" placeholder="¿Quién tiene este número?" value="${esc(reg.name || '')}"></label>
        <label class="field"><span>Teléfono <small>(opcional)</small></span><input id="rPhone" autocomplete="off" placeholder="+56 9 …" value="${esc(reg.phone || '')}"></label>
      </div>
      <div class="r-actions">
        <button class="btn btn-primary" data-act="winner">${icon('trophy')} Confirmar ganador</button>
        <button class="btn btn-water" data-act="aguaFromName">${icon('drop')} Al agua</button>
      </div>
      <p class="r-hint"><b>Al agua</b>: se descarta y se vuelve a sortear (rifa y número) para el mismo premio.</p>`;
  } else if (step === 'winner') {
    body = `<div class="r-kicker gold">${icon('trophy')} ¡Tenemos ganador!</div>${combo}
      <div class="r-winner">${esc(c.name)}</div>
      <div class="r-prize">${esc(prizeLabel(c.prize))}</div>
      <div class="r-actions"><button class="btn btn-primary" data-act="continue">Continuar ${icon('arrow')}</button></div>`;
  } else if (step === 'agua') {
    body = `<div class="r-kicker water">${icon('drop')} ¡Al agua!</div>${combo}${regLine}
      <p class="r-hint">Este número queda fuera y no gana premio.</p>
      <div class="r-actions">
        <button class="btn btn-water" data-act="otroAgua">${icon('drop')} Otro al agua</button>
        <button class="btn btn-primary" data-act="continue">Listo ${icon('arrow')}</button>
      </div>`;
  }
  el.innerHTML = `<div class="r-card r-${step}">${body}</div>`;
  el.classList.remove('hidden');
  $$('[data-act]', el).forEach((b) => (b.onclick = () => act(b.dataset.act)));
  if (step === 'name') {
    const inp = $('#rName');
    setTimeout(() => { inp.focus(); inp.select(); }, 60);
    $$('input', el).forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') act('winner'); }));
  }
  renderBoard();
}

function hideResult() {
  const el = $('#result');
  el.classList.add('hidden');
  el.innerHTML = '';
}

async function resumePending() {
  const p = S.pending;
  if (!p) return;
  const okRifa = rifaPool().includes(p.r);
  const okNum = p.step !== 'name' || numPool(p.r).includes(p.n);
  if (!okRifa || !okNum) { S.pending = null; persist(); return; }
  if (p.prize != null && !winnerOf(p.prize)) selectedPrize = p.prize;
  current = { stage: p.step === 'name' ? 'num' : 'rifa', r: p.r, n: p.n ?? null, mode: p.mode || 'premio', prize: p.prize ?? null };
  busy = true;
  renderAll();
  if (p.step === 'name') {
    drum.reset(numPool(p.r), 'num');
    await drum.draw(p.n, { quick: true });
  } else {
    await drum.draw(p.r, { quick: true });
  }
  busy = false;
  showResult(p.step);
  renderControls();
}

function undoDraw(i) {
  const d = S.draws[i];
  if (!d) return;
  S.draws.splice(i, 1);
  persist();
  drum.reset(rifaPool(), 'rifa');
  if (d.type === 'ganador' && (selectedPrize == null || winnerOf(selectedPrize))) selectedPrize = d.prize;
  renderAll();
  toast(`${comboText(d)} volvió a la tómbola`);
}

// ---------------------------------------------------------------- efectos
function celebrate() {
  if (!confetti) return;
  const colors = ['#ffc81e', '#1d44d1', '#e5232f', '#ffffff'];
  const end = Date.now() + 1600;
  (function frame() {
    confetti({ particleCount: 6, angle: 60, spread: 70, origin: { x: 0, y: 0.75 }, colors });
    confetti({ particleCount: 6, angle: 120, spread: 70, origin: { x: 1, y: 0.75 }, colors });
    if (Date.now() < end) requestAnimationFrame(frame);
  })();
  confetti({ particleCount: 140, spread: 100, startVelocity: 45, origin: { y: 0.45 }, colors });
}

function splashFx() {
  const s = document.createElement('div');
  s.className = 'splash';
  s.innerHTML = '<i></i><i></i><i></i><b></b><b></b><b></b><b></b><b></b>';
  $('#stage').appendChild(s);
  setTimeout(() => s.remove(), 1600);
}

function shake(el) {
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
  el.focus();
}

function toast(msg, kind = 'info') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.classList.add('out'), 3000);
  setTimeout(() => t.remove(), 3400);
}

// ---------------------------------------------------------------- modales
function openModal(html, { wide = false, onClose = null, locked = false } = {}) {
  const m = $('#modal');
  const card = $('#modalCard');
  card.className = 'modal-card' + (wide ? ' wide' : '');
  card.innerHTML = html;
  m.classList.remove('hidden');
  if (drum) drum.paused = true;
  m._onClose = onClose;
  m._locked = locked;
  $$('[data-close]', card).forEach((b) => (b.onclick = closeModal));
  return card;
}
function closeModal(force) {
  const m = $('#modal');
  if (m.classList.contains('hidden')) return;
  if (m._locked && force !== true) return;
  m.classList.add('hidden');
  if (drum) drum.paused = false;
  $('#modalCard').innerHTML = '';
  const cb = m._onClose;
  m._onClose = null;
  cb?.();
}
function modalOpen() { return !$('#modal').classList.contains('hidden'); }

function dialog({ title, body = '', actions = [] }) {
  const card = openModal(`
    <div class="m-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="m-body">${body}</div>
    <div class="m-foot">${actions.map((a, i) => `<button class="btn ${a.cls || 'btn-ghost'}" data-a="${i}">${a.label}</button>`).join('')}</div>`);
  $$('[data-a]', card).forEach((b) => (b.onclick = () => { const a = actions[+b.dataset.a]; closeModal(); a.onClick?.(); }));
}

function onCell(r) {
  if (busy || current) return;
  const ds = S.draws.filter((d) => d.r === r);
  const excluded = S.excluded.includes(r);
  const noDraw = ds.find((d) => d.type === 'noexiste');
  const named = Array.from({ length: PER }, (_, i) => person(r, i + 1).name).filter(Boolean).length;
  const list = ds.length
    ? `<ul class="mini-list">${ds.map((d) => `<li>${comboBalls(d)} <b>${TYPE[d.type].label}</b>${d.prize != null && d.type === 'ganador' ? ` · Premio ${pad2(d.prize + 1)}` : ''}${d.name ? ` · ${esc(d.name)}` : ''}</li>`).join('')}</ul>`
    : '<p class="muted">Aún no sale ningún número de esta rifa.</p>';
  const actions = [{ label: `${icon('users')} Ver registro`, onClick: () => openRegistry(r) }];
  if (excluded) {
    actions.push({ label: `${icon('check')} Sí existe, devolver`, cls: 'btn-primary', onClick: () => {
      S.excluded = S.excluded.filter((x) => x !== r);
      persist(); drum.reset(rifaPool(), 'rifa'); renderAll();
      toast(`La rifa ${r} vuelve a la tómbola`);
    } });
  } else if (noDraw) {
    actions.push({ label: `${icon('undo')} Sí existe, devolver`, cls: 'btn-primary', onClick: () => undoDraw(S.draws.indexOf(noDraw)) });
  } else {
    actions.push({ label: `${icon('ban')} Marcar rifa como inexistente`, cls: 'btn-danger', onClick: () => {
      S.excluded.push(r);
      persist(); drum.reset(rifaPool(), 'rifa'); renderAll();
      toast(`Rifa ${r} marcada como inexistente`);
    } });
  }
  dialog({
    title: `Rifa N° ${r}`,
    body: `<p>${excluded || noDraw ? '<b>No existe</b> (no entra a la tómbola).' : `Tiene ${PER} números · ${numPool(r).length} siguen disponibles.`} <span class="muted">${named} con nombre en el registro.</span></p>${list}`,
    actions,
  });
}

// ---- configuración (nuevo / editar)
function openConfig(edit) {
  if (busy || current) { toast('Termina el sorteo en pantalla primero', 'warn'); return; }
  const s = edit ? S : null;
  let prizes = s ? s.prizes.slice() : DEFAULT_PRIZES.slice();
  const min = s?.min ?? 1, max = s?.max ?? 100;
  const preset = min === 1 && max === 100 ? '1-100' : min === 1 && max === 50 ? '1-50' : 'custom';
  const card = openModal(`
    <div class="m-head">
      <div><div class="eyebrow">${edit ? 'Editar' : 'Se guarda con fecha y hora'}</div><h3>${edit ? 'Configurar sorteo' : 'Nuevo sorteo'}</h3></div>
      ${S ? `<button class="icon-btn" data-close>${icon('x')}</button>` : ''}
    </div>
    <div class="m-body">
      <label class="field"><span>Nombre del sorteo</span><input id="cfTitle" value="${esc(s?.title ?? DEFAULT_TITLE)}"></label>
      <div class="field"><span>Rifas (talonarios)</span>
        <div class="seg" id="cfPresets">
          <button type="button" data-r="1-100">1 al 100</button>
          <button type="button" data-r="1-50">1 al 50</button>
          <button type="button" data-r="custom">Personalizado</button>
        </div>
        <div class="row2">
          <label class="mini"><span>Desde la rifa</span><input type="number" id="cfMin" min="1" value="${min}"></label>
          <label class="mini"><span>Hasta la rifa</span><input type="number" id="cfMax" min="1" value="${max}"></label>
        </div>
      </div>
      <div class="info-box">${icon('list')} Cada rifa trae <b>${PER} números</b> (del 1 al ${PER}). Primero se saca la rifa y después el número dentro de ella.</div>
      <label class="field"><span>Rifas que no existen <small>(ej: 15, 96-100)</small></span>
        <input id="cfEx" placeholder="Déjalo vacío si existen todas" value="${esc(compressNumbers(s?.excluded || []))}"></label>
      <p class="help">Igual se pregunta si la rifa existe cada vez que sale. Que no exista la 15 no significa que no exista la 16.</p>
      <div class="field"><span>Premios <small>(el 01 es el premio mayor)</small></span>
        <ol class="prize-edit" id="cfPrizes"></ol>
        <button type="button" class="btn btn-ghost sm" id="cfAdd">${icon('plus')} Agregar premio</button>
      </div>
      <label class="field"><span>Orden del sorteo</span>
        <select id="cfOrder">
          <option value="desc">Del último premio al primero (el mayor al final)</option>
          <option value="asc">Del primer premio al último</option>
        </select></label>
    </div>
    <div class="m-foot">
      ${S ? '<button class="btn btn-ghost" data-close>Cancelar</button>' : ''}
      <button class="btn btn-primary" id="cfSave">${icon('check')} ${edit ? 'Guardar cambios' : 'Crear sorteo'}</button>
    </div>`, { locked: !S });

  $('#cfOrder', card).value = s?.order || 'desc';
  const setPreset = (r) => $$('#cfPresets button', card).forEach((b) => b.classList.toggle('on', b.dataset.r === r));
  setPreset(preset);
  $$('#cfPresets button', card).forEach((b) => (b.onclick = () => {
    setPreset(b.dataset.r);
    if (b.dataset.r !== 'custom') {
      const [a, z] = b.dataset.r.split('-');
      $('#cfMin', card).value = a;
      $('#cfMax', card).value = z;
    } else $('#cfMax', card).focus();
  }));
  ['#cfMin', '#cfMax'].forEach((id) => $(id, card).addEventListener('input', () => {
    const r = `${$('#cfMin', card).value}-${$('#cfMax', card).value}`;
    setPreset(r === '1-100' || r === '1-50' ? r : 'custom');
  }));

  const readPrizes = () => $$('#cfPrizes input', card).map((i) => i.value);
  const drawPrizes = () => {
    $('#cfPrizes', card).innerHTML = prizes.map((p, i) => `
      <li><span class="p-badge sm">${pad2(i + 1)}</span><input value="${esc(p)}" placeholder="Descripción del premio">
      <button type="button" class="icon-btn sm" data-rm="${i}" title="Quitar">${icon('trash')}</button></li>`).join('');
    $$('[data-rm]', card).forEach((b) => (b.onclick = () => { prizes = readPrizes(); prizes.splice(+b.dataset.rm, 1); drawPrizes(); }));
  };
  drawPrizes();
  $('#cfAdd', card).onclick = () => { prizes = readPrizes(); prizes.push(''); drawPrizes(); $$('#cfPrizes input', card).at(-1).focus(); };

  $('#cfSave', card).onclick = () => {
    const title = $('#cfTitle', card).value.trim() || 'Sorteo sin nombre';
    const mn = parseInt($('#cfMin', card).value, 10), mx = parseInt($('#cfMax', card).value, 10);
    if (!Number.isFinite(mn) || !Number.isFinite(mx) || mn < 1 || mx < mn) return toast('Revisa el rango de rifas', 'warn');
    if (mx - mn + 1 > 1000) return toast('Máximo 1000 rifas por sorteo', 'warn');
    const pz = readPrizes().map((p) => p.trim()).filter(Boolean);
    if (!pz.length) return toast('Agrega al menos un premio', 'warn');
    const order = $('#cfOrder', card).value;
    let excluded = parseNumbers($('#cfEx', card).value, mn, mx);
    if (edit) {
      if (S.draws.some((d) => d.r < mn || d.r > mx)) return toast('Hay rifas ya sacadas fuera de ese rango', 'warn');
      if (S.draws.some((d) => d.type === 'ganador' && d.prize >= pz.length)) return toast('No puedes quitar premios que ya tienen ganador', 'warn');
      const drawnR = new Set(S.draws.map((d) => d.r));
      excluded = excluded.filter((r) => !drawnR.has(r));
      Object.assign(S, { title, min: mn, max: mx, excluded, prizes: pz, order });
      if (selectedPrize == null || selectedPrize >= pz.length || winnerOf(selectedPrize)) selectedPrize = nextPrize();
      persist();
      drum.reset(rifaPool(), 'rifa');
      closeModal(true);
      renderAll();
      toast('Cambios guardados');
    } else {
      const now = new Date().toISOString();
      const ns = { id: Store.newId(), title, createdAt: now, updatedAt: now, min: mn, max: mx, per: PER, excluded, prizes: pz, order, participants: {}, draws: [], pending: null };
      Store.upsert(ns);
      closeModal(true);
      openSorteo(ns);
      toast('Sorteo creado y guardado');
    }
  };
  if (!edit) setTimeout(() => $('#cfTitle', card).select(), 50);
}

// ---- registro: una planilla de 15 números por rifa (como el afiche)
function openRegistry(startR) {
  if (!S) return;
  let r = Math.min(Math.max(startR ?? S.min, S.min), S.max);
  const card = openModal(`
    <div class="m-head">
      <div><div class="eyebrow">Rifas ${S.min} al ${S.max} · ${PER} números cada una</div><h3>Registro de números</h3></div>
      <button class="icon-btn" data-close>${icon('x')}</button>
    </div>
    <div class="m-tools">
      <div class="rifa-nav">
        <button class="icon-btn sm" id="rgPrev" title="Rifa anterior">‹</button>
        <label class="rifa-pick"><span>Rifa N°</span><input type="number" id="rgRifa" min="${S.min}" max="${S.max}"></label>
        <button class="icon-btn sm" id="rgNext" title="Rifa siguiente">›</button>
        <label class="rifa-exists"><span>Existe</span><span class="switch"><input type="checkbox" id="rgExists"><span></span></span></label>
      </div>
      <div class="search">${icon('search')}<input id="rgSearch" placeholder="Buscar nombre en todas las rifas…"></div>
      <button class="btn btn-ghost sm" id="rgImportBtn">${icon('list')} Pegar lista</button>
    </div>
    <ul class="search-results hidden" id="rgResults"></ul>
    <div class="import-box hidden" id="rgImport">
      <p class="help">Una línea por número: <code>rifa, número, nombre, teléfono, dirección</code> (también sirve copiar desde Excel).</p>
      <textarea id="rgText" rows="5" placeholder="1, 1, Juan Pérez, +56 9 1234 5678&#10;1, 2, María Soto"></textarea>
      <div class="row-end"><button class="btn btn-primary sm" id="rgApply">${icon('check')} Aplicar</button></div>
    </div>
    <div class="m-body table-wrap" id="rgTable"></div>
    <div class="m-foot"><span class="muted grow">${icon('check')} Se guarda automáticamente</span><button class="btn btn-primary" data-close>Listo</button></div>`,
  { wide: true, onClose: () => { if (!current && !busy) drum.reset(rifaPool(), 'rifa'); renderAll(); } });

  const drawTable = () => {
    $('#rgRifa', card).value = r;
    const { dead } = index();
    const exChk = $('#rgExists', card);
    const lockedDead = S.draws.some((d) => d.r === r && d.type === 'noexiste');
    const hasDraws = S.draws.some((d) => d.r === r && d.type !== 'noexiste');
    exChk.checked = !dead.has(r);
    exChk.disabled = lockedDead || hasDraws || current?.r === r;
    const drawn = new Map(S.draws.filter((d) => d.r === r && d.n != null).map((d) => [d.n, d]));
    let rows = '';
    for (let n = 1; n <= PER; n++) {
      const p = person(r, n);
      const d = drawn.get(n);
      rows += `<tr data-n="${n}">
        <td class="n">${miniBall(n, true)}</td>
        <td><input data-f="name" value="${esc(p.name || '')}" placeholder="Nombre"></td>
        <td><input data-f="phone" value="${esc(p.phone || '')}" placeholder="Teléfono"></td>
        <td><input data-f="addr" value="${esc(p.addr || '')}" placeholder="Dirección"></td>
        <td class="c">${d ? `<span class="chip ${TYPE[d.type].cls}">${TYPE[d.type].label}</span>` : ''}</td>
      </tr>`;
    }
    $('#rgTable', card).innerHTML = `<table class="reg ${dead.has(r) ? 'dead' : ''}"><thead><tr><th>N°</th><th>Nombre</th><th>Teléfono</th><th>Dirección</th><th class="c">Estado</th></tr></thead><tbody>${rows}</tbody></table>`;
  };
  drawTable();
  const go = (v) => { const x = parseInt(v, 10); if (Number.isFinite(x)) { r = Math.min(Math.max(x, S.min), S.max); drawTable(); } };
  $('#rgPrev', card).onclick = () => go(r - 1);
  $('#rgNext', card).onclick = () => go(r + 1);
  $('#rgRifa', card).addEventListener('change', (e) => go(e.target.value));
  $('#rgExists', card).addEventListener('change', (e) => {
    S.excluded = S.excluded.filter((x) => x !== r);
    if (!e.target.checked) S.excluded.push(r);
    persist();
    drawTable();
  });
  $('#rgTable', card).addEventListener('input', (e) => {
    const tr = e.target.closest('tr[data-n]');
    if (!tr) return;
    const k = pkey(r, +tr.dataset.n);
    S.participants[k] = { ...(S.participants[k] || {}), [e.target.dataset.f]: e.target.value };
    persistSoon();
  });
  $('#rgSearch', card).addEventListener('input', (e) => {
    const q = norm(e.target.value.trim());
    const box = $('#rgResults', card);
    if (q.length < 2) { box.classList.add('hidden'); return; }
    const hits = Object.entries(S.participants)
      .filter(([, p]) => norm(`${p.name} ${p.phone} ${p.addr}`).includes(q))
      .slice(0, 30);
    box.innerHTML = hits.length
      ? hits.map(([k, p]) => { const [hr, hn] = k.split('-'); return `<li data-r="${hr}">${miniBall(+hr)}${miniBall(+hn, true)} <b>${esc(p.name || '')}</b> <span class="muted">Rifa ${hr} · N° ${hn}${p.phone ? ' · ' + esc(p.phone) : ''}</span></li>`; }).join('')
      : '<li class="muted">Sin resultados</li>';
    box.classList.remove('hidden');
  });
  $('#rgResults', card).addEventListener('click', (e) => { const li = e.target.closest('[data-r]'); if (li) go(li.dataset.r); });
  $('#rgImportBtn', card).onclick = () => $('#rgImport', card).classList.toggle('hidden');
  $('#rgApply', card).onclick = () => {
    let count = 0;
    $('#rgText', card).value.split(/\r?\n/).forEach((line) => {
      const parts = line.split(/\t|;|,/).map((x) => x.trim());
      const pr = parseInt(parts[0], 10), pn = parseInt(parts[1], 10);
      if (!Number.isFinite(pr) || !Number.isFinite(pn) || pr < S.min || pr > S.max || pn < 1 || pn > PER || !parts[2]) return;
      const k = pkey(pr, pn);
      S.participants[k] = { ...(S.participants[k] || {}), name: parts[2], ...(parts[3] ? { phone: parts[3] } : {}), ...(parts[4] ? { addr: parts.slice(4).join(', ') } : {}) };
      count++;
    });
    persist();
    $('#rgText', card).value = '';
    $('#rgImport', card).classList.add('hidden');
    drawTable();
    toast(`${count} números importados`);
  };
}

// ---- cajón de sorteos guardados
function openDrawer() {
  $('#drawer').classList.add('open');
  renderDrawer();
  setTimeout(() => $('#drawerSearch').focus(), 200);
}
function closeDrawer() { $('#drawer').classList.remove('open'); }

function renderDrawer() {
  const q = norm($('#drawerSearch').value.trim());
  const day = $('#drawerDate').value;
  const all = Store.all();
  const list = all.filter((s) => {
    const d = new Date(s.createdAt);
    const local = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    if (day && local !== day) return false;
    if (!q) return true;
    return norm(`${s.title} ${fmtLong.format(d)} ${fmtShort.format(d)} ${d.toLocaleDateString('es-CL')}`).includes(q);
  });
  const el = $('#savedList');
  if (!list.length) {
    el.innerHTML = `<li class="empty">${all.length ? 'No hay sorteos que coincidan.' : 'Todavía no hay sorteos guardados.'}</li>`;
    return;
  }
  el.innerHTML = list.map((s) => {
    const wins = s.draws.filter((d) => d.type === 'ganador').length;
    const agua = s.draws.filter((d) => d.type === 'agua').length;
    return `<li class="sv ${S && s.id === S.id ? 'current' : ''}" data-id="${esc(s.id)}">
      <div class="sv-main">
        <div class="sv-title">${esc(s.title)}</div>
        <div class="sv-date">${icon('calendar')} ${esc(fmtShort.format(new Date(s.createdAt)))}</div>
        <div class="sv-chips"><span>Rifas ${s.min}–${s.max}</span><span class="g">${wins}/${s.prizes.length} premios</span>${agua ? `<span class="w">${agua} al agua</span>` : ''}</div>
      </div>
      ${S && s.id === S.id ? '<span class="sv-open">Abierto</span>' : ''}
      <button class="icon-btn sm sv-del" data-del="${esc(s.id)}" title="Eliminar">${icon('trash')}</button>
    </li>`;
  }).join('');
}

function openSorteo(s) {
  S = s;
  S.participants ||= {};
  S.excluded ||= [];
  S.draws ||= [];
  S.order ||= 'desc';
  Store.setCurrent(S.id);
  current = null;
  hideResult();
  selectedPrize = nextPrize();
  drum.reset(rifaPool(), 'rifa');
  $('#saved').innerHTML = `${icon('check')} Guardado`;
  renderAll();
  if (S.pending) resumePending();
}

function download(name, content, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function stamp() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}
function slug(s) { return norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'sorteo'; }

function exportCsv() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Orden', 'Tipo', 'Rifa', 'Número', 'Premio', 'Nombre', 'Teléfono', 'Fecha y hora'].map(q).join(';')];
  S.draws.forEach((d, i) => lines.push([i + 1, TYPE[d.type].label, d.r, d.n ?? '', d.prize != null ? prizeLabel(d.prize) : '', d.name, d.phone || (d.n != null ? person(d.r, d.n).phone : '') || '', fmtShort.format(new Date(d.at))].map(q).join(';')));
  lines.push('');
  lines.push(['Premio', 'Rifa', 'Número', 'Nombre'].map(q).join(';'));
  S.prizes.forEach((p, i) => { const w = winnerOf(i); lines.push([`${pad2(i + 1)} · ${p}`, w?.r ?? '', w?.n ?? '', w?.name ?? ''].map(q).join(';')); });
  download(`${slug(S.title)}_${stamp()}.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  toast('Resultados exportados (CSV)');
}

// ---------------------------------------------------------------- eventos
function bindUI() {
  $('#btnDraw').onclick = () => doDraw('premio');
  $('#btnAgua').onclick = () => doDraw('agua');
  $('#btnMenu').onclick = openDrawer;
  $('#btnEdit').onclick = () => openConfig(true);
  $('#btnRegistry').onclick = () => openRegistry(current?.r);
  $('#btnCsv').onclick = () => S && exportCsv();
  const soundIcon = () => ($('#btnSound').innerHTML = icon(Sound.on ? 'volume' : 'mute'));
  soundIcon();
  $('#btnSound').onclick = () => { Sound.toggle(); soundIcon(); toast(Sound.on ? 'Sonido activado' : 'Sonido desactivado'); };
  $('#btnFull').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());

  $('#prizeList').addEventListener('click', (e) => {
    const li = e.target.closest('.prize');
    if (!li || busy || current) return;
    const i = +li.dataset.i;
    const w = winnerOf(i);
    if (w) { toast(`Premio ${pad2(i + 1)}: ${comboText(w)} · ${w.name || 'sin nombre'}`); return; }
    selectedPrize = i;
    renderPrizes();
    renderControls();
  });
  $('#board').addEventListener('click', (e) => { const c = e.target.closest('.cell'); if (c) onCell(+c.dataset.r); });
  $('#history').addEventListener('click', (e) => {
    const b = e.target.closest('.h-undo');
    if (!b || busy || current) return;
    const d = S.draws[+b.dataset.i];
    dialog({
      title: `¿Deshacer ${comboText(d)}?`,
      body: `<p><b>${esc(comboText(d))}</b> (${TYPE[d.type].label}${d.prize != null ? ` · ${esc(prizeLabel(d.prize))}` : ''}) volverá a la tómbola.</p>`,
      actions: [{ label: 'Cancelar' }, { label: `${icon('undo')} Deshacer`, cls: 'btn-danger', onClick: () => undoDraw(+b.dataset.i) }],
    });
  });

  // cajón
  $$('[data-close-drawer]').forEach((b) => (b.onclick = closeDrawer));
  $('#drawerSearch').addEventListener('input', renderDrawer);
  $('#drawerDate').addEventListener('input', renderDrawer);
  $('#btnNew').onclick = () => { closeDrawer(); openConfig(false); };
  $('#savedList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const s = Store.get(del.dataset.del);
      if (!s) return;
      dialog({
        title: 'Eliminar sorteo',
        body: `<p>¿Eliminar <b>${esc(s.title)}</b> (${esc(fmtShort.format(new Date(s.createdAt)))})?</p><p class="muted">Se borrarán sus ${s.draws.length} registros sacados. No se puede deshacer; descarga un respaldo antes si lo necesitas.</p>`,
        actions: [{ label: 'Cancelar' }, { label: `${icon('trash')} Eliminar`, cls: 'btn-danger', onClick: () => {
          if (S && S.id === s.id && (busy || current)) { toast('Termina el sorteo en pantalla primero', 'warn'); return; }
          Store.remove(s.id);
          if (S && S.id === s.id) {
            const next = Store.all()[0];
            if (next) openSorteo(next);
            else { S = null; closeDrawer(); openConfig(false); return; }
          }
          renderDrawer();
          toast('Sorteo eliminado');
        } }],
      });
      return;
    }
    const li = e.target.closest('.sv');
    if (!li) return;
    if (busy || current) { toast('Termina el sorteo en pantalla primero', 'warn'); return; }
    const s = Store.get(li.dataset.id);
    if (s) { openSorteo(s); closeDrawer(); toast(`Abierto: ${s.title}`); }
  });
  $('#btnBackup').onclick = () => { download(`tombola-respaldo_${stamp()}.json`, JSON.stringify(Store.all(), null, 2), 'application/json'); toast('Respaldo descargado'); };
  $('#btnRestore').onclick = () => $('#fileImport').click();
  $('#fileImport').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const n = Store.importMany(Array.isArray(data) ? data : [data]);
      renderDrawer();
      toast(`${n} sorteo(s) restaurados`);
      if (!S && Store.all()[0]) openSorteo(Store.all()[0]);
    } catch { toast('El archivo no es un respaldo válido', 'warn'); }
  });

  $('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (modalOpen()) closeModal(); else closeDrawer(); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if (e.code === 'Space' && !typing && !modalOpen() && !$('#drawer').classList.contains('open')) {
      e.preventDefault();
      doDraw('premio');
    }
  });
  window.addEventListener('storage', () => { if ($('#drawer').classList.contains('open')) renderDrawer(); });
}

// ---------------------------------------------------------------- inicio
async function init() {
  hydrateIcons();
  try { await Promise.race([document.fonts.load('400 100px "Bebas Neue"'), sleep(2500)]); } catch { /* sigue */ }
  drum = new Drum($('#drum'));
  bindUI();
  const id = Store.getCurrent();
  const s = (id && Store.get(id)) || Store.all()[0];
  if (s) openSorteo(s);
  else { renderControls(); openConfig(false); }
}

init();
