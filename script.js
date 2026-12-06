'use strict';

/* =====================================================================
   1. KONFIGURASI
   ===================================================================== */
const CFG = {
  focal: 40,            // kekuatan perspektif
  camDist: 12,          // jarak kamera di belakang pemain
  horizon: 0.38,        // tinggi horizon (fraksi tinggi layar)
  segPx: 2,             // tinggi irisan jalan (piksel)
  minP: 0.03,           // skala proyeksi terkecil yang digambar (jarak pandang)
  lanes: [-0.75, -0.25, 0.25, 0.75],
  maxSpeed: 240, nitroSpeed: 330,
  accel: 90, nitroAccel: 170, brake: 240, drag: 40,   // km/jam per detik
  carLen: 4, carWidth: 0.3, nearMissGap: 0.56,
  nitroDrain: 32, nitroRegen: 4, nitroMin: 10, nitroNearMiss: 18,
  startTime: 45, checkpointDist: 1500, checkpointBonus: 20, crashPenalty: 3,
  curveAmp: 4.5e-5, sceneryGap: 22,
  storageKey: 'neonRush.highScore'
};
const TAU = Math.PI * 2;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);

const TRAFFIC_COLORS = [
  ['#ff3b5c', '#a81c37'], ['#ffd23f', '#b08a12'], ['#7cff5b', '#3a9a22'],
  ['#b45cff', '#6a28b0'], ['#ff8a2b', '#b2540c'], ['#f2f6ff', '#9aa6bd'], ['#2b7bff', '#1648a8']
];

/* =====================================================================
   2. SINTESIS AUDIO (Web Audio API – tanpa file audio)
   ===================================================================== */
const Sound = (() => {
  let ac = null, master, eng1, eng2, engFilter, engGain, nitroGain, nitroFilter, noiseBuf, muted = false;

  function makeNoise() {
    const len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }
  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac = new AC();
    master = ac.createGain(); master.gain.value = muted ? 0 : 0.5; master.connect(ac.destination);
    noiseBuf = makeNoise();
    // Mesin: sawtooth + square lewat low-pass filter
    engFilter = ac.createBiquadFilter(); engFilter.type = 'lowpass'; engFilter.frequency.value = 400;
    engGain = ac.createGain(); engGain.gain.value = 0;
    eng1 = ac.createOscillator(); eng1.type = 'sawtooth';
    eng2 = ac.createOscillator(); eng2.type = 'square';
    eng1.connect(engFilter); eng2.connect(engFilter); engFilter.connect(engGain); engGain.connect(master);
    eng1.start(); eng2.start();
    // Suara nitro: noise yang diulang dan difilter
    const ns = ac.createBufferSource(); ns.buffer = noiseBuf; ns.loop = true;
    nitroFilter = ac.createBiquadFilter(); nitroFilter.type = 'bandpass'; nitroFilter.frequency.value = 700; nitroFilter.Q.value = 0.8;
    nitroGain = ac.createGain(); nitroGain.gain.value = 0;
    ns.connect(nitroFilter); nitroFilter.connect(nitroGain); nitroGain.connect(master); ns.start();
  }
  function engine(speedNorm, throttle, nitroOn) {
    if (!ac) return;
    const t = ac.currentTime, f = 40 + speedNorm * 170 + (nitroOn ? 25 : 0);
    eng1.frequency.setTargetAtTime(f, t, 0.06);
    eng2.frequency.setTargetAtTime(f * 0.5, t, 0.06);
    engFilter.frequency.setTargetAtTime(350 + speedNorm * 1500, t, 0.08);
    engGain.gain.setTargetAtTime(0.07 + (throttle ? 0.05 : 0) + 0.03 * speedNorm, t, 0.08);
    nitroGain.gain.setTargetAtTime(nitroOn ? 0.28 : 0, t, 0.08);
    nitroFilter.frequency.setTargetAtTime(nitroOn ? 1800 : 700, t, 0.15);
  }
  function silence() {
    if (!ac) return;
    const t = ac.currentTime;
    engGain.gain.setTargetAtTime(0, t, 0.1); nitroGain.gain.setTargetAtTime(0, t, 0.05);
  }
  function tone(freq, delay, dur, type, vol) {
    if (!ac) return;
    const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function chime() { tone(1046, 0, 0.14, 'sine', 0.25); tone(1568, 0.07, 0.2, 'sine', 0.22); }
  function checkpoint() { tone(660, 0, 0.12, 'square', 0.12); tone(880, 0.1, 0.12, 'square', 0.12); tone(1100, 0.2, 0.25, 'square', 0.12); }
  function crash() {
    if (!ac) return;
    const t = ac.currentTime, src = ac.createBufferSource(), lp = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = noiseBuf; lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, t); lp.frequency.exponentialRampToValueAtTime(150, t + 0.7);
    g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.75);
    src.connect(lp); lp.connect(g); g.connect(master); src.start(t); src.stop(t + 0.8);
    const o = ac.createOscillator(), og = ac.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(35, t + 0.4);
    og.gain.setValueAtTime(0.8, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    o.connect(og); og.connect(master); o.start(t); o.stop(t + 0.5);
  }
  function toggleMute() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.5; }
  return { init, engine, silence, chime, checkpoint, crash, toggleMute, getCtx: () => ac, getOut: () => master };
})();

/* =====================================================================
   3. PENANGAN INPUT (keyboard + sentuh)
   ===================================================================== */
const Input = { left: false, right: false, up: false, down: false, nitro: false,
                touch: { left: false, right: false, gas: false, nitro: false, brake: false } };
const KEYMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
                 ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', Space: 'nitro' };

window.addEventListener('keydown', e => {
  // Sedang mengetik (chat / nama / room): serahkan ke input, JANGAN picu W/A/S/D, Space, M, P, Enter, dll.
  if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  // Garage terbuka: Esc = kembali ke menu; tombol lain tidak boleh memicu game (mis. Enter = start)
  if (garageOpen) { if (e.code === 'Escape') { e.preventDefault(); returnToHome(); } return; }
  // H = klakson custom saat balapan
  if (e.code === 'KeyH' && state === 'playing') { if (!e.repeat) playPreviewSound(playerCustomization.horn); return; }
  // Enter saat balapan = buka chat (Enter lagi di dalam chat = kirim & keluar dari chat)
  if (e.code === 'Enter' && (state === 'playing' || state === 'paused')) { e.preventDefault(); Chat.focus(); return; }
  // Angka 1-6 = kirim stiker
  if (state === 'playing' && /^Digit[1-6]$/.test(e.code)) { if (!e.repeat) Net.sendSticker(+e.code.slice(5) - 1); return; }
  if (e.code === 'KeyM') { Sound.toggleMute(); return; }
  if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
    if (state === 'playing') pauseGame(); else if (state === 'paused') resumeGame();
    return;
  }
  // Enter hanya memulai game dari menu/game over, dan diabaikan jika fokus ada di tombol
  // (kalau tidak, Enter pada tombol Home memicu startGame lalu returnToHome sekaligus)
  if (e.code === 'Enter' && (state === 'menu' || state === 'over') && !(e.target.closest && e.target.closest('button'))) { startGame(); return; }
  const k = KEYMAP[e.code];
  if (k) { Input[k] = true; e.preventDefault(); }
});
window.addEventListener('keyup', e => { const k = KEYMAP[e.code]; if (k) Input[k] = false; });
window.addEventListener('blur', () => {
  for (const k of ['left', 'right', 'up', 'down', 'nitro']) Input[k] = false;
  for (const k in Input.touch) Input.touch[k] = false;
  document.querySelectorAll('#touch button').forEach(b => b.classList.remove('down'));
  pauseGame();   // auto-pause saat tab/jendela ditinggalkan
});

document.querySelectorAll('#touch button').forEach(btn => {
  const act = btn.dataset.act;
  btn.addEventListener('pointerdown', e => {
    e.preventDefault(); Input.touch[act] = true;
    btn.setPointerCapture(e.pointerId); btn.classList.add('down');
  });
  const release = () => { Input.touch[act] = false; btn.classList.remove('down'); };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('lostpointercapture', release);
});
window.addEventListener('contextmenu', e => e.preventDefault());

function readControls() {
  const t = Input.touch;
  return {
    steer: (Input.left || t.left ? -1 : 0) + (Input.right || t.right ? 1 : 0),
    throttle: Input.up || t.gas,
    brake: Input.down || t.brake,
    nitro: Input.nitro || t.nitro
  };
}

/* =====================================================================
   4. KELAS PEMAIN & LALU LINTAS
   ===================================================================== */
