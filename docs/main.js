// Boots the .NET game and gives it the page: drawing (gpu.js), sound, settings, keyboard and touch.
//   ?autoplay=1   let the computer play
import { createGpu } from './gpu.js';

const canvas = document.getElementById('game');
const loading = document.getElementById('loading');
const say = text => { document.getElementById('loading-text').textContent = text; loading.classList.remove('gone'); };

// ---------------------------------------------------------------- sound
const audio = (() => {
  let ctx = null;
  const tunes = new Map(), volumes = new Map();
  const raw = new Map(), buffers = new Map();
  function buffer(id) {
    if (!buffers.has(id) && raw.has(id)) {
      const { data, rate } = raw.get(id), b = ctx.createBuffer(1, data.length, rate), c = b.getChannelData(0);
      for (let i = 0; i < data.length; i++) c[i] = data[i] / 32768;
      buffers.set(id, b);
    }
    return buffers.get(id);
  }
  function start(id, volume, pitch, loop) {
    const b = buffer(id);
    if (!b) return null;
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = b; s.playbackRate.value = pitch; s.loop = loop; g.gain.value = volume;
    s.connect(g).connect(ctx.destination);
    s.start();
    return { stop: () => s.stop(), volume: v => { g.gain.value = v; } };
  }
  // The tunes going round now: which, how loud. Several at once while one gives way to the other.
  function music(id) {
    if (!ctx) return;
    const volume = volumes.get(id) ?? 0, t = tunes.get(id);
    if (volume <= 0) { t?.stop(); tunes.delete(id); }
    else if (t) t.volume(volume);
    else { const n = start(id, volume, 1, true); if (n) tunes.set(id, n); }
  }
  // A sound that is somewhere. The browser knows what a head does to it (HRTF); the distance has been worked out by the game: see Spot in View/Space.cs.
  // What the walls give back is the sound once more, through a few hundred thinning echoes: of a small room, or of a street.
  const walls = [];
  function wall(size) {
    const k = size > .5 ? 1 : 0;
    if (!walls[k]) {
      const long = k ? 1.1 : .45, first = k ? .07 : .008, n = Math.floor(ctx.sampleRate * long), b = ctx.createBuffer(2, n, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); let low = 0;
        for (let i = Math.floor(first * ctx.sampleRate); i < n; i++) { const t = i / n; low += ((Math.random() * 2 - 1) * (k && Math.random() > .25 ? 0 : 1) - low) * (.55 - .4 * t); d[i] = low * Math.pow(1 - t, k ? 3 : 2.2); }
      }
      const c = walls[k] = ctx.createConvolver(); c.buffer = b; c.connect(ctx.destination);
    }
    return walls[k];
  }
  function place(source, at, size, head) {
    const dull = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createPanner(), back = ctx.createGain();
    dull.type = 'lowpass'; dull.Q.value = .3;
    p.panningModel = head ? 'HRTF' : 'equalpower'; p.distanceModel = 'linear'; p.refDistance = 1000; p.maxDistance = 10000; p.rolloffFactor = 0;
    source.connect(dull); dull.connect(g).connect(p).connect(ctx.destination); dull.connect(back).connect(wall(size));
    const to = (param, v, now) => now ? param.value = v : param.setTargetAtTime(v, ctx.currentTime, .05);
    const move = (a, now) => {
      const [loud, side, behind, far, room] = a, z = Math.sqrt(Math.max(0, 1 - side * side)) * (behind > 0 ? 1 : -1);
      to(dull.frequency, 18000 * Math.pow(.075, Math.min(1, Math.max(0, far))) * (1 - .3 * behind), now);
      to(g.gain, loud, now); to(back.gain, room * Math.sqrt(Math.max(0, loud)) * .5, now);
      if (p.positionX) { to(p.positionX, side, now); to(p.positionY, 0, now); to(p.positionZ, z, now); } else p.setPosition(side, 0, z);
    };
    move(at, true);
    source.onended = () => { dull.disconnect(); g.disconnect(); p.disconnect(); back.disconnect(); };
    return move;
  }
  const placed = new Map();
  function begin(id, pitch, at, size, loop) {
    const b = buffer(id);
    if (!b) return null;
    const s = ctx.createBufferSource();
    s.buffer = b; s.playbackRate.value = pitch; s.loop = loop;
    const n = { move: place(s, at, size, id >= 2000), stop: () => { try { s.stop(); } catch { /* it had ended */ } } };
    s.start();
    return n;
  }
  const circling = new Map(), circles = new Map();
  function circle(id) {
    const w = circles.get(id), n = circling.get(id);
    if (!ctx || !w) return;
    if (w.at[0] <= 0) { n?.stop(); circling.delete(id); } else if (n) n.move(w.at); else { const m = begin(id, 1, w.at, w.size, true); if (m) circling.set(id, m); }
  }
  return {
    place,
    playAt(id, pitch, loud, side, behind, far, room, size) { if (ctx?.state === 'running') placed.set(id, begin(id, pitch, [loud, side, behind, far, room], size, false)); },
    move(id, ...at) { placed.get(id)?.move(at); },
    around(id, loud, side, behind, far, room, size) { circles.set(id, { at: [loud, side, behind, far, room], size }); circle(id); },
    load(id, samples, rate) { placed.get(id)?.stop(); placed.delete(id); tunes.get(id)?.stop(); tunes.delete(id); buffers.delete(id); raw.set(id, { data: new Int16Array(samples.slice().buffer), rate }); },
    play(id, volume, pitch) { if (ctx?.state === 'running') start(id, volume, pitch, false); },
    music(id, volume) { volumes.set(id, volume); music(id); },
    // Browsers only allow sound after the first tap or key.
    wake() { if (!ctx) { ctx = new AudioContext(); for (const id of volumes.keys()) music(id); for (const id of circles.keys()) circle(id); } if (ctx.state === 'suspended' && !document.hidden) ctx.resume(); },
    sleep(on) { if (ctx) on ? ctx.suspend() : ctx.resume(); },
    context: () => ctx,
  };
})();

