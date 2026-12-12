'use strict';
/* =========================================================
 * 伴奏アプリ — コード進行から伴奏を生成して Web Audio で再生
 * ========================================================= */

// ---------- コード解析 ----------
const NOTE_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const PC_NAME = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// 長い表記から順に照合する
const QUALITIES = [
  ['m7b5', [0, 3, 6, 10]], ['ø', [0, 3, 6, 10]],
  ['dim7', [0, 3, 6, 9]], ['maj7', [0, 4, 7, 11]], ['M7', [0, 4, 7, 11]], ['△7', [0, 4, 7, 11]],
  ['mM7', [0, 3, 7, 11]], ['add9', [0, 4, 7, 14]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]],
  ['7sus4', [0, 5, 7, 10]], ['aug', [0, 4, 8]], ['dim', [0, 3, 6]], ['m9', [0, 3, 7, 10, 14]],
  ['m7', [0, 3, 7, 10]], ['m6', [0, 3, 7, 9]], ['M9', [0, 4, 7, 11, 14]],
  ['9', [0, 4, 7, 10, 14]], ['7', [0, 4, 7, 10]], ['6', [0, 4, 7, 9]],
  ['+', [0, 4, 8]], ['m', [0, 3, 7]], ['', [0, 4, 7]],
].sort((a, b) => b[0].length - a[0].length);