class Player {
  constructor() { this.reset(); }
  reset() {
    this.x = 0.25; this.z = 0; this.speed = 0; this.vx = 0; this.tilt = 0;
    this.nitro = 100; this.nitroActive = false; this.braking = false;
    this.invuln = 0; this.offroad = false;
  }
  update(dt, c, curve) {
    // Gerak samping (setir + gaya sentrifugal di tikungan)
    const nm = this.speed / CFG.maxSpeed;
    const want = c.steer * 1.3 * clamp(0.3 + this.speed / 90, 0, 1);
    this.vx += (want - this.vx) * Math.min(1, dt * 8);
    this.x += this.vx * dt - curve * nm * 0.6 * dt;
    if (this.x > 1.3) { this.x = 1.3; this.vx = 0; }
    if (this.x < -1.3) { this.x = -1.3; this.vx = 0; }
    this.offroad = Math.abs(this.x) > 1.03;
    // Nitro
    const was = this.nitroActive;
    this.nitroActive = c.nitro && this.nitro > 0 && (was || this.nitro >= CFG.nitroMin);
    this.nitro = this.nitroActive ? Math.max(0, this.nitro - CFG.nitroDrain * dt)
                                  : Math.min(100, this.nitro + CFG.nitroRegen * dt);
    // Kecepatan
    const limit = this.offroad ? 90 : (this.nitroActive ? CFG.nitroSpeed : CFG.maxSpeed);
    this.braking = c.brake && this.speed > 5;
    if (c.brake) this.speed -= CFG.brake * dt;
    else if (this.nitroActive) this.speed += CFG.nitroAccel * dt;
    else if (c.throttle) this.speed += CFG.accel * dt * Math.max(0.2, 1.15 - this.speed / limit);
    else this.speed -= CFG.drag * dt;
    if (this.speed > limit) this.speed -= (this.speed - limit) * Math.min(1, dt * (this.offroad ? 3 : 1.2));
    this.speed = Math.max(0, this.speed);
    this.z += this.speed / 3.6 * dt;
    this.invuln = Math.max(0, this.invuln - dt);
    this.tilt = lerp(this.tilt, this.vx * 0.09, Math.min(1, dt * 10));
  }
}

class TrafficCar {
  constructor(x, z, speed, palette) {
    this.x = x; this.z = z; this.speed = speed; this.palette = palette;
    this.hit = false; this.scored = false; this.minDx = Infinity;
  }
  update(dt) { this.z += this.speed / 3.6 * dt; }
}

/* =====================================================================
   5. STATUS GAME
   ===================================================================== */
const canvas = $('game'), ctx = canvas.getContext('2d');
const el = { score: $('score'), highScore: $('highScore'), time: $('time'), speed: $('speed'),
             nitroFill: $('nitroFill'), nitroBar: $('nitroBar'), toast: $('toast'),
             gauge: $('gauge'), gaugeFill: $('gaugeFill') };
const player = new Player();
let traffic = [];
let state = 'menu', clock = 0, shake = 0, nitroBlend = 0, bgX = 0, overAt = 0, highScore = 0;
const stats = { score: 0, time: CFG.startTime, topSpeed: 0, nearMisses: 0, combo: 1, comboTimer: 0, nextCheckpoint: CFG.checkpointDist };
try { highScore = +localStorage.getItem(CFG.storageKey) || 0; } catch (e) { /* localStorage tidak tersedia */ }

const level = () => 1 + Math.min(9, Math.floor(stats.score / 2000));
const targetTraffic = () => Math.min(36, 7 + level() * 3);
const curveRaw = z => Math.sin(z * 0.0018) * 0.8 + Math.sin(z * 0.0043 + 1.3) * 0.5;
const curveAt = z => CFG.curveAmp * curveRaw(z);

function setText(node, v) { if (node._v !== v) { node._v = v; node.textContent = v; } }
function toast(msg, cls) {
  el.toast.textContent = msg; el.toast.className = ''; void el.toast.offsetWidth;
  el.toast.className = 'show ' + (cls || '');
}

function spawnCar(initial) {
  const lane = CFG.lanes[(Math.random() * 4) | 0];
  const z = player.z + (initial ? rand(70, 1200) : rand(1000, 1250));
  for (const c of traffic) if (c.x === lane && Math.abs(c.z - z) < 34) return false;
  const pal = TRAFFIC_COLORS[(Math.random() * TRAFFIC_COLORS.length) | 0];
  traffic.push(new TrafficCar(lane, z, Math.min(150, 45 + level() * 8 + rand(0, 25)), pal));
  return true;
}
function populate() {
  traffic = [];
  for (let n = 0, guard = 0; n < targetTraffic() && guard < 300; guard++) if (spawnCar(true)) n++;
}

function startGame() {
  Sound.init(); Net.join();
  player.reset(); Particles.clear(); skids.length = 0; shake = 0; nitroBlend = 0;
  Object.assign(stats, { score: 0, time: CFG.startTime, topSpeed: 0, nearMisses: 0, combo: 1, comboTimer: 0, nextCheckpoint: CFG.checkpointDist });
  populate();
  state = 'playing'; document.body.dataset.state = 'playing';
  if (document.activeElement) document.activeElement.blur();
  toast('GO!', 'good');
}

function endGame() {
  state = 'over'; overAt = performance.now();
  Sound.silence();
  const final = Math.floor(stats.score), isBest = final > highScore;
  if (isBest) { highScore = final; try { localStorage.setItem(CFG.storageKey, String(final)); } catch (e) {} }
  $('menuBest').textContent = highScore;
  $('goScore').textContent = final;
  $('goBest').textContent = highScore;
  $('goDist').textContent = (player.z / 1000).toFixed(2) + ' km';
  $('goTop').textContent = Math.round(stats.topSpeed) + ' km/h';
  $('goNear').textContent = stats.nearMisses;
  $('newBest').classList.toggle('on', isBest);
  document.body.dataset.state = 'over';
}

/* ---------- Navigasi: Pause, Resume, Kembali ke Home ---------- */
function releaseInputs() {
  for (const k of ['left', 'right', 'up', 'down', 'nitro']) Input[k] = false;
  for (const k in Input.touch) Input.touch[k] = false;
  document.querySelectorAll('#touch button').forEach(b => b.classList.remove('down'));
}

function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused'; document.body.dataset.state = 'paused';
  Sound.silence(); releaseInputs();
  if (document.activeElement) document.activeElement.blur();
}

function resumeGame() {
  if (state !== 'paused') return;
  state = 'playing'; document.body.dataset.state = 'playing';
  if (document.activeElement) document.activeElement.blur();
}

function returnToHome() {
  closeGarage();
  // Loop requestAnimationFrame sengaja TIDAK dihentikan: ia juga menggerakkan latar menu.
  // Logika game berhenti karena state bukan 'playing'.
  Sound.silence(); releaseInputs();

  // Reset variabel game
  player.reset();
  Particles.clear(); skids.length = 0;
  shake = 0; nitroBlend = 0;
  Object.assign(stats, { score: 0, time: CFG.startTime, topSpeed: 0, nearMisses: 0, combo: 1, comboTimer: 0, nextCheckpoint: CFG.checkpointDist });
  populate();

  // Reset tampilan
  el.toast.className = '';
  el.time.classList.remove('danger');
  setText(el.score, 0); setText(el.speed, 0); setText(el.time, CFG.startTime.toFixed(1));
  $('newBest').classList.remove('on');
  $('menuBest').textContent = highScore;

  // Tampilkan menu utama (CSS mengatur layar lewat data-state)
  state = 'menu'; document.body.dataset.state = 'menu';
  if (document.activeElement) document.activeElement.blur();
}

$('startBtn').addEventListener('click', startGame);
$('restartBtn').addEventListener('click', () => { if (performance.now() - overAt > 400) startGame(); });
$('home-btn').addEventListener('click', returnToHome);        // tombol di layar Game Over
$('pause-home-btn').addEventListener('click', returnToHome);  // tombol di layar Pause
$('pauseBtn').addEventListener('click', pauseGame);
$('resumeBtn').addEventListener('click', resumeGame);

/* =====================================================================
   5b. EFEK VISUAL (glow, partikel, bekas ban, garis kecepatan, gunung)
   ===================================================================== */
// Penanda kualitas. glow dimatikan otomatis jika FPS turun (lihat frame()).
const FX = { glow: true, particles: true, maxParticles: 220 };
let frameDt = 0.016;

// Helper shadowBlur: blur dikali dpr agar tampil sama di layar retina
const glow = (color, blur) => { if (FX.glow) { ctx.shadowColor = color; ctx.shadowBlur = blur * dpr; } };
const noGlow = () => { ctx.shadowBlur = 0; };
// Neon kadang "putus" sebentar; k = indeks properti agar tiap lampu berkedip sendiri
const flicker = k => (Math.sin(clock * 19 + k * 3.7) * Math.sin(clock * 7.3 + k * 1.9) > 0.82) ? 0.3 : 1;

