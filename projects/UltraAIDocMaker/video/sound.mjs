// Music and effects, all made here by calculation, without samples.
// The instruments are adapted from projects/UltraAISlide/video/sound.mjs; chords, parts and the writing are new.
import { spawnSync } from 'node:child_process';
import { burst, cuts as C, duration, keys } from './cues.mjs';

const rate = 48000, tau = 2 * Math.PI;
const hz = note => 440 * 2 ** ((note - 69) / 12);
const sine = x => Math.sin(tau * x);
const clamp = x => Math.max(0, Math.min(1, x));
// root, then four notes
const chords = [[36, 55, 60, 64, 71], [33, 55, 60, 64, 69], [41, 53, 57, 60, 67], [43, 55, 59, 62, 69]];
const ladder = [72, 74, 76, 79, 81, 84, 86, 88, 91];

function arrange() {
  const length = Math.round(rate * duration);
  const L = new Float64Array(length), R = new Float64Array(length);
  let seed = 0x51f3;
  const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const noise = () => rand() * 2 - 1;
  function play(at, len, level, pan, sample, attack = .002, release = .014) {
    const first = Math.round(at * rate), last = Math.min(length, first + Math.round(len * rate));
    const a = Math.sqrt(1 - pan) * level, b = Math.sqrt(1 + pan) * level;
    for (let i = Math.max(first, 0); i < last; i++) {
      const t = (i - first) / rate, y = sample(t) * clamp(t / attack) * clamp((len - t) / release);
      L[i] += a * y; R[i] += b * y;
    }
  }
  const bell = (at, note, level, pan, len = .5) => play(at, len, level, pan, t => {
    const p = t * hz(note);
    return (sine(p + .11 * Math.exp(-22 * t) * sine(2.01 * p)) + .17 * sine(2.004 * p) * Math.exp(-14 * t)) * Math.exp(-4 * t / len);
  }, .003, .06);
  const pad = (at, notes, len, level) => notes.forEach((n, i) => play(at + .012 * i, len, level, [.44, -.42, .15, -.15][i],
    t => (sine(t * hz(n)) + .48 * sine(t * hz(n) * 1.003) + .2 * sine(2 * t * hz(n)) * Math.exp(-4 * t)) * Math.exp(-1.5 * t / len), .04, len * .3));
  const bass = (at, note, len, level) => play(at, len, level, 0, t => Math.tanh(1.4 * (sine(t * hz(note)) + .28 * sine(2 * hz(note) * t))) * Math.exp(-1.2 * t / len), .012, .06);
  const kick = (at, level) => play(at, .34, level, 0, t => Math.exp(-13.6 * t) * sine(51 * t + 2.9 * (1 - Math.exp(-43 * t))), .001);
  const clap = (at, level) => { let low = 0; play(at, .15, level, .07, t => { low += .3 * (noise() - low); return low * Math.exp(-28 * t) + .4 * sine(196 * t) * Math.exp(-41 * t); }, .0007); };
  const tick = (at, level, pan, len = .055) => { let old = 0; play(at, len, level, pan, t => { const x = noise(), y = x - old; old = x; return y * Math.exp(-5.2 * t / len); }, .0004); };
  const wash = (at, len, level, pan, peak = .5) => { let dark = 0, light = 0; play(at, len, level, pan, t => {
    const u = t / len, x = noise(); dark += .06 * (x - dark); light += (.09 + .3 * u) * (x - light);
    return (light - dark) * Math.sin(Math.PI * u ** (Math.log(.5) / Math.log(peak))) ** 2; }); };
  const thud = (at, level = .3) => { play(at, .5, level, 0, s => sine(47 * s + 2.5 * (1 - Math.exp(-34 * s))) * Math.exp(-8.5 * s)); wash(at - .03, .17, .2, 0); };
  const pop = (at, pan) => play(at, .18, .15, pan, s => sine(760 * s - 11 * (1 - Math.exp(-38 * s))) * Math.exp(-23 * s));

  const quiet = t => (t >= C.done && t < C.burst - .1);
  for (let bar = 0; bar * 2 < C.end; bar++) {
    const at = bar * 2, [root, ...notes] = chords[Math.floor(bar) % 4];
    const strong = (at >= 4 && at < 12) || (at >= 14 && at < 22);
    pad(at, notes, 2.2, at < 4 ? .045 : .06);
    if (at >= 4) for (const [d, n, len] of [[0, root, .5], [.75, root, .2], [1, root + 12, .2], [1.5, root + 7, .35]]) if (!quiet(at + d)) bass(at + d, n, len, .26);
    for (let i = 0; i < 8; i++) {
      const t = at + i * .25;
      if (t >= C.end - .25 || quiet(t)) continue;
      if (t >= 4 && i % 2 === 0) { if (strong || i % 4 === 0) kick(t, strong ? .4 : .32); if (i % 4 === 2) clap(t, .2); }
      if (t >= 3) tick(t + .125, strong ? .06 : .04, i % 2 ? .3 : -.3);
      if (i % 3 !== 1) bell(t, notes[(i * 3 + bar) % 4] + 12, strong ? .06 : .085, (i % 5) * .15 - .3, .4);
    }
  }

  // keys of the request, then the writing: many small strokes that climb with the page
  keys.forEach((t, i) => { play(t, .07, .1, i % 2 ? .25 : -.2, s => (sine(s * (900 + i % 4 * 70)) + .5 * noise()) * Math.exp(-88 * s), .0006); tick(t + .015, .05, .1, .03); });
  const write = (from, to, dense, level) => {
    for (let t = from; t < to; t += (.6 + .8 * rand()) / dense) {
      const u = (t - from) / (to - from), pan = rand() * 1.4 - .7;
      tick(t, level * (.6 + rand() * .6), pan, .03);
      if (rand() < .34) bell(t, ladder[Math.min(8, Math.floor(u * 6 + rand() * 3))], level * .5, pan, .22);
    }
  };
  write(C.pour, C.done - .5, 30, .075);
  burst.forEach(b => write(b.at, b.at + b.len, 14, .05));
  wash(C.pour - .2, C.done - C.pour, .11, -.2, .8); wash(C.burst, C.wall - C.burst, .1, .2, .75);
  wash(C.table - .1, 1.2, .12, .3);

  for (const t of [C.enter]) { pop(t, 0); thud(t, .18); }
  for (const t of [C.page, C.burst, C.style, C.checks, C.blank, C.files, C.names, C.end]) wash(t - .2, .5, .2, .1, .5);
  for (const t of [C.done, C.wall, C.style, C.end]) thud(t);
  thud(C.files + .65, .34);
  [67, 72, 76, 79, 84].forEach((n, i) => bell(C.done + i * .07, n, .14, i * .2 - .4, 1.5));
  [0, .22].forEach(d => wash(C.strike + d, .32, .26, d ? .4 : -.4, .3));
  [72, 76, 79].forEach((n, i) => bell(C.plain + i * .06, n, .13, i * .3 - .3, 1));
  [C.check1, C.check2, C.check3].forEach((t, i) => { pop(t, i * .3 - .3); bell(t + .06, 76 + i * 3, .11, 0, .6); });
  [C.blank1, C.blank2, C.blank3].forEach((t, i) => { thud(t, .16); pop(t, i * .3 - .3); });
  [C.split, C.split + .14].forEach((t, i) => pop(t, i ? .4 : -.4));
  [C.name1, C.name2, C.name3].forEach((t, i) => bell(t, 72 + i * 4, .13, i * .3 - .3, .8));
  pad(C.end, [55, 60, 64, 72], 3.9, .08); bass(C.end, 36, 1.6, .24);
  [72, 76, 79, 84, 88].forEach((n, i) => bell(C.end + .5 + i * .1, n, .12, i * .2 - .4, 2.4));

  const d1 = Math.round(.171 * rate), d2 = Math.round(.248 * rate);
  for (let i = 0; i < length; i++) {
    if (i >= d2) { L[i] += .1 * R[i - d1]; R[i] += .11 * L[i - d2]; }
    const fade = clamp(i / (rate * .004)) * clamp((length - 1 - i) / (rate * .7));
    L[i] = Math.tanh(1.6 * L[i]) * fade; R[i] = Math.tanh(1.6 * R[i]) * fade;
  }
  return [L, R];
}

function wav([L, R], gain) {
  const b = Buffer.alloc(44 + L.length * 4);
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(b.length - 44, 40);
  for (let i = 0; i < L.length; i++) { b.writeInt16LE(Math.round(L[i] * gain * 32767), 44 + i * 4); b.writeInt16LE(Math.round(R[i] * gain * 32767), 46 + i * 4); }
  return b;
}

/** WAV file at -14 LUFS, peak at most -1.8 dBTP. */
export function synthesize() {
  const mix = arrange();
  const run = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-i', 'pipe:0', '-af', 'loudnorm=I=-14:TP=-1.8:print_format=json', '-f', 'null', '-'], { input: wav(mix, 1), encoding: 'utf8' });
  const info = JSON.parse(/\{\s*"input_i"[^}]*\}/.exec(run.stderr)[0]);
  return wav(mix, 10 ** (Math.min(-14 - info.input_i, -1.8 - info.input_tp) / 20));
}