function parsePitch(s) {
  const m = /^([A-G])([#b♯♭]?)/.exec(s);
  if (!m) return null;
  let pc = NOTE_PC[m[1]];
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  return { pc: (pc + 12) % 12, len: m[0].length };
}

function parseChord(token) {
  if (/^(N\.?C\.?|-|rest)$/i.test(token)) return { rest: true, name: 'N.C.' };
  const [main, slash] = token.split('/');
  const root = parsePitch(main);
  if (!root) throw new Error(`コードを読めません: "${token}"`);
  const suffix = main.slice(root.len);
  const q = QUALITIES.find(([k]) => k === suffix);
  if (!q) throw new Error(`未対応のコード種類: "${token}"`);
  let bass = null;
  if (slash) {
    const b = parsePitch(slash);
    if (!b) throw new Error(`オンコードのベース音を読めません: "${token}"`);
    bass = b.pc;
  }
  return { rest: false, root: root.pc, suffix, intervals: q[1], bass };
}

function parseProgression(text) {
  const bars = [];
  const rawBars = text.split(/[|\n]/).map(s => s.trim()).filter(Boolean);
  for (const raw of rawBars) {
    if (raw === '%') {
      if (!bars.length) throw new Error('% の前に小節がありません');
      bars.push(bars[bars.length - 1]);
      continue;
    }
    bars.push(raw.split(/\s+/).map(parseChord));
  }
  if (!bars.length) throw new Error('コード進行を入力してください');
  return bars;
}

function transposeChord(c, n) {
  if (c.rest) return c;
  return { ...c, root: (c.root + n + 120) % 12, bass: c.bass == null ? null : (c.bass + n + 120) % 12 };
}
function chordName(c) {
  if (c.rest) return 'N.C.';
  return PC_NAME[c.root] + c.suffix + (c.bass != null ? '/' + PC_NAME[c.bass] : '');
}

// ---------- ボイシング ----------
function placeNear(pc, lo) { // lo 以上で最初に現れる pc の MIDI 番号
  return lo + ((pc - lo) % 12 + 12) % 12;
}
function voice(c) {
  if (c.rest) return null;
  const bassPc = c.bass != null ? c.bass : c.root;
  const bass = placeNear(bassPc, 36);           // C2〜B2
  const left = placeNear(c.root, 48);            // C3〜B3
  // 上声部: ルート以外の構成音 + ルートを G3〜F#4 付近にまとめる
  const pcs = [...new Set(c.intervals.map(i => (c.root + i) % 12))];
  const upper = pcs.map(pc => placeNear(pc, 55)).sort((a, b) => a - b);
  const fifth = placeNear((c.root + 7) % 12, 36) < bass ? placeNear((c.root + 7) % 12, 36) + 12 : placeNear((c.root + 7) % 12, 36);
  const third = c.intervals.includes(3) ? 3 : c.intervals.includes(4) ? 4 : c.intervals[1];
  return { bass, left, upper, fifth, third: bass + third, root: placeNear(c.root, 36) };
}

// ---------- スタイル ----------
// ctx: { step, spb, local, len, v (voicing), next (次のボイシング) }
// 1ステップ = 8分音符
const STYLES = {
  simple: {
    name: 'シンプル（全音符）',
    piano: x => x.local === 0 ? [{ notes: [x.v.left, ...x.v.upper], dur: x.len, vel: .7 }] : [],
    bass: x => x.local === 0 ? [{ notes: [x.v.bass], dur: x.len, vel: .8 }] : [],
    drums: () => [],
  },
  ballad: {
    name: 'バラード（アルペジオ）',
    piano: x => {
      const tones = [x.v.left, x.v.left + 7, ...x.v.upper, x.v.upper[0] + 12];
      const pat = [0, 1, 2, 3, 4, 3, 2, 1];
      const idx = Math.min(pat[x.local % pat.length], tones.length - 1);
      return [{ notes: [tones[idx]], dur: 3, vel: x.local % 2 ? .45 : .6 }];
    },
    bass: x => x.local === 0 ? [{ notes: [x.v.bass], dur: x.len, vel: .6 }] : [],
    drums: x => {
      const d = [];
      if (x.step === 0) d.push(['kick', .5]);
      if (x.step % 2 === 0) d.push(['hat', .25]);
      if (x.step === 2 || x.step === 6) d.push(['rim', .4]);
      return d;
    },
  },
  pop: {
    name: 'ポップ（8ビート）',
    piano: x => x.step % 2 === 0 ? [{ notes: x.v.upper, dur: 2, vel: x.step === 0 ? .7 : .5 }] : [],
    bass: x => {
      if (x.step % 2 === 0) return [{ notes: [x.v.bass], dur: 2, vel: .8 }];
      if (x.step === x.spb - 1) return [{ notes: [x.v.bass + 12], dur: 1, vel: .6 }];
      return [];
    },
    drums: x => {
      const d = [['hat', x.step % 2 ? .25 : .4]];
      if (x.step === 0 || x.step === 4 || x.step === 5) d.push(['kick', .9]);
      if (x.step === 2 || x.step === 6) d.push(['snare', .8]);
      return d;
    },
  },
  rock: {
    name: 'ロック（8分刻み）',
    piano: x => [{ notes: [x.v.left, x.v.left + 7, x.v.left + 12], dur: 1, vel: x.step % 2 ? .5 : .65 }],
    bass: x => [{ notes: [x.v.bass], dur: 1, vel: .85 }],
    drums: x => {
      const d = [['hat', x.step % 2 ? .3 : .45]];
      if (x.step === 0 || x.step === 3 || x.step === 4) d.push(['kick', 1]);
      if (x.step === 2 || x.step === 6) d.push(['snare', 1]);
      if (x.step === 0 && x.local === 0) d.push(['crash', .4]);
      return d;
    },
  },
  waltz: {
    name: 'ワルツ（ズンチャッチャ）',
    piano: x => (x.step % 2 === 0 && x.step !== 0) ? [{ notes: x.v.upper, dur: 1, vel: .5 }] : [],
    bass: x => {
      if (x.step === 0) return [{ notes: [x.v.bass], dur: 2, vel: .8 }];
      return [];
    },
    drums: x => {
      if (x.step === 0) return [['kick', .6]];
      if (x.step % 2 === 0) return [['hat', .3]];
      return [];
    },
  },
  bossa: {
    name: 'ボサノバ',
    piano: x => [0, 3, 5].includes(x.step) ? [{ notes: x.v.upper, dur: 1, vel: .5 }] : [],
    bass: x => {
      if (x.step === 0 || x.local === 0) return [{ notes: [x.v.root], dur: 3, vel: .8 }];
      if (x.step === 3) return [{ notes: [x.v.fifth], dur: 1, vel: .6 }];
      if (x.step === 4) return [{ notes: [x.v.fifth], dur: 3, vel: .75 }];
      if (x.step === 7) return [{ notes: [x.v.root], dur: 1, vel: .6 }];
      return [];
    },
    drums: x => {
      const d = [['hat', .2]];
      if ([0, 3, 6].includes(x.step) || (x.step === 2 && x.bar % 2)) d.push(['rim', .45]);
      if ([0, 3, 4, 7].includes(x.step)) d.push(['kick', .45]);
      return d;
    },
  },
  swing: {
    name: 'ジャズ（スウィング）',
    swing: true,
    piano: x => (x.step === 0 || x.step === 3) ? [{ notes: x.v.upper, dur: 1, vel: .5 }] : [],
    bass: x => { // ウォーキングベース
      if (x.step % 2) return [];
      const beat = x.local / 2, beats = x.len / 2;
      let n;
      if (beat === 0) n = x.v.root;
      else if (beat === beats - 1 && x.next) n = placeNear((x.next.root + 1) % 12, 36); // 半音上からアプローチ
      else n = [x.v.root, x.v.third, x.v.fifth, x.v.root + 12][beat % 4];
      return [{ notes: [n], dur: 2, vel: .75 }];
    },
    drums: x => {
      const d = [];
      if (x.step % 2 === 0 || x.step % 4 === 3) d.push(['ride', x.step % 4 === 2 ? .45 : .3]);
      if (x.step === 2 || x.step === 6) d.push(['hat', .3]);
      return d;
    },
  },
};

const PRESETS = [
  ['カノン進行', 'C | G/B | Am | Em/G | F | C/E | Dm7 G7 | C'],
  ['王道進行 (J-POP)', 'FM7 | G7 | Em7 | Am | FM7 | G7 | Am | %'],
  ['小室進行', 'Am | F | G | C'],
  ['丸サ進行', 'FM7 | E7 | Am7 | Gm7 C7'],
  ['ブルース (12小節)', 'C7 | F7 | C7 | % | F7 | % | C7 | % | G7 | F7 | C7 | G7'],
  ['ツーファイブ (ジャズ)', 'Dm7 | G7 | CM7 | % | Em7b5 | A7 | Dm7 | G7'],
  ['ワルツ', 'C | % | G7 | % | G7 | % | C | %'],
  ['ボサノバ風', 'CM7 | % | D7 | % | Dm7 | G7 | Em7 A7 | Dm7 G7'],
];

// ---------- オーディオエンジン ----------
let ac = null, master = null, noiseBuf = null;
function initAudio() {
  if (ac) return;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 4;
  master = ac.createGain();
  master.gain.value = $('volume').value / 100;
  master.connect(comp).connect(ac.destination);
  noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

function env(g, t, peak, decayTo, decayTc, end, rel) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.006);
  g.gain.setTargetAtTime(decayTo, t + 0.01, decayTc);
  g.gain.setTargetAtTime(0.0001, end, rel);
}

function playPiano(midi, t, dur, vel) {
  const g = ac.createGain();
  const f = ac.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(1200 + vel * 3000, t);
  f.frequency.setTargetAtTime(900, t, 0.5);
  const o1 = ac.createOscillator(); o1.type = 'triangle'; o1.frequency.value = mtof(midi);
  const o2 = ac.createOscillator(); o2.type = 'sine'; o2.frequency.value = mtof(midi) * 2;
  const g2 = ac.createGain(); g2.gain.value = 0.25;
  o1.connect(f); o2.connect(g2).connect(f); f.connect(g).connect(master);
  const peak = 0.16 * vel;
  env(g, t, peak, peak * 0.25, 0.6, t + dur, 0.08);
  const stop = t + dur + 0.6;
  o1.start(t); o2.start(t); o1.stop(stop); o2.stop(stop);
}

function playBass(midi, t, dur, vel) {
  const g = ac.createGain();
  const f = ac.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = 500; f.Q.value = 2;
  const o1 = ac.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = mtof(midi);
  const o2 = ac.createOscillator(); o2.type = 'sine'; o2.frequency.value = mtof(midi);
  o1.connect(f); o2.connect(f); f.connect(g).connect(master);
  const peak = 0.35 * vel;
  env(g, t, peak, peak * 0.5, 0.4, t + dur * 0.95, 0.04);
  const stop = t + dur + 0.4;
  o1.start(t); o2.start(t); o1.stop(stop); o2.stop(stop);
}

function noise(t, len, type, freq, q, gain) {
  const s = ac.createBufferSource(); s.buffer = noiseBuf;
  const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  s.connect(f).connect(g).connect(master);
  s.start(t, Math.random() * 0.5); s.stop(t + len + 0.05);
}
function tone(t, len, type, f0, f1, gain) {
  const o = ac.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + len);
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + len + 0.05);
}
const DRUMS = {
  kick: (t, v) => tone(t, 0.35, 'sine', 140, 40, 0.9 * v),
  snare: (t, v) => { noise(t, 0.18, 'bandpass', 1800, 0.7, 0.5 * v); tone(t, 0.1, 'triangle', 220, 150, 0.3 * v); },
  hat: (t, v) => noise(t, 0.05, 'highpass', 7000, 1, 0.3 * v),
  ride: (t, v) => noise(t, 0.35, 'bandpass', 6000, 2, 0.25 * v),
  crash: (t, v) => noise(t, 1.2, 'highpass', 5000, 0.5, 0.35 * v),
  rim: (t, v) => { tone(t, 0.03, 'square', 1700, 1200, 0.15 * v); noise(t, 0.03, 'bandpass', 3000, 4, 0.3 * v); },
  click: (t, v) => tone(t, 0.04, 'sine', v > .8 ? 1600 : 1100, v > .8 ? 1600 : 1100, 0.4),
};