/* ---- Kolam partikel: array datar, hapus dengan swap, jumlah dibatasi (hemat GC) ---- */
const Particles = (() => {
  const list = [];
  const add = p => { if (list.length < FX.maxParticles) list.push(p); };
  return {
    clear() { list.length = 0; },
    sparks(x, y) {                                    // percikan saat tabrakan
      for (let i = 0; i < 28; i++) add({ x, y, vx: rand(-300, 300), vy: rand(-460, -60), g: 900, life: rand(.4, .9), max: .9, size: 3, c: '#ffb02b', add: true });
    },
    flame(x, y, s) {                                  // api knalpot nitro (mengarah ke kamera)
      add({ x: x + rand(-3, 3) * s, y, vx: rand(-30, 30) * s, vy: rand(120, 260) * s, g: 0, life: rand(.18, .32), max: .32, size: rand(5, 9) * s, c: Math.random() < .5 ? '#ff9a2b' : '#35d9ff', add: true, shrink: true });
    },
    smoke(x, y, s, rgb) {                             // asap ban / debu di luar jalan
      add({ x, y, vx: rand(-40, 40) * s, vy: rand(-30, 10) * s, g: 0, life: rand(.5, .9), max: .9, size: rand(6, 12) * s, c: rgb, smoke: true });
    },
    update(dt) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i]; p.life -= dt;
        if (p.life <= 0) { list[i] = list[list.length - 1]; list.pop(); continue; }
        p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      }
    },
    draw(c) {
      for (const p of list) if (p.smoke) {            // lapis 1: asap lembut (blend normal)
        const a = p.life / p.max;
        c.fillStyle = 'rgba(' + p.c + ',' + (a * .35).toFixed(2) + ')';
        c.beginPath(); c.arc(p.x, p.y, p.size * (1 + (1 - a) * 1.5), 0, TAU); c.fill();
      }
      c.globalCompositeOperation = 'lighter';         // lapis 2: api & percikan (additive = efek bloom murah)
      for (const p of list) if (p.add) {
        const a = clamp(p.life / p.max, 0, 1), s = p.shrink ? p.size * a : p.size;
        c.globalAlpha = a; c.fillStyle = p.c; c.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      }
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    }
  };
})();

/* ---- Bekas ban disimpan di koordinat dunia, jadi ikut bergulir bersama jalan ---- */
const skids = [];
function drawSkids() {
  const camZ = player.z - CFG.camDist;
  ctx.fillStyle = 'rgba(4,4,10,.55)';
  for (const s of skids) {
    const dz = s.z - camZ; if (dz < -2 || dz > 400) continue;
    const P = project(dz, s.x), w = Math.max(1, P.p * RH * 0.03), h = Math.max(1.5, P.p * RH * 0.08);
    ctx.fillRect(P.sx - w / 2, P.sy - h, w, h);
  }
}

/* ---- Pemancar efek tiap frame (api nitro, asap drift, bekas ban) ---- */
function emitEffects() {
  if (state !== 'playing' || !FX.particles) return;
  const P = project(CFG.camDist, player.x), w = CFG.carWidth * RH * P.p, s = P.p + 0.3;
  if (player.nitroActive) for (const sx of [-0.3, 0.3]) {
    Particles.flame(P.sx + sx * w, P.sy - w * 0.09, s); Particles.flame(P.sx + sx * w, P.sy - w * 0.09, s);
  }
  const drifting = Math.abs(player.vx) > 1.1 && player.speed > 90;
  if ((drifting || player.offroad) && player.speed > 40 && Math.random() < 0.7)
    for (const sx of [-0.43, 0.43]) Particles.smoke(P.sx + sx * w, P.sy - w * 0.03, s, player.offroad ? '130,100,70' : '210,210,225');
  if (drifting && !player.offroad) for (const sx of [-0.1, 0.1]) skids.push({ z: player.z, x: player.x + sx });
  while (skids.length && skids[0].z < player.z - 30) skids.shift();
  if (skids.length > 160) skids.splice(0, skids.length - 160);
}

/* ---- Garis kecepatan radial: kolam tetap (halus, tidak berkedip acak) ---- */
const streaks = Array.from({ length: 36 }, () => ({ a: Math.random() * TAU, r: Math.random(), w: rand(.6, 1.8) }));
function drawSpeedLines() {
  const k = Math.max(nitroBlend, clamp((player.speed - 180) / 220, 0, 1) * 0.7);
  if (k < 0.05) return;
  const m = Math.hypot(W, H) * 0.5, cx = W / 2, cy = H * 0.5, rgb = nitroBlend > 0.3 ? '120,240,255' : '255,200,255';
  ctx.lineCap = 'round';
  for (const s of streaks) {
    s.r += frameDt * (0.6 + k * 2.2) * (0.5 + s.w * 0.4);
    if (s.r > 1) { s.r = rand(0, 0.1); s.a = Math.random() * TAU; }
    const r1 = m * (0.25 + s.r * 0.75), len = m * 0.06 * (0.3 + s.r * 3) * (0.5 + k);
    ctx.strokeStyle = 'rgba(' + rgb + ',' + (0.5 * k * s.r).toFixed(2) + ')'; ctx.lineWidth = s.w * (1 + s.r * 2);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(s.a) * r1 * 1.5, cy + Math.sin(s.a) * r1);
    ctx.lineTo(cx + Math.cos(s.a) * (r1 + len) * 1.5, cy + Math.sin(s.a) * (r1 + len));
    ctx.stroke();
  }
}

/* ---- Gunung parallax (peta tinggi periodik, sambung mulus) ---- */
const MT_SPAN = 2000, MT_N = 32;
const mountains = [
  { par: 0.12, hf: 0.17, seed: 1.0, rim: 'rgba(255,43,214,.55)', pts: [] },   // lapisan jauh
  { par: 0.28, hf: 0.11, seed: 4.2, rim: 'rgba(37,244,255,.6)',  pts: [] }    // lapisan dekat
];
for (const L of mountains) for (let i = 0; i <= MT_N; i++) {
  const a = i / MT_N * TAU;
  L.pts.push(1 - Math.abs(0.6 * Math.sin(a * 4 + L.seed) + 0.4 * Math.sin(a * 7 + L.seed * 2)));
}
function drawMountains(hy) {
  for (const L of mountains) {
    const off = ((bgX * L.par) % MT_SPAN + MT_SPAN) % MT_SPAN, step = MT_SPAN / MT_N, mh = L.hf * H;
    ctx.fillStyle = L.fill; ctx.strokeStyle = L.rim; ctx.lineWidth = 1.5;
    for (let t = 0; t * MT_SPAN - off < W; t++) {
      const x0 = t * MT_SPAN - off;
      ctx.beginPath(); ctx.moveTo(x0, hy - L.pts[0] * mh);
      for (let i = 1; i <= MT_N; i++) ctx.lineTo(x0 + i * step, hy - L.pts[i] * mh);
      ctx.stroke();                                    // garis punggung gunung bercahaya
      ctx.lineTo(x0 + MT_SPAN, hy); ctx.lineTo(x0, hy); ctx.closePath(); ctx.fill();
    }
  }
}

/* ---- Papan billboard neon yang berkedip ---- */
const SIGN_TEXT = ['NEON', 'RUSH', 'ARCADE', '24H', 'TURBO'];
function drawSign(x, y, p, side, k) {
  const s = p * RH, pw = Math.max(1.5, s * 0.02), bw = s * 0.5, bh = s * 0.22, top = y - s * 0.7;
  const col = (k % 2) ? '#25f4ff' : '#ff2bd6', ga = ctx.globalAlpha;
  ctx.fillStyle = '#2a2d44'; ctx.fillRect(x - pw / 2, top, pw, y - top);          // tiang
  ctx.globalAlpha = ga * flicker(k);
  ctx.fillStyle = 'rgba(8,6,24,.85)'; ctx.fillRect(x - bw / 2, top - bh, bw, bh);
  ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, s * 0.012);
  if (p > 0.1) glow(col, 18);
  ctx.strokeRect(x - bw / 2, top - bh, bw, bh);
  if (bw > 26) {
    ctx.fillStyle = col; ctx.font = '700 ' + Math.round(bh * 0.5) + 'px Orbitron, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(SIGN_TEXT[k % SIGN_TEXT.length], x, top - bh / 2);
  }
  noGlow(); ctx.globalAlpha = ga;
}

/* =====================================================================
   6. DETEKSI TABRAKAN, NEAR-MISS & KEJADIAN
   ===================================================================== */