// The recorded voices (Voices/pack/voices.bin: "VOIC", how long the list is, the list, and an .mp3 for every line). Fetched once the game has begun; most
// builds of a game that isn't finished have none.
const voices = (() => {
  let asked = false, index = null, bytes = null;
  const now = new Map();
  const hush = place => { const n = now.get(place); now.delete(place); if (n) { n.off = true; try { n.source?.stop(); } catch { /* it hadn't begun */ } } };
  return {
    index() {
      if (!asked) {
        asked = true;
        fetch('./voices.bin').then(r => r.ok ? r.arrayBuffer() : null).then(b => {
          if (!b || b.byteLength < 9 || new TextDecoder().decode(new Uint8Array(b, 0, 4)) !== 'VOIC') { index = ''; return; }
          const n = new DataView(b).getInt32(4, true);
          bytes = b.slice(8 + n);
          index = new TextDecoder().decode(new Uint8Array(b, 8, n));
        }).catch(() => { index = ''; });
      }
      return index;
    },
    speak(place, from, length, loud, side, behind, far, room, size) {
      hush(place);
      const ctx = audio.context();
      if (!bytes || ctx?.state !== 'running') return;
      const n = { off: false, source: null, at: [loud, side, behind, far, room], move: null };
      now.set(place, n);
      ctx.decodeAudioData(bytes.slice(from, from + length)).then(b => {
        if (n.off) return;
        const s = n.source = ctx.createBufferSource();
        s.buffer = b;
        n.move = audio.place(s, n.at, size, true);
        s.start();
      }).catch(() => { /* that line stays silent */ });
    },
    move(place, ...at) { const n = now.get(place); if (n) { n.at = at; n.move?.(at); } },
    hush,
  };
})();

const store = {
  get(key) { try { return localStorage.getItem('mehran.' + key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem('mehran.' + key, value); } catch { /* private browsing: play on without saving */ } },
};

// The character studio of the workshop: a script of its own, fetched when somebody opens the workshop or meets one of its people.
const studio = (() => {
  let asked = false;
  return {
    ready() { if (!asked) { asked = true; import('./studio.js').catch(() => { asked = false; }); } return !!globalThis.studio; },
    text: (door, say) => globalThis.studio[door](say),
    numbers: (door, say) => new Uint8Array(Float32Array.from(globalThis.studio[door](say)).buffer),
    cloth: say => { const c = globalThis.studio.cloth(say); return new Uint8Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer); },
  };
})();