// ---------- シーケンサ ----------
const $ = id => document.getElementById(id);
const LOOKAHEAD = 0.12;
let timer = null, song = null, pos = null, nextTime = 0, uiQueue = [];
let curBpm = 100;

function buildSong() {
  const bars = parseProgression($('progression').value);
  const n = +$('transpose').value;
  return bars.map(bar => bar.map(c => transposeChord(c, n)));
}

function chordAt(barIdx, step, spb) { // そのステップで鳴っているコードと区間情報
  const bar = song[barIdx];
  const segLen = Math.floor(spb / bar.length);
  const i = Math.min(Math.floor(step / segLen), bar.length - 1);
  const start = i * segLen;
  const len = i === bar.length - 1 ? spb - start : segLen;
  return { chord: bar[i], idx: i, local: step - start, len };
}
function nextChord(barIdx, idx) {
  const bar = song[barIdx];
  if (idx + 1 < bar.length) return bar[idx + 1];
  const nb = barIdx + 1 < song.length ? song[barIdx + 1] : song[0];
  return nb[0];
}

function scheduleStep(t) {
  const meter = +$('meter').value, spb = meter * 2;
  const style = STYLES[$('style').value];
  const stepDur = 60 / curBpm / 2;
  let tt = t;
  if (style.swing && pos.step % 2) tt += stepDur / 3;

  if (pos.countIn) {
    if (pos.step % 2 === 0) DRUMS.click(tt, pos.step === 0 ? 1 : .5);
    uiQueue.push({ time: tt, count: meter - Math.floor(pos.step / 2) });
  } else {
    const seg = chordAt(pos.bar, pos.step, spb);
    if (seg.local === 0) uiQueue.push({ time: tt, bar: pos.bar, idx: seg.idx });
    if ($('useClick').checked && pos.step % 2 === 0) DRUMS.click(tt, pos.step === 0 ? 1 : .5);
    if (!seg.chord.rest) {
      const nc = nextChord(pos.bar, seg.idx);
      const x = { step: pos.step, spb, bar: pos.bar, local: seg.local, len: seg.len,
        v: voice(seg.chord), next: nc.rest ? null : nc };
      if ($('usePiano').checked)
        for (const e of style.piano(x)) for (const m of e.notes) playPiano(m, tt, e.dur * stepDur, e.vel);
      if ($('useBass').checked)
        for (const e of style.bass(x)) for (const m of e.notes) playBass(m, tt, e.dur * stepDur, e.vel);
    }
    if ($('useDrums').checked)
      for (const [k, v] of style.drums({ step: pos.step, spb, bar: pos.bar, local: seg.local })) DRUMS[k](tt, v);
  }
  nextTime += stepDur;
  advance(spb);
}