function checkCollisions() {
  for (const car of traffic) {
    const dz = car.z - player.z, dx = Math.abs(car.x - player.x);
    if (Math.abs(dz) < CFG.carLen) {
      car.minDx = Math.min(car.minDx, dx);
      if (!car.hit && player.invuln <= 0 && dx < CFG.carWidth) crash(car);
    } else if (dz < -CFG.carLen && !car.scored) {
      car.scored = true;
      if (!car.hit && car.minDx < CFG.nearMissGap && player.speed > 90) nearMiss();
    }
  }
}
function nearMiss() {
  const pts = 100 * stats.combo;
  stats.score += pts; stats.nearMisses++;
  stats.combo = Math.min(5, stats.combo + 1); stats.comboTimer = 3;
  player.nitro = Math.min(100, player.nitro + CFG.nitroNearMiss);
  Sound.chime();
  toast('NEAR MISS +' + pts + (stats.combo > 2 ? '  x' + (stats.combo - 1) : ''));
}
function crash(car) {
  car.hit = true; player.invuln = 1.4;
  player.speed = Math.max(35, player.speed * 0.4);
  player.vx = (player.x >= car.x ? 1 : -1) * 1.4;
  stats.time -= CFG.crashPenalty; stats.combo = 1; shake = 1;
  Sound.crash(); toast('CRASH  -' + CFG.crashPenalty + 's', 'bad');
  const p = project(CFG.camDist, player.x);
  Particles.sparks(p.sx, p.sy - 30 * p.p);
}

/* =====================================================================
   7. UPDATE
   ===================================================================== */
function update(dt) {
  if (state === 'paused') return;   // dunia membeku, render tetap jalan
  clock += dt;
  if (state === 'menu') {                       // mode atraksi: mobil melaju otomatis
    player.speed = 110; player.z += player.speed / 3.6 * dt; player.x = Math.sin(clock * 0.5) * 0.6;
  } else {
    const live = state === 'playing';
    const c = live ? readControls() : { steer: 0, throttle: false, brake: true, nitro: false };
    const wasNitro = player.nitroActive;
    player.update(dt, c, curveRaw(player.z));
    if (live && player.nitroActive && !wasNitro) playBoostSound();
    if (live) {
      stats.topSpeed = Math.max(stats.topSpeed, player.speed);
      stats.score += player.speed * dt * 0.12;
      stats.time -= dt;
      stats.comboTimer -= dt; if (stats.comboTimer <= 0) stats.combo = 1;
      if (player.z >= stats.nextCheckpoint) {
        stats.nextCheckpoint += CFG.checkpointDist; stats.time += CFG.checkpointBonus;
        Sound.checkpoint(); toast('CHECKPOINT  +' + CFG.checkpointBonus + 's', 'good');
      }
      if (player.offroad && player.speed > 40) shake = Math.max(shake, 0.15);
      Sound.engine(player.speed / CFG.nitroSpeed, c.throttle || player.nitroActive, player.nitroActive);
      checkCollisions();
      if (stats.time <= 0) { stats.time = 0; endGame(); }
    }
  }
  // Pengelolaan lalu lintas
  for (const car of traffic) car.update(dt);
  const far = player.z + 1450;
  traffic = traffic.filter(c => c.z < far && c.z > player.z - 60);
  for (let tries = 0; traffic.length < targetTraffic() && tries < 3; tries++) spawnCar(false);
  // Efek
  nitroBlend = lerp(nitroBlend, player.nitroActive ? 1 : 0, Math.min(1, dt * 4));
  shake = Math.max(0, shake - dt * 2);
  bgX += curveRaw(player.z) * (player.speed / CFG.maxSpeed) * 90 * dt;
  Particles.update(dt); emitEffects();
  if (state === 'playing') updateHud();
}

function updateHud() {
  setText(el.score, Math.floor(stats.score));
  setText(el.highScore, Math.floor(Math.max(highScore, stats.score)));
  setText(el.speed, Math.round(player.speed));
  setText(el.time, Math.max(0, stats.time).toFixed(1));
  el.time.classList.toggle('danger', stats.time < 10);
  el.nitroFill.style.width = player.nitro.toFixed(1) + '%';
  el.nitroBar.classList.toggle('active', player.nitroActive);
  // Speedometer melingkar: 235.6 = panjang busur terlihat (270°); berdenyut lewat kelas CSS
  el.gaugeFill.style.strokeDashoffset = (235.6 * (1 - clamp(player.speed / CFG.nitroSpeed, 0, 1))).toFixed(1);
  el.gauge.classList.toggle('nitro', player.nitroActive);
  el.gauge.classList.toggle('max', player.speed >= CFG.maxSpeed - 3);
}

/* =====================================================================
   8. RENDERER (jalan pseudo-3D, pemandangan, mobil prosedural)
   ===================================================================== */
let W = 0, H = 0, RH = 0, dpr = 1, focal = CFG.focal, camX = 0;
let skyGrad, vignette, hazeGrad;
const rows = [], stars = [], buildings = [], SKY_SPAN = 1800;

for (let i = 0; i < 80; i++) stars.push({ x: Math.random(), y: Math.random(), s: rand(1, 2.2), a: rand(0.3, 1) });
for (let x = 0; x < SKY_SPAN;) {
  const w = rand(28, 80);
  buildings.push({ x, w, hf: rand(0.03, 0.14), c: Math.random() < 0.5 ? '#25f4ff' : '#ff2bd6' });
  x += w + rand(0, 12);
}

function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  RH = Math.min(W * 0.44, H * 0.78);
  const hy = H * CFG.horizon;
  skyGrad = ctx.createLinearGradient(0, 0, 0, hy);          // langit synthwave 6 warna
  [[0, '#04020d'], [.25, '#12062e'], [.5, '#2a0b52'], [.75, '#5c1262'], [.9, '#a3206f'], [1, '#ff5a9a']]
    .forEach(([o, c]) => skyGrad.addColorStop(o, c));
  hazeGrad = ctx.createLinearGradient(0, hy, 0, hy + H * 0.1);
  hazeGrad.addColorStop(0, 'rgba(255,90,170,.5)'); hazeGrad.addColorStop(.4, 'rgba(160,30,120,.2)'); hazeGrad.addColorStop(1, 'rgba(160,30,120,0)');
  for (const L of mountains) {                               // isi gradasi vertikal tiap lapisan gunung
    L.fill = ctx.createLinearGradient(0, hy - L.hf * H, 0, hy);
    L.fill.addColorStop(0, L.par < 0.2 ? '#3a1163' : '#2a0c4a'); L.fill.addColorStop(1, '#12062a');
  }
  vignette = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  vignette.addColorStop(0, 'rgba(0,0,0,0)'); vignette.addColorStop(1, 'rgba(0,0,0,.6)');
}
window.addEventListener('resize', resize);

/* Bangun baris jalan tiap frame (bawah → horizon), mengakumulasi offset tikungan */
function buildRows() {
  const hy = H * CFG.horizon, camZ = player.z - CFG.camDist;
  focal = CFG.focal * (1 - 0.22 * nitroBlend);          // nitro melebarkan FOV
  camX = player.x * 0.55;
  rows.length = 0;
  let dx = 0, off = 0, prev = 0;
  for (let j = 0; ; j++) {
    const y = H - j * CFG.segPx, p = (y - hy) / (H - hy);
    if (p <= CFG.minP) break;
    const dz = focal * (1 / p - 1), step = dz - prev; prev = dz;
    dx += curveAt(camZ + dz) * step; off += dx * step;
    rows.push({ y, p, dz, off });
  }
}

/* Proyeksikan titik pada kedalaman relatif dz dan posisi samping x */
function project(dz, x) {
  const hy = H * CFG.horizon, p = focal / (focal + dz), y = hy + (H - hy) * p;
  const j = clamp(Math.round((H - y) / CFG.segPx), 0, rows.length - 1);
  return { p, sy: y, sx: W / 2 + (rows[j].off - camX + x) * p * RH };
}

function drawSky(hy) {
  ctx.fillStyle = skyGrad; ctx.fillRect(0, 0, W, hy + 1);
  ctx.fillStyle = '#fff';
  for (const s of stars) {
    ctx.globalAlpha = s.a;
    ctx.fillRect(((s.x * W + bgX * 0.05) % W + W) % W, s.y * hy * 0.8, s.s, s.s);
  }
  ctx.globalAlpha = 1;
  // Matahari retro
  const sx = W * 0.5 + Math.sin(bgX / 1500) * W * 0.15, r = hy * 0.3, sy = hy * 0.8;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, hy); ctx.clip();
  const sg = ctx.createLinearGradient(0, sy - r, 0, sy + r);
  sg.addColorStop(0, '#ffe14d'); sg.addColorStop(1, '#ff2bd6');
  ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU); ctx.fill();
  ctx.fillStyle = '#2a0f4a';
  for (let i = 0; i < 5; i++) ctx.fillRect(sx - r, sy + r * (0.05 + i * 0.19), r * 2, r * 0.03 * (i + 1));
  ctx.restore();
  // Cahaya bloom matahari + gunung (digambar di belakang gedung)
  const bl = ctx.createRadialGradient(sx, sy, r * 0.6, sx, sy, r * 2.8);
  bl.addColorStop(0, 'rgba(255,90,200,.45)'); bl.addColorStop(1, 'rgba(255,90,200,0)');
  ctx.fillStyle = bl; ctx.fillRect(0, 0, W, hy);
  drawMountains(hy);
  // Siluet kota (parallax)
  const off = ((bgX * 0.5) % SKY_SPAN + SKY_SPAN) % SKY_SPAN;
  for (let t = 0; t * SKY_SPAN - off < W; t++) {
    for (const b of buildings) {
      const bx = b.x + t * SKY_SPAN - off;
      if (bx > W || bx + b.w < 0) continue;
      const bh = b.hf * H;
      ctx.fillStyle = '#140c30'; ctx.fillRect(bx, hy - bh, b.w, bh);
      ctx.fillStyle = b.c; ctx.fillRect(bx, hy - bh, b.w, 2);
    }
  }
}