// ---------------------------------------------------------------- the whole screen
// An iPhone gives a page in Safari no whole screen, whatever the page does; from its Home Screen it does. Everything else can be asked.
const page = (() => {
  const root = document.documentElement, ask = root.requestFullscreen ?? root.webkitRequestFullscreen;
  const full = () => !!(document.fullscreenElement ?? document.webkitFullscreenElement);
  const home = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches && !full();
  const can = !!ask && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? true);
  const enter = () => { try { return Promise.resolve(ask.call(root, { navigationUI: 'hide' })); } catch (e) { return Promise.reject(e); } };
  return {
    // 0: can't be done here, 1: it can, 2: it's so now, 3: started from the Home Screen, nothing to do.
    full: () => home() ? 3 : !can ? 0 : full() ? 2 : 1,
    turn() {
      if (full()) { (document.exitFullscreen ?? document.webkitExitFullscreen).call(document); return; }
      // Some browsers only allow it in the middle of a tap: then with the next one.
      enter().catch(() => addEventListener('pointerup', () => enter().catch(() => {}), { once: true }));
    },
    // A phone fills its screen with the first tap; whoever leaves it again is left alone.
    first() { if (can && !home() && matchMedia('(pointer: coarse)').matches) canvas.addEventListener('pointerup', () => { if (!full()) enter().catch(() => {}); }, { once: true }); },
  };
})();

// ---------------------------------------------------------------- the app first
// On Android the same game runs several times faster as an app. Whoever has chosen the browser once isn't asked again.
const choose = document.getElementById('choose');
if (choose && /Android/i.test(navigator.userAgent) && !store.get('here') && !new URLSearchParams(location.search).has('autoplay')) {
  choose.hidden = false;
  await new Promise(go => choose.querySelector('button').addEventListener('click', go, { once: true }));
  store.set('here', 'yes');
  choose.hidden = true;
}

// ---------------------------------------------------------------- start
let game;
try {
  const gpu = createGpu(canvas);
  const { dotnet } = await import('./_framework/dotnet.js');
  const { setModuleImports, getAssemblyExports, getConfig, runMain } = await dotnet
    .withModuleConfig({ onDownloadResourceProgress: (done, all) => { if (all > 0) say(`Loading ${Math.round(done / all * 100)}%`); } })
    .create();
  setModuleImports('main.js', { gpu, audio, voices, store, studio, page });
  game = (await getAssemblyExports(getConfig().mainAssemblyName)).WebClient.WebHost;
  await runMain();

  const q = new URLSearchParams(location.search), phone = matchMedia('(pointer: coarse)').matches;
  game.Start(phone, q.has('autoplay'));
  loading.classList.add('gone');
  page.first();
} catch (e) {
  console.error(e);
  say(e?.message || 'The game could not start.');
  throw e;
}