function advance(spb) {
  pos.step++;
  if (pos.step < spb) return;
  pos.step = 0;
  if (pos.countIn) { pos.countIn = false; pos.bar = 0; return; }
  pos.bar++;
  if (pos.bar >= song.length) {
    if (!$('loop').checked) { pos.done = true; return; }
    pos.bar = 0; pos.loops++;
    const acc = +$('accel').value;
    if (acc) { curBpm = Math.min(240, curBpm + acc); $('bpm').value = Math.min(220, curBpm); $('bpmOut').textContent = curBpm; }
  }
}

function tick() {
  while (!pos.done && nextTime < ac.currentTime + LOOKAHEAD) scheduleStep(nextTime);
  if (pos.done && ac.currentTime > nextTime + 1) stop();
}

function play() {
  try {
    song = buildSong();
  } catch (e) { $('error').textContent = e.message; return; }
  $('error').textContent = '';
  initAudio();
  ac.resume();
  const was = stop(true);
  renderSheet();
  curBpm = +$('bpm').value;
  pos = { bar: 0, step: 0, loops: 0, countIn: $('countIn').checked, done: false };
  nextTime = ac.currentTime + (was ? 0.2 : 0.08);
  timer = setInterval(tick, 25);
  tick();
  $('playBtn').textContent = '⟳ 最初から';
  $('playBtn').classList.add('playing');
  requestAnimationFrame(draw);
}