function drawRoad(hy) {
  const camZ = player.z - CFG.camDist, seg = CFG.segPx;
  ctx.fillStyle = '#0b1a14'; ctx.fillRect(0, hy, W, H - hy);
  for (let j = 0; j < rows.length; j++) {
    const r = rows[j], z = camZ + r.dz, y = r.y - seg;
    const cx = W / 2 + (r.off - camX) * r.p * RH, rw = r.p * RH, band = Math.floor(z / 10) & 1;
    ctx.fillStyle = band ? '#0a1812' : '#0e2119'; ctx.fillRect(0, y, W, seg + 1);          // rumput
    const rb = rw * 0.07;
    ctx.fillStyle = (Math.floor(z / 6) & 1) ? '#ff2bd6' : '#e8f6ff';                         // garis pinggir
    ctx.fillRect(cx - rw - rb, y, rb, seg + 1); ctx.fillRect(cx + rw, y, rb, seg + 1);
    ctx.fillStyle = band ? '#1a1c2b' : '#202336'; ctx.fillRect(cx - rw, y, rw * 2, seg + 1); // aspal
    const lw = Math.max(1, rw * 0.012);
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(cx - lw, y, lw * 2, seg + 1);                    // garis tengah
    if (Math.floor(z / 8) & 1) {                                                             // garis putus-putus
      ctx.fillStyle = '#e9f3ff';
      ctx.fillRect(cx - 0.5 * rw - lw, y, lw * 2, seg + 1); ctx.fillRect(cx + 0.5 * rw - lw, y, lw * 2, seg + 1);
    }
  }
  // Tepi jalan neon bercahaya: dua stroke batch, jadi hanya 2 gambar bayangan per frame
  ctx.lineWidth = 2;
  for (const side of [-1, 1]) {
    ctx.strokeStyle = side < 0 ? '#25f4ff' : '#ff2bd6'; glow(ctx.strokeStyle, 14);
    ctx.beginPath();
    for (let j = 0; j < rows.length; j += 3) {
      const r = rows[j], x = W / 2 + (r.off - camX) * r.p * RH + side * r.p * RH;
      j === 0 ? ctx.moveTo(x, r.y) : ctx.lineTo(x, r.y);
    }
    ctx.stroke();
  }
  noGlow();
  ctx.fillStyle = hazeGrad; ctx.fillRect(0, hy, W, H * 0.1);
}

function drawHeadlights() {
  if (state === 'menu') return;
  const a = project(CFG.camDist, player.x), b = project(CFG.camDist + 150, player.x);
  ctx.fillStyle = 'rgba(255,245,200,.10)';
  ctx.beginPath();
  ctx.moveTo(a.sx - 0.1 * a.p * RH, a.sy); ctx.lineTo(a.sx + 0.1 * a.p * RH, a.sy);
  ctx.lineTo(b.sx + 0.4 * b.p * RH, b.sy); ctx.lineTo(b.sx - 0.4 * b.p * RH, b.sy);
  ctx.closePath(); ctx.fill();
}

function rr(x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }

/* Mobil prosedural tampak belakang: titik asal = tengah-bawah (kontak tanah) */
function drawCar(x, y, w, o) {
  const h = w * 0.62;
  ctx.save(); ctx.translate(x, y); if (o.tilt) ctx.rotate(o.tilt);
  ctx.fillStyle = 'rgba(0,0,0,.45)';                                   // bayangan
  ctx.beginPath(); ctx.ellipse(0, 0, w * 0.58, w * 0.1, 0, 0, TAU); ctx.fill();
  if (o.me) {                                                           // mobil milik pemain: warna + neon dari Garage
    const cu = applyPlayerCustomization(ctx, 0, 0, w, h);
    o = Object.assign({}, o, { color: cu.color, dark: cu.dark });
  }
  if (o.nitro) {                                                        // api nitro
    for (const s of [-0.3, 0.3]) {
      const fl = 0.7 + Math.random() * 0.6, fx = s * w;
      ctx.fillStyle = '#ff9a2b'; ctx.beginPath();
      ctx.moveTo(fx - w * 0.08, -h * 0.2); ctx.lineTo(fx + w * 0.08, -h * 0.2); ctx.lineTo(fx, h * 0.55 * fl); ctx.fill();
      ctx.fillStyle = '#35d9ff'; ctx.beginPath();
      ctx.moveTo(fx - w * 0.045, -h * 0.2); ctx.lineTo(fx + w * 0.045, -h * 0.2); ctx.lineTo(fx, h * 0.3 * fl); ctx.fill();
    }
  }
  ctx.fillStyle = '#0a0a10';                                            // ban
  ctx.fillRect(-w * 0.5, -h * 0.34, w * 0.14, h * 0.34); ctx.fillRect(w * 0.36, -h * 0.34, w * 0.14, h * 0.34);
  ctx.fillStyle = o.color; rr(-w * 0.5, -h * 0.64, w, h * 0.5, w * 0.07); ctx.fill();   // bodi bawah
  ctx.fillStyle = o.dark;                                               // kabin
  ctx.beginPath(); ctx.moveTo(-w * 0.4, -h * 0.62); ctx.lineTo(-w * 0.28, -h * 1.02);
  ctx.lineTo(w * 0.28, -h * 1.02); ctx.lineTo(w * 0.4, -h * 0.62); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#0b1a2e';                                            // kaca belakang
  ctx.beginPath(); ctx.moveTo(-w * 0.33, -h * 0.66); ctx.lineTo(-w * 0.24, -h * 0.96);
  ctx.lineTo(w * 0.24, -h * 0.96); ctx.lineTo(w * 0.33, -h * 0.66); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.18)';
  ctx.beginPath(); ctx.moveTo(-w * 0.22, -h * 0.94); ctx.lineTo(-w * 0.08, -h * 0.94); ctx.lineTo(-w * 0.18, -h * 0.68); ctx.lineTo(-w * 0.3, -h * 0.68); ctx.fill();
  if (o.player) {                                                       // spoiler
    ctx.fillStyle = '#10121c'; ctx.fillRect(-w * 0.44, -h * 0.84, w * 0.05, h * 0.22); ctx.fillRect(w * 0.39, -h * 0.84, w * 0.05, h * 0.22);
    ctx.fillStyle = o.dark; ctx.fillRect(-w * 0.52, -h * 0.9, w * 1.04, h * 0.09);
  }
  const lightCol = o.brake ? '#ff1a3c' : '#c4112f';                     // lampu belakang
  ctx.fillStyle = 'rgba(255,30,60,' + (o.brake ? 0.45 : 0.22) + ')';
  ctx.beginPath(); ctx.ellipse(-w * 0.34, -h * 0.46, w * 0.2, h * 0.16, 0, 0, TAU); ctx.ellipse(w * 0.34, -h * 0.46, w * 0.2, h * 0.16, 0, 0, TAU); ctx.fill();
  if (o.glow) glow('#ff1a3c', o.brake ? 26 : 16);                       // bloom hanya untuk pemain + mobil dekat
  ctx.fillStyle = lightCol; ctx.fillRect(-w * 0.46, -h * 0.54, w * 0.24, h * 0.13); ctx.fillRect(w * 0.22, -h * 0.54, w * 0.24, h * 0.13);
  noGlow();
  ctx.fillStyle = '#15151c'; ctx.fillRect(-w * 0.5, -h * 0.2, w, h * 0.12);   // bumper
  ctx.fillStyle = '#e8eefc'; ctx.fillRect(-w * 0.13, -h * 0.4, w * 0.26, h * 0.1); // plat nomor
  ctx.fillStyle = '#6b7088';                                            // knalpot
  ctx.beginPath(); ctx.arc(-w * 0.3, -h * 0.14, w * 0.04, 0, TAU); ctx.arc(w * 0.3, -h * 0.14, w * 0.04, 0, TAU); ctx.fill();
  ctx.restore();
}