// ---------------------------------------------------------------- input
let scale = 1;
const locked = () => document.pointerLockElement === canvas;
// On foot the mouse looks around: the browser hides it and sends only its movements (pointer lock).
function hold() {
  try { canvas.requestPointerLock({ unadjustedMovement: true })?.catch?.(() => { try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* not now */ } }); }
  catch { /* this browser has no pointer lock: dragging looks around instead */ }
}
const down = new Set();
function lift(but) { for (const id of [...down]) if (id !== but) { down.delete(id); game?.Pointer(3, id, 0, 0, true); } }
function pointer(kind, e) {
  if (e.pointerType === 'mouse' && locked()) return;
  if (kind === 0) {
    audio.wake();
    if (e.pointerType === 'mouse' && e.button === 0 && game.WantsMouse()) { hold(); e.preventDefault(); }
    // The first finger of a hand: any other still down in the books was lost on its way (a swipe that left the full screen, a notification).
    if (e.isPrimary && e.pointerType !== 'mouse') lift(e.pointerId);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* gone again already */ }
  }
  if (kind === 1 && e.pointerType === 'mouse' && !(e.buttons & 1)) { game?.Hover(e.clientX * scale, e.clientY * scale); return; }
  if (e.pointerType === 'mouse' && kind === 0 && e.button !== 0) return;
  if (kind === 0) down.add(e.pointerId); else if (kind > 1) down.delete(e.pointerId);
  game.Pointer(kind, e.pointerId, e.clientX * scale, e.clientY * scale, e.pointerType === 'touch');
  e.preventDefault();
}
canvas.addEventListener('pointerdown', e => pointer(0, e));
canvas.addEventListener('pointermove', e => pointer(1, e));
canvas.addEventListener('pointerup', e => pointer(2, e));
canvas.addEventListener('pointercancel', e => pointer(3, e));
// With the browser's bars showing, a thumb pushed up is taken for scrolling the page: the browser moves its bar and takes the finger
// away from the game, and nobody walks. So it's told that every touch is the game's.
for (const kind of ['touchstart', 'touchmove', 'touchend']) canvas.addEventListener(kind, e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
for (const kind of ['gesturestart']) canvas.addEventListener(kind, e => e.preventDefault());
document.addEventListener('fullscreenchange', () => lift());
addEventListener('blur', () => lift());
document.addEventListener('visibilitychange', () => { if (document.hidden) lift(); });
let freed = -1e9;
document.addEventListener('pointerlockchange', () => {
  game?.HasMouse(locked());
  // Esc gives the mouse back; the game then opens its own pause panel. (Some browsers send the key as well: count it once.)
  if (!locked()) freed = performance.now();
  if (!locked() && game?.WantsMouse()) game.Key('Escape', true);
});
canvas.addEventListener('mousemove', e => { if (locked()) game.Look(e.movementX, e.movementY); });
canvas.addEventListener('mousedown', e => { if (locked()) game.MouseButton(e.button, true); });
addEventListener('mouseup', e => game?.MouseButton(e.button, false));
canvas.addEventListener('wheel', e => { game?.Wheel(-Math.sign(e.deltaY)); e.preventDefault(); }, { passive: false });
canvas.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || e.altKey || e.code === 'Escape' && performance.now() - freed < 300) return; audio.wake(); if (e.key.length === 1) game.Typed(e.key); else if (e.key === 'Backspace') game.Typed('\b'); if (e.repeat || game.Key(e.code, true)) e.preventDefault(); });
addEventListener('keyup', e => game.Key(e.code, false));
addEventListener('blur', () => game.ReleaseKeys());
addEventListener('pagehide', () => game.Save());
document.addEventListener('visibilitychange', () => { if (document.hidden) game.Save(); });
document.addEventListener('visibilitychange', () => audio.sleep(document.hidden));

// Keep a phone's screen on while playing.
if ('wakeLock' in navigator) {
  const hold = () => { if (!document.hidden) navigator.wakeLock.request('screen').catch(() => {}); };
  document.addEventListener('visibilitychange', hold);
  canvas.addEventListener('pointerup', hold, { once: true });
}

// ---------------------------------------------------------------- frames
const safe = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'safe' }));
// What a phone covers at the top, right, foot and left, and how round its corners are. No browser tells the last one: on a touch screen it's taken for granted.
// Of the bar at the foot of an iPhone only the lower part is really in the way.
const touchy = matchMedia('(pointer: coarse)').matches;
const kept = () => { const c = getComputedStyle(safe), n = ['Top', 'Right', 'Bottom', 'Left'].map(k => parseFloat(c['padding' + k]) || 0); return [n[0], n[1], n[2] * .6, n[3], touchy ? Math.max(...n) > 0 ? 50 : 36 : 0]; };
let clear = [0, 0, 0, 0, 0], lookAgain = 0;
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); say('The browser took the graphics away. Reload the page to go on.'); game = null; });

// Very sharp screens get fewer pixels, and slow machines fewer still, so the game stays smooth.
let wanted = false, quality = 1, slow = 0, last = performance.now();
function frame(now) {
  if (!game) return;
  const dt = (now - last) / 1000;
  last = now;
  slow = slow * .97 + (dt > 1 / 38 ? .03 : 0);
  // First the game takes a simpler look by itself; only then are there fewer pixels.
  if (slow > .6 && game.Graphics() === 0 && quality > .55) { quality *= .8; slow = 0; }
  scale = Math.min(devicePixelRatio || 1, 2) * quality;
  const w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  if (now > lookAgain) { lookAgain = now + 700; clear = kept(); }
  game.Frame(dt, w, h, clear[0] * scale, clear[1] * scale, clear[2] * scale, clear[3] * scale, clear[4] * scale);
  // The panel is open or the match is over: give the mouse back. Just started from a click: take it.
  const wants = game.WantsMouse();
  if (!wants && locked()) document.exitPointerLock();
  if (wants && !wanted && !locked() && !matchMedia('(pointer: coarse)').matches && navigator.userActivation?.isActive) hold();
  wanted = wants;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