function stop(keepUi) {
  const was = !!timer;
  if (timer) clearInterval(timer);
  timer = null;
  uiQueue = [];
  if (was && master && ac) { // 鳴っている音をすばやく消す
    const v = $('volume').value / 100;
    master.gain.cancelScheduledValues(ac.currentTime);
    master.gain.setTargetAtTime(0, ac.currentTime, 0.02);
    master.gain.setTargetAtTime(v, ac.currentTime + 0.12, 0.01);
  }
  if (keepUi === true) return was;
  $('playBtn').textContent = '▶ 再生';
  $('playBtn').classList.remove('playing');
  $('status').textContent = '';
  document.querySelectorAll('.current,.active').forEach(el => el.classList.remove('current', 'active'));
}

// ---------- 表示 ----------
function renderSheet() {
  let bars;
  try { bars = buildSong(); $('error').textContent = ''; }
  catch (e) { $('error').textContent = e.message; return; }
  if (!timer) song = bars;
  const sheet = $('sheet');
  sheet.innerHTML = '';
  bars.forEach((bar, bi) => {
    const div = document.createElement('div');
    div.className = 'bar'; div.dataset.bar = bi;
    bar.forEach((c, ci) => {
      const s = document.createElement('span');
      s.className = 'chord' + (c.rest ? ' rest' : '');
      s.dataset.idx = ci;
      s.textContent = chordName(c);
      div.appendChild(s);
    });
    sheet.appendChild(div);
  });
}