function drawTree(x, y, p, h) {
  const s = p * RH, tw = s * 0.05, th = s * 0.18, cols = ['#0d4a3a', '#0f5f46', '#13785a'];
  ctx.fillStyle = '#2b1b2e'; ctx.fillRect(x - tw / 2, y - th, tw, th);
  ctx.lineWidth = Math.max(1, s * 0.006); ctx.strokeStyle = 'rgba(45,255,176,.55)';
  for (let i = 0; i < 3; i++) {
    const bw = s * (0.42 - i * 0.1) * (0.8 + h * 0.4), by = y - th - i * s * 0.2;
    ctx.fillStyle = cols[i]; ctx.beginPath();
    ctx.moveTo(x - bw / 2, by); ctx.lineTo(x + bw / 2, by); ctx.lineTo(x, by - s * 0.3); ctx.closePath();
    ctx.fill(); ctx.stroke();
  }
}

function drawLamp(x, y, p, side, k) {
  const s = p * RH, ph = s * 0.9, pw = Math.max(1.5, s * 0.02), ga = ctx.globalAlpha;
  ctx.fillStyle = '#2a2d44'; ctx.fillRect(x - pw / 2, y - ph, pw, ph);
  const ax = x - side * s * 0.28, ay = y - ph, r = Math.max(2, s * 0.035);
  ctx.strokeStyle = '#2a2d44'; ctx.lineWidth = pw; ctx.beginPath(); ctx.moveTo(x, ay); ctx.lineTo(ax, ay); ctx.stroke();
  ctx.globalAlpha = ga * flicker(k);                                   // yang berkedip lampunya, bukan tiangnya
  ctx.fillStyle = 'rgba(255,43,214,.08)'; ctx.beginPath(); ctx.ellipse(ax, y, s * 0.22, s * 0.035, 0, 0, TAU); ctx.fill(); // genangan cahaya di jalan
  ctx.fillStyle = 'rgba(255,43,214,.16)'; ctx.beginPath(); ctx.arc(ax, ay, r * 4, 0, TAU); ctx.fill();
  if (p > 0.1) glow('#ff2bd6', 22);                                     // bloom asli hanya untuk lampu yang dekat
  ctx.fillStyle = '#ffd6fa'; ctx.beginPath(); ctx.arc(ax, ay, r, 0, TAU); ctx.fill();
  noGlow(); ctx.globalAlpha = ga;
}

/* Nama pemain + gelembung stiker (digambar paling akhir agar selalu di atas) */
function drawTags(list) {
  const now = performance.now();
  for (const t of list) {
    if (t.w < 14) continue;
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const top = t.y - t.w * 0.72;                                   // atap mobil
    if (t.name && t.w > 26) {
      ctx.globalAlpha = t.a; ctx.font = '800 ' + clamp(t.w * 0.2, 11, 15) + 'px Rajdhani, sans-serif';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(5,3,15,.85)'; ctx.strokeText(t.name, t.x, top - 9);
      ctx.fillStyle = '#fff'; ctx.fillText(t.name, t.x, top - 9);
    }
    const st = t.st;
    if (st && now < st.until) {
      const age = (now - (st.until - 2000)) / 1000;                 // 0 → 2 detik
      const sc = age < 0.15 ? 0.4 + (age / 0.15) * 0.75 : age < 0.3 ? 1.15 - ((age - 0.15) / 0.15) * 0.15 : 1;  // pop
      const fade = age > 1.6 ? Math.max(0, 1 - (age - 1.6) / 0.4) : 1;
      const fs = clamp(t.w * 0.45, 22, 40), isTxt = st.s === 'GG';
      ctx.font = (isTxt ? '900 ' : '') + fs + 'px ' + (isTxt ? 'Orbitron, ' : '') + 'sans-serif';
      const bw = Math.max(fs + 18, ctx.measureText(st.s).width + 22), bh = fs + 16;
      ctx.globalAlpha = fade;
      ctx.translate(t.x, top - 26 - age * 14);                      // melayang naik pelan
      ctx.scale(sc, sc);
      ctx.fillStyle = 'rgba(255,255,255,.94)'; ctx.strokeStyle = '#25f4ff'; ctx.lineWidth = 2;
      rr(-bw / 2, -bh, bw, bh, 12); ctx.fill(); ctx.stroke();       // balon
      ctx.beginPath(); ctx.moveTo(-7, -1); ctx.lineTo(0, 10); ctx.lineTo(7, -1); ctx.closePath(); ctx.fill(); // ekor
      ctx.fillStyle = isTxt ? '#ff2bd6' : '#10121c';
      ctx.fillText(st.s, 0, -bh / 2 + 1);
    }
    ctx.restore();
  }
}

/* Pemandangan + lalu lintas + pemain, diurutkan jauh → dekat */
function drawObjects() {
  const camZ = player.z - CFG.camDist, far = rows[rows.length - 1].dz, G = CFG.sceneryGap, items = [];
  for (let z = Math.ceil(camZ / G) * G; z - camZ < far; z += G) {
    const k = Math.round(z / G);
    for (const side of [-1, 1]) {
      const h = Math.abs(Math.sin(k * 12.9898 + side * 78.233) * 43758.5453) % 1;
      if (k % 4 === 0) items.push({ dz: z - camZ, t: 'lamp', x: side * 1.2, side, k });
      else if (k % 9 === 5) items.push({ dz: z - camZ, t: 'sign', x: side * 1.75, side, k });
      else if (h > 0.4) items.push({ dz: z - camZ, t: 'tree', x: side * (1.55 + h * 0.9), h });
    }
  }
  for (const car of traffic) { const dz = car.z - camZ; if (dz > -4 && dz < far) items.push({ dz, t: 'car', car, x: car.x }); }
  if (state !== 'menu') for (const r of Net.remotes.values()) {          // pemain online (ghost, tanpa tabrakan)
    if (!r.live) continue;
    const dz = r.z - camZ; if (dz > -4 && dz < far) items.push({ dz, t: 'ghost', r, x: r.x });
  }
  if (state !== 'menu' && !(player.invuln > 0 && Math.floor(player.invuln * 14) % 2)) items.push({ dz: CFG.camDist, t: 'me', x: player.x });
  const tags = [];
  items.sort((a, b) => b.dz - a.dz);
  for (const it of items) {
    if (it.dz < -3) continue;
    const P = project(it.dz, it.x);
    ctx.globalAlpha = clamp((far - it.dz) / 250, 0, 1);
    if (it.t === 'tree') drawTree(P.sx, P.sy, P.p, it.h);
    else if (it.t === 'lamp') drawLamp(P.sx, P.sy, P.p, it.side, it.k);
    else if (it.t === 'sign') drawSign(P.sx, P.sy, P.p, it.side, it.k);
    else if (it.t === 'car') drawCar(P.sx, P.sy, CFG.carWidth * RH * P.p, { color: it.car.palette[0], dark: it.car.palette[1], brake: false, glow: it.dz < 400 });
    else if (it.t === 'ghost') {
      const w = CFG.carWidth * RH * P.p, r = it.r;
      drawCar(P.sx, P.sy, w, { color: 'hsl(' + r.hue + ',90%,55%)', dark: 'hsl(' + r.hue + ',90%,32%)', player: true, glow: it.dz < 400, brake: false });
      tags.push({ x: P.sx, y: P.sy, w, a: ctx.globalAlpha, name: r.name, st: r.sticker });
    } else {
      const w = CFG.carWidth * RH * P.p;
      drawCar(P.sx, P.sy, w, { me: true, color: '#19e6ff', dark: '#0a8fb0', player: true, glow: true, tilt: player.tilt, nitro: player.nitroActive, brake: player.braking });
      tags.push({ x: P.sx, y: P.sy, w, a: 1, name: '', st: Net.mySticker });
    }
  }
  ctx.globalAlpha = 1;
  drawTags(tags);
}

function render() {
  const hy = H * CFG.horizon;
  buildRows();
  ctx.save();
  if (shake > 0.01) ctx.translate(rand(-1, 1) * shake * 8, rand(-1, 1) * shake * 8);
  drawSky(hy); drawRoad(hy); drawSkids(); drawHeadlights(); drawObjects(); Particles.draw(ctx); drawSpeedLines();
  ctx.restore();
  if (nitroBlend > 0.02) { ctx.fillStyle = 'rgba(37,244,255,' + (0.07 * nitroBlend).toFixed(3) + ')'; ctx.fillRect(0, 0, W, H); }
  ctx.fillStyle = vignette; ctx.fillRect(0, 0, W, H);
}

/* =====================================================================
   9. LOOP UTAMA (requestAnimationFrame + deltaTime)
   ===================================================================== */
let last = 0, avgDt = 0.016, slow = 0;
function frame(ts) {
  const dt = Math.min(0.05, (ts - last) / 1000 || 0);   // dibatasi agar aman saat pindah tab
  last = ts; frameDt = dt;
  // Kualitas otomatis: jika frame time rata-rata > ~45 FPS selama 2 detik, matikan shadowBlur & kurangi partikel
  avgDt = lerp(avgDt, dt, 0.05);
  if (FX.glow && state === 'playing' && avgDt > 0.022) { if ((slow += dt) > 2) { FX.glow = false; FX.maxParticles = 110; } } else slow = 0;
  update(dt);
  Net.tick(dt);
  render();
  requestAnimationFrame(frame);
}

/* =====================================================================
   10. MULTIPLAYER (Socket.io), CHAT, DAN STIKER
   ===================================================================== */
// Produksi: server Socket.IO satu origin dengan website (mendukung HTTPS).
// Development via VS Code Live Server: hubungkan ke backend Node di port 3000.
const DEV_PORTS = ['5500', '5501', '5173', '8080'];
const SERVER_URL = location.protocol === 'file:'
  ? 'http://localhost:3000'
  : (DEV_PORTS.includes(location.port)
      ? location.protocol + '//' + location.hostname + ':3000'
      : location.origin);
const STICKERS = ['🔥', '🏎️', '💥', 'GG', '😎', '👍'];      // urutan = tombol roda & hotkey 1-6 (harus sama dengan server)
const store = {
  get(k, d) { try { return localStorage.getItem('neonRush.' + k) || d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('neonRush.' + k, v); } catch (e) {} }
};
const pad2 = n => String(n).padStart(2, '0');
const clockStr = t => { const d = new Date(t); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };

const Chat = (() => {
  const box = $('chat'), log = $('chatLog'), input = $('chatInput'), toggle = $('chatToggle'), badge = $('chatBadge');
  const mobile = window.matchMedia('(max-width: 820px), (hover: none) and (pointer: coarse)');
  let open = false, unread = 0;

  function setOpen(v) {
    open = v; box.classList.toggle('collapsed', !v); toggle.hidden = v;
    if (v) { unread = 0; badge.hidden = true; log.scrollTop = log.scrollHeight; }
  }
  // Selalu textContent (BUKAN innerHTML) → aman dari injeksi HTML/XSS
  function add(m) {
    const li = document.createElement('li');
    li.className = 'msg' + (m.sys ? ' sys' : '') + (m.me ? ' me' : '');
    if (m.sys) li.textContent = m.text;
    else {
      const t = document.createElement('time'), b = document.createElement('b'), s = document.createElement('span');
      t.textContent = clockStr(m.t); b.textContent = m.name; s.textContent = m.text;
      li.append(t, b, s);
    }
    const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
    log.appendChild(li);
    while (log.children.length > 80) log.removeChild(log.firstChild);
    if (stick) log.scrollTop = log.scrollHeight;
    if (!open && !m.me) { unread++; badge.textContent = unread > 9 ? '9+' : unread; badge.hidden = false; }
  }
  function focus() { if (!open) setOpen(true); releaseInputs(); input.focus(); }
  function send() {
    const text = input.value.trim();
    input.value = '';
    if (text) Net.sendChat(text);
  }
  input.addEventListener('keydown', e => {
    if (e.code === 'Enter') { e.preventDefault(); send(); input.blur(); }     // Enter = kirim lalu kembali ke game
    else if (e.code === 'Escape') { e.preventDefault(); input.blur(); }        // Esc = batal
  });
  $('chatSend').addEventListener('click', () => { send(); input.focus(); });
  $('chatClose').addEventListener('click', () => setOpen(false));
  toggle.addEventListener('click', () => { setOpen(true); });
  setOpen(!mobile.matches);                                                   // di HP: tertutup secara default
  return { add, focus, setOpen };
})();

const Net = (() => {
  let sock = null, myId = null, joined = '', sendT = 0, boardT = 0;
  const remotes = new Map();
  const mySticker = { s: '', until: 0 };
  let lastSticker = 0;
  const nameEl = $('nameInput'), roomEl = $('roomInput'), statusEl = $('netStatus');

  nameEl.value = store.get('name', 'Racer' + ((Math.random() * 900 + 100) | 0));
  roomEl.value = store.get('room', 'lobby');
  const cleanName = () => nameEl.value.replace(/[<>]/g, '').trim().slice(0, 16) || 'Racer';
  const cleanRoom = () => roomEl.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20) || 'lobby';
  const online = () => !!(sock && sock.connected);
  const hueOf = id => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360; return h; };
  const sys = text => Chat.add({ sys: true, text });
  function setStatus(on) { statusEl.textContent = on ? '● ONLINE' : '● OFFLINE'; statusEl.className = 'net ' + (on ? 'on' : 'off'); }

  function addRemote(p) {
    remotes.set(p.id, { id: p.id, name: p.name, x: p.x, z: p.z, tx: p.x, pz: p.z, speed: p.speed || 0, score: p.score || 0,
                        lap: p.lap || 0, live: !!p.live, seen: performance.now(), hue: hueOf(p.id), sticker: null });
  }

  function renderBoard() {
    const rows = [{ me: true, name: cleanName(), score: Math.floor(stats.score), lap: Math.floor(player.z / CFG.checkpointDist) }];
    for (const r of remotes.values()) rows.push({ name: r.name, score: r.score, lap: r.lap });
    rows.sort((a, b) => b.score - a.score);
    const ul = $('players'); ul.textContent = '';
    for (const r of rows) {
      const li = document.createElement('li'), b = document.createElement('b'), sp = document.createElement('span');
      if (r.me) li.className = 'me';
      b.textContent = r.name; sp.textContent = r.score + ' · CP' + r.lap;
      li.append(b, sp); ul.appendChild(li);
    }
  }

  function connect() {
    if (typeof io === 'undefined') { sys('Socket.io not loaded – single-player mode.'); return; }
    sock = io(SERVER_URL, { transports: ['websocket', 'polling'], reconnectionDelayMax: 4000 });
    sock.on('connect', () => { setStatus(true); joined = ''; join(); });
    sock.on('disconnect', () => { setStatus(false); remotes.clear(); myId = null; sys('Disconnected from server.'); renderBoard(); });
    sock.on('connect_error', () => setStatus(false));
    sock.on('joined', d => {
      myId = d.id; joined = d.name + '@' + d.room; remotes.clear();
      d.players.forEach(addRemote);
      sys('Joined room "' + d.room + '" as ' + d.name + ' (' + (d.players.length + 1) + ' online)');
      renderBoard();
    });
    sock.on('player:join', p => { addRemote(p); sys(p.name + ' joined the room'); renderBoard(); });
    sock.on('player:leave', d => { const r = remotes.get(d.id); if (r) { sys(r.name + ' left'); remotes.delete(d.id); renderBoard(); } });
    sock.on('state', d => {
      const r = remotes.get(d.id); if (!r) return;
      r.tx = d.x; r.pz = d.z; r.speed = d.speed; r.score = d.score; r.lap = d.lap; r.live = d.live; r.seen = performance.now();
      if (!r.init) { r.x = d.x; r.z = d.z; r.init = true; }               // kemunculan pertama: tanpa meluncur dari 0
    });
    sock.on('chat', d => Chat.add({ name: d.name, text: d.text, t: d.t, me: d.id === myId }));
    sock.on('sticker', d => { const r = remotes.get(d.id); if (r) r.sticker = { s: d.s, until: performance.now() + 2000 }; });
  }

  function join() {
    store.set('name', cleanName()); store.set('room', cleanRoom());
    if (!online()) return;
    const key = cleanName() + '@' + cleanRoom();
    if (key !== joined) sock.emit('join', { name: cleanName(), room: cleanRoom() });
  }

  function sendChat(text) {
    if (!online()) { sys('Offline – start the server (node server.js).'); return; }
    sock.emit('chat', text);                    // server menyiarkan balik ke SEMUA pemain di room, termasuk kita
  }

  function sendSticker(i) {
    const s = STICKERS[i], now = performance.now();
    if (!s || state !== 'playing' || now - lastSticker < 1000) return;
    lastSticker = now;
    mySticker.s = s; mySticker.until = now + 2000;                           // tampil di mobil kita sendiri
    if (online()) sock.emit('sticker', s);                                    // dan di layar pemain lain
  }

  // Dipanggil tiap frame: kirim posisi kita + haluskan posisi pemain lain
  function tick(dt) {
    sendT += dt; boardT += dt;
    const active = state === 'playing' || state === 'paused';
    if (online() && sendT >= (active ? 0.05 : 1)) {                           // 20x/dtk saat balapan, 1x/dtk saat idle
      sendT = 0;
      sock.volatile.emit('state', {
        x: +player.x.toFixed(3), z: Math.round(player.z), speed: state === 'paused' ? 0 : Math.round(player.speed),
        score: Math.floor(stats.score), lap: Math.floor(player.z / CFG.checkpointDist), live: active
      });
    }
    const now = performance.now(), k = Math.min(1, dt * 10);
    for (const r of remotes.values()) {
      if (r.live && now - r.seen > 4000) r.live = false;                      // tidak ada kabar → sembunyikan
      r.pz += r.speed / 3.6 * dt;                                             // prediksi gerak di antara paket
      r.z = lerp(r.z, r.pz, k); r.x = lerp(r.x, r.tx, k);                     // interpolasi halus
    }
    if (boardT > 0.5) { boardT = 0; renderBoard(); }
  }

  nameEl.addEventListener('change', join); roomEl.addEventListener('change', join);
  for (const el2 of [nameEl, roomEl]) el2.addEventListener('keydown', e => { if (e.code === 'Enter') el2.blur(); });
  connect(); renderBoard();
  return { remotes, mySticker, join, tick, sendChat, sendSticker };
})();