function draw() {
  if (!timer) return;
  const now = ac.currentTime;
  while (uiQueue.length && uiQueue[0].time <= now) {
    const ev = uiQueue.shift();
    if (ev.count != null) { $('status').textContent = `カウント… ${ev.count}`; continue; }
    document.querySelectorAll('.current,.active').forEach(el => el.classList.remove('current', 'active'));
    const bar = document.querySelector(`.bar[data-bar="${ev.bar}"]`);
    if (bar) {
      bar.classList.add('current');
      bar.querySelector(`.chord[data-idx="${ev.idx}"]`)?.classList.add('active');
    }
    $('status').textContent = `小節 ${ev.bar + 1} / ${song.length}　${curBpm} BPM` + (pos.loops ? `　ループ ${pos.loops + 1} 回目` : '');
  }
  requestAnimationFrame(draw);
}

// ---------- 保存 ----------
const STORE_KEY = 'banso.songs';
const loadSaved = () => JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
function refreshSaved() {
  const s = loadSaved();
  $('saved').innerHTML = '<option value="">保存した曲…</option>' +
    Object.keys(s).map(k => `<option>${k.replace(/[<&>"]/g, c => `&#${c.charCodeAt(0)};`)}</option>`).join('');
}
function currentSettings() {
  return { progression: $('progression').value, style: $('style').value, meter: $('meter').value,
    bpm: $('bpm').value, transpose: $('transpose').value };
}
function applySettings(s) {
  for (const k of Object.keys(s)) if ($(k)) $(k).value = s[k];
  syncOutputs(); renderSheet();
}

// ---------- 初期化 ----------
function syncOutputs() {
  $('bpmOut').textContent = $('bpm').value;
  const t = +$('transpose').value;
  $('transOut').textContent = t > 0 ? '+' + t : t;
  $('accelOut').textContent = $('accel').value;
}

function init() {
  $('style').innerHTML = Object.entries(STYLES).map(([k, s]) => `<option value="${k}">${s.name}</option>`).join('');
  $('style').value = 'ballad';
  $('preset').innerHTML = '<option value="">選択…</option>' + PRESETS.map((p, i) => `<option value="${i}">${p[0]}</option>`).join('');

  $('preset').onchange = e => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    $('progression').value = p[1];
    if (p[0] === 'ワルツ') { $('meter').value = '3'; $('style').value = 'waltz'; }
    else if (p[0].includes('ジャズ') || p[0].includes('ブルース')) { $('meter').value = '4'; $('style').value = 'swing'; }
    else if (p[0].includes('ボサノバ')) { $('meter').value = '4'; $('style').value = 'bossa'; }
    else $('meter').value = '4';
    renderSheet();
  };
  $('progression').oninput = renderSheet;
  $('transpose').oninput = () => { syncOutputs(); renderSheet(); };
  $('bpm').oninput = () => { syncOutputs(); curBpm = +$('bpm').value; };
  $('accel').oninput = syncOutputs;
  $('volume').oninput = () => { if (master) master.gain.setTargetAtTime($('volume').value / 100, ac.currentTime, 0.02); };
  $('playBtn').onclick = play;
  $('stopBtn').onclick = () => stop();

  $('saveBtn').onclick = () => {
    const name = prompt('曲名を入力してください');
    if (!name) return;
    const s = loadSaved(); s[name] = currentSettings();
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
    refreshSaved(); $('saved').value = name;
  };
  $('saved').onchange = e => { const s = loadSaved()[e.target.value]; if (s) applySettings(s); };
  $('deleteBtn').onclick = () => {
    const name = $('saved').value;
    if (!name || !confirm(`「${name}」を削除しますか？`)) return;
    const s = loadSaved(); delete s[name];
    localStorage.setItem(STORE_KEY, JSON.stringify(s)); refreshSaved();
  };

  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'INPUT') {
      e.preventDefault(); timer ? stop() : play();
    }
  });

  refreshSaved(); syncOutputs(); renderSheet();
}
init();