// Roda stiker: buka/tutup + klik stiker
(() => {
  const wheel = $('wheel');
  $('wheelToggle').addEventListener('click', () => wheel.classList.toggle('open'));
  $('wheelItems').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    Net.sendSticker(+b.dataset.i); wheel.classList.remove('open');
  });
})();

/* =====================================================================
   11. GARAGE: kustomisasi mobil (warna, neon underglow, suara klakson/boost)
   ===================================================================== */
const CAR_COLORS = ['#ff0055', '#00f3ff', '#7000ff', '#00ff66'];
const NEON_COLORS = ['#ff0055', '#00f3ff', '#ffff00', 'none'];
const HORNS = ['synth', 'turbo', 'laser'];
const CUSTOM_KEY = 'custom';

// State kustomisasi: dimuat dari localStorage, otomatis disimpan setiap perubahan
const playerCustomization = (() => {
  const d = { carColor: '#00f3ff', neonColor: '#ff0055', horn: 'synth' };
  try {
    const saved = JSON.parse(store.get(CUSTOM_KEY, '{}'));
    if (CAR_COLORS.includes(saved.carColor)) d.carColor = saved.carColor;     // validasi: abaikan data rusak
    if (NEON_COLORS.includes(saved.neonColor)) d.neonColor = saved.neonColor;
    if (HORNS.includes(saved.horn)) d.horn = saved.horn;
  } catch (e) { /* JSON rusak → pakai default */ }
  return d;
})();
let garageOpen = false;
const savePlayerCustomization = () => store.set(CUSTOM_KEY, JSON.stringify(playerCustomization));

function setCarColor(color) {
  if (!CAR_COLORS.includes(color)) return;
  playerCustomization.carColor = color; savePlayerCustomization(); updateGaragePreview();
}
function setNeonColor(color) {
  if (!NEON_COLORS.includes(color)) return;
  playerCustomization.neonColor = color; savePlayerCustomization(); updateGaragePreview();
}
function setHornSound(hornType) {
  if (!HORNS.includes(hornType)) return;
  playerCustomization.horn = hornType; savePlayerCustomization(); updateGaragePreview();
}

// Perbarui pratinjau HTML (variabel CSS + tombol aktif + dropdown)
function updateGaragePreview() {
  const car = $('preview-car'), p = playerCustomization;
  car.style.setProperty('--car-color', p.carColor);
  car.style.setProperty('--neon-color', p.neonColor === 'none' ? 'transparent' : p.neonColor);
  car.classList.toggle('no-neon', p.neonColor === 'none');
  document.querySelectorAll('[data-car-color]').forEach(b => b.classList.toggle('active', b.dataset.carColor === p.carColor));
  document.querySelectorAll('[data-neon-color]').forEach(b => b.classList.toggle('active', b.dataset.neonColor === p.neonColor));
  $('horn-select').value = p.horn;
}

/* ---------- Suara (Web Audio API: Oscillator + Gain, tanpa file MP3) ---------- */
let hornNoise = null, lastBoost = 0;
function playPreviewSound(type) {
  Sound.init();                                   // membuat/melanjutkan AudioContext (butuh gestur pengguna: klik/tombol)
  const ac = Sound.getCtx(), out = Sound.getOut();   // out = master gain → ikut dibisukan oleh tombol M
  if (!ac || !out) return;
  const t0 = ac.currentTime + 0.01;
  const env = (g, t, peak, dur) => {
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  };
  const tone = (kind, f0, f1, t, dur, peak) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = kind; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, peak, dur); o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.05);
  };
  if (type === 'turbo') {                          // Turbo Blow-off: desis udara bertekanan + hentakan rendah
    if (!hornNoise || hornNoise.sampleRate !== ac.sampleRate) {
      hornNoise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = hornNoise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = ac.createBufferSource(), bp = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = hornNoise; bp.type = 'bandpass'; bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(4200, t0); bp.frequency.exponentialRampToValueAtTime(900, t0 + 0.7);
    env(g, t0, 0.55, 0.75);
    src.connect(bp); bp.connect(g); g.connect(out); src.start(t0); src.stop(t0 + 0.8);
    tone('sine', 150, 50, t0, 0.22, 0.5);
  } else if (type === 'laser') {                   // Laser Blast: sapuan nada tinggi → rendah
    tone('sawtooth', 2000, 90, t0, 0.38, 0.22);
    tone('square', 1100, 140, t0, 0.3, 0.12);
  } else {                                         // Synth Wave Beep: dua bip sintetis
    for (const dt of [0, 0.17]) { tone('sawtooth', 440, 440, t0 + dt, 0.13, 0.16); tone('square', 660, 660, t0 + dt, 0.13, 0.07); }
  }
}
function playBoostSound() {                        // suara yang sama saat Nitro mulai aktif (maks. 1x per 1,2 dtk)
  const n = performance.now(); if (n - lastBoost < 1200) return;
  lastBoost = n; playPreviewSound(playerCustomization.horn);
}

/* ---------- Render ke canvas ---------- */
const hexA = (hex, a) => 'rgba(' + parseInt(hex.slice(1, 3), 16) + ',' + parseInt(hex.slice(3, 5), 16) + ',' + parseInt(hex.slice(5, 7), 16) + ',' + a + ')';
const shadeHex = (hex, k) => 'rgb(' + [1, 3, 5].map(i => Math.round(parseInt(hex.substr(i, 2), 16) * k)).join(',') + ')';

// Titik (x, y) = tengah-bawah mobil (kontak aspal). Menggambar underglow, mengembalikan warna bodi.
function applyPlayerCustomization(ctx, x, y, width, height) {
  const c = playerCustomization;
  if (c.neonColor !== 'none') {
    ctx.save();                                                   // 1) pendar lembut di aspal
    ctx.translate(x, y); ctx.scale(1, 0.26);
    const R = width * 0.8, g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
    g.addColorStop(0, hexA(c.neonColor, 0.6)); g.addColorStop(1, hexA(c.neonColor, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fill();
    ctx.restore();
    ctx.save();                                                   // 2) garis neon dengan shadowBlur
    ctx.fillStyle = c.neonColor; ctx.shadowColor = c.neonColor;
    ctx.shadowBlur = FX.glow ? Math.max(6, width * 0.3) : 0;      // dimatikan otomatis jika FPS turun
    ctx.beginPath(); ctx.ellipse(x, y - height * 0.03, width * 0.5, Math.max(1.2, width * 0.035), 0, 0, TAU); ctx.fill();
    ctx.restore();
  }
  return { color: c.carColor, dark: shadeHex(c.carColor, 0.55) };
}

/* ---------- Buka / tutup / simpan ---------- */
function openGarage() {
  if (state !== 'menu') return;
  garageOpen = true; document.body.classList.add('in-garage');
  $('garage-screen').classList.remove('hidden');
  updateGaragePreview();
  if (document.activeElement) document.activeElement.blur();
}
function closeGarage() {
  garageOpen = false; document.body.classList.remove('in-garage');
  $('garage-screen').classList.add('hidden');
}
function saveAndStart() {                          // pilihan sudah tersimpan tiap perubahan; ini memastikan lalu mulai balapan
  savePlayerCustomization(); closeGarage(); startGame();
}

$('garageBtn').addEventListener('click', openGarage);
$('saveRaceBtn').addEventListener('click', saveAndStart);
$('garageBackBtn').addEventListener('click', returnToHome);
$('carColorBtns').addEventListener('click', e => { const b = e.target.closest('[data-car-color]'); if (b) setCarColor(b.dataset.carColor); });
$('neonColorBtns').addEventListener('click', e => { const b = e.target.closest('[data-neon-color]'); if (b) setNeonColor(b.dataset.neonColor); });
$('horn-select').addEventListener('change', e => { setHornSound(e.target.value); playPreviewSound(playerCustomization.horn); });
$('horn-test').addEventListener('click', () => playPreviewSound(playerCustomization.horn));
updateGaragePreview();

resize();
$('highScore').textContent = highScore;
$('menuBest').textContent = highScore;
populate();
requestAnimationFrame(frame);