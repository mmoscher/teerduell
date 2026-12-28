/** All sound is synthesised at runtime with WebAudio. */
import type { CarState, ItemKind } from '../shared/types';
import { clamp, engineState, rng } from './logic';
import { settings } from './store';

type Mood = 'menu' | 'race';
interface Song { bpm: number; root: number; scale: number[]; chords: number[]; lead: (number | null)[][]; bass: number[]; arp: number[] }

/** Composes a short original tune (8 bars) from a seed. */
export function composeSong(seed: number, mood: Mood): Song {
  const r = rng(seed * 7919 + (mood === 'race' ? 13 : 5));
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const scale = pick([[0, 2, 3, 5, 7, 8, 10], [0, 2, 3, 5, 7, 9, 10]]);
  const turns = [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6], [0, 2, 3, 6]];
  const chords = [...pick(turns), ...pick(turns)];
  const motif: (number | null)[] = [];
  let note = pick([0, 2, 4]);
  for (let i = 0; i < 16; i++) {
    const chance = i % 4 === 0 ? 0.85 : i % 2 === 0 ? 0.55 : 0.22;
    if (r() < chance) { note = clamp(note + pick([-2, -1, -1, 1, 1, 2, 3]), -2, 8); motif.push(note); } else motif.push(null);
  }
  const lead = chords.map((_, bar) => bar === 3 || bar === 7
    ? motif.map((n, i) => (i < 8 ? n : i === 8 ? 4 : null))
    : bar % 2 ? motif.map((n, i) => (n == null ? null : i > 9 ? n - 1 : n)) : motif);
  return {
    bpm: mood === 'race' ? 138 + Math.floor(r() * 5) * 4 : 104 + Math.floor(r() * 4) * 3,
    root: 40 + Math.floor(r() * 6), scale, chords, lead,
    bass: pick([[0, 3, 6, 8, 11, 14], [0, 2, 4, 6, 8, 10, 12, 14], [0, 3, 4, 7, 8, 11, 12, 14]]),
    arp: pick([[0, 2, 4, 7], [0, 4, 2, 4], [7, 4, 2, 0]]),
  };
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode; private musicBus!: GainNode; private sfxBus!: GainNode; private echo!: DelayNode;
  private noise!: AudioBuffer;
  private engine: { a: OscillatorNode; b: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private skid: { gain: GainNode; filter: BiquadFilterNode; src: AudioBufferSourceNode } | null = null;
  private wind: { gain: GainNode; filter: BiquadFilterNode; src: AudioBufferSourceNode } | null = null;
  private rivals: { osc: OscillatorNode; gain: GainNode; pan: StereoPannerNode }[] = [];
  private song: Song | null = null; private songKey = ''; private step = 0; private nextAt = 0;
  private revs = 0;
  private raceOn = false;

  /** Browsers allow audio only after a user gesture; safe to call repeatedly. */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx;
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 5;
    this.master.connect(comp).connect(c.destination);
    this.musicBus = c.createGain(); this.sfxBus = c.createGain();
    this.musicBus.connect(this.master); this.sfxBus.connect(this.master);
    this.echo = c.createDelay(1); this.echo.delayTime.value = 0.3;
    const fb = c.createGain(); fb.gain.value = 0.32;
    const wet = c.createGain(); wet.gain.value = 0.35;
    this.echo.connect(fb).connect(this.echo); this.echo.connect(wet).connect(this.musicBus);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes();
    window.setInterval(() => this.schedule(), 40);
    if (this.raceOn) { this.raceOn = false; this.startRace(); }
  }
  /** Silences everything while the page is in the background. */
  setSuspended(on: boolean): void {
    if (!this.ctx) return;
    if (on) void this.ctx.suspend(); else void this.ctx.resume();
  }

  applyVolumes(): void {
    if (!this.ctx) return;
    this.musicBus.gain.value = settings.music ** 1.5 * 0.55;
    this.sfxBus.gain.value = settings.sfx ** 1.5;
  }

  // ---- one-shot effects ----
  private tone(freq: number, dur: number, o: { type?: OscillatorType; gain?: number; to?: number; at?: number; bus?: AudioNode } = {}): void {
    const c = this.ctx; if (!c) return;
    const t = o.at ?? c.currentTime;
    const osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type ?? 'square';
    osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain ?? 0.15, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(o.bus ?? this.sfxBus);
    osc.start(t); osc.stop(t + dur + 0.02);
  }
  private burst(dur: number, freq: number, gain: number, type: BiquadFilterType = 'lowpass', at?: number, bus?: AudioNode): void {
    const c = this.ctx; if (!c) return;
    const t = at ?? c.currentTime;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(bus ?? this.sfxBus);
    s.start(t, Math.random()); s.stop(t + dur);
  }
  private run(freqs: number[], gap: number, dur: number, gain: number, sub = false): void {
    const t = this.ctx?.currentTime ?? 0;
    freqs.forEach((f, i) => {
      this.tone(f, dur, { gain, at: t + i * gap });
      if (sub) this.tone(f / 2, dur, { type: 'triangle', gain, at: t + i * gap });
    });
  }
  uiMove(): void { this.tone(620, 0.05, { gain: 0.05 }); }
  uiOk(): void { this.run([520, 1040], 0.06, 0.1, 0.08); }
  uiBack(): void { this.tone(480, 0.12, { gain: 0.07, to: 240 }); }
  uiError(): void { this.tone(170, 0.25, { type: 'sawtooth', gain: 0.1 }); }
  countdown(go: boolean): void {
    this.tone(go ? 988 : 494, go ? 0.7 : 0.22, { gain: 0.18 });
    this.tone(go ? 1482 : 741, go ? 0.7 : 0.22, { type: 'triangle', gain: 0.12 });
  }
  collision(strength: number, volume = 1): void {
    const s = clamp(strength, 0.1, 1) * volume;
    this.burst(0.12 + s * 0.2, 900 + s * 2200, 0.55 * s);
    this.tone(130, 0.2, { type: 'sine', gain: 0.5 * s, to: 45 });
    if (s > 0.35) this.tone(1900, 0.09, { type: 'triangle', gain: 0.07 * s, to: 1300 });
  }
  boost(): void { this.tone(220, 0.5, { type: 'sawtooth', gain: 0.12, to: 1400 }); this.burst(0.5, 1800, 0.25, 'bandpass'); }
  splash(): void { this.burst(0.35, 2600, 0.3, 'highpass'); }
  land(): void { this.burst(0.15, 500, 0.5); }
  lap(): void { this.run([660, 880, 1320], 0.08, 0.16, 0.1); }
  finish(won: boolean): void { this.run(won ? [523, 659, 784, 1047, 784, 1047] : [523, 494, 440, 392], 0.13, 0.3, 0.13, true); }

  // ---- gear ----
  /** `volume` 0..1 falls with the distance to the own car. */
  use(kind: ItemKind, volume = 1): void {
    const v = clamp(volume, 0, 1), t = this.ctx?.currentTime ?? 0; if (v < 0.04) return;
    switch (kind) {
      case 'bolts': this.burst(0.05, 3200, 0.3 * v, 'bandpass'); this.tone(880, 0.05, { gain: 0.07 * v, to: 330 }); break;
      case 'cone': this.tone(330, 0.24, { type: 'triangle', gain: 0.35 * v, to: 880 }); this.burst(0.18, 1100, 0.35 * v, 'bandpass'); break;
      case 'tyre': this.tone(110, 0.5, { type: 'triangle', gain: 0.5 * v, to: 210 }); this.burst(0.45, 420, 0.45 * v, 'bandpass'); break;
      case 'tar': this.burst(0.35, 420, 0.6 * v); this.tone(190, 0.32, { type: 'sine', gain: 0.4 * v, to: 60 }); break;
      case 'plate': this.burst(0.12, 900, 0.5 * v); for (let i = 0; i < 6; i++) this.tone(95, 0.05, { gain: 0.16 * v, at: t + 0.08 + i * 0.055 }); break;
      case 'horn': for (const f of [233, 294, 349]) this.tone(f, 0.55, { type: 'sawtooth', gain: 0.17 * v }); this.burst(0.5, 700, 0.35 * v, 'bandpass'); break;
      case 'spring': this.tone(170, 0.34, { type: 'triangle', gain: 0.4 * v, to: 760 }); this.tone(340, 0.3, { gain: 0.06 * v, to: 1500, at: t + 0.03 }); break;
      case 'rope': this.burst(0.2, 2400, 0.3 * v, 'bandpass'); for (let i = 0; i < 5; i++) this.tone(420 + i * 40, 0.05, { type: 'triangle', gain: 0.18 * v, at: t + 0.1 + i * 0.07 }); break;
      case 'radar': this.burst(0.08, 5200, 0.55 * v, 'highpass'); this.tone(1900, 0.6, { type: 'sine', gain: 0.16 * v, to: 5200, at: t + 0.05 }); break;
      case 'service': for (let i = 0; i < 4; i++) { this.burst(0.05, 2600, 0.3 * v, 'bandpass', t + i * 0.08); this.tone(440 * 1.25 ** i, 0.16, { type: 'triangle', gain: 0.2 * v, at: t + i * 0.08 }); } break;
      case 'jammer': for (let i = 0; i < 7; i++) this.tone(i % 2 ? 1300 : 460, 0.07, { type: 'sawtooth', gain: 0.1 * v, to: i % 2 ? 500 : 900, at: t + i * 0.06 }); break;
    }
  }
  pickup(): void { this.run([740, 988, 1245], 0.055, 0.12, 0.1); this.burst(0.08, 4200, 0.16, 'highpass'); }
  /** `damage` 0..1 as dealt; light hits tick, heavy ones crash. */
  hit(damage: number, volume = 1): void {
    const k = clamp(damage / 0.35, 0.08, 1), v = clamp(volume, 0, 1);
    if (k < 0.2) { this.tone(1500, 0.05, { type: 'triangle', gain: 0.18 * v, to: 900 }); this.burst(0.04, 4000, 0.16 * v, 'bandpass'); return; }
    this.collision(k, v); this.burst(0.2 + k * 0.25, 500 + k * 500, 0.5 * k * v); this.tone(420, 0.14 + k * 0.1, { type: 'square', gain: 0.1 * v, to: 120 });
  }
  blocked(volume = 1): void { this.tone(1100, 0.3, { type: 'triangle', gain: 0.22 * volume, to: 1700 }); this.tone(1650, 0.35, { type: 'sine', gain: 0.12 * volume }); }
  explosion(volume = 1): void {
    const v = clamp(volume, 0, 1), t = this.ctx?.currentTime ?? 0; if (v < 0.04) return;
    this.burst(0.9, 700, 0.95 * v); this.burst(0.25, 3000, 0.5 * v, 'bandpass'); this.tone(150, 0.8, { type: 'sine', gain: 0.9 * v, to: 28 });
    for (let i = 0; i < 4; i++) this.tone(900 + i * 370, 0.08, { type: 'triangle', gain: 0.07 * v, to: 500, at: t + 0.3 + i * 0.11 });
  }
  respawn(volume = 1): void { this.tone(260, 0.45, { type: 'triangle', gain: 0.28 * volume, to: 1040 }); this.tone(520, 0.4, { type: 'sine', gain: 0.16 * volume, to: 1560, at: (this.ctx?.currentTime ?? 0) + 0.12 }); }
  empty(): void { this.tone(150, 0.07, { gain: 0.08 }); }
  coins(): void { this.run([1175, 1568, 1175, 1760], 0.07, 0.1, 0.07); }

  // ---- continuous race sounds ----
  startRace(): void {
    if (this.raceOn) return;
    this.raceOn = true;
    const c = this.ctx; if (!c) return;
    const gain = c.createGain(); gain.gain.value = 0;
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = 3;
    const shaper = c.createWaveShaper();
    const curve = new Float32Array(257);
    for (let i = 0; i < 257; i++) curve[i] = Math.tanh((i / 128 - 1) * 2.4);
    shaper.curve = curve;
    const osc = (type: OscillatorType, detune: number, level: number) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = type; o.detune.value = detune; g.gain.value = level; o.connect(g).connect(shaper); o.start(); return o;
    };
    const a = osc('sawtooth', 0, 0.5), b = osc('square', 14, 0.28), sub = osc('triangle', -6, 0.7);
    shaper.connect(filter).connect(gain).connect(this.sfxBus);
    this.engine = { a, b, sub, filter, gain };
    const loop = (freq: number, q: number) => {
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
      s.connect(f).connect(g).connect(this.sfxBus); s.start();
      return { gain: g, filter: f, src: s };
    };
    this.skid = loop(1250, 5); this.wind = loop(500, 0.7);
    for (let i = 0; i < 3; i++) {
      const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), pan = c.createStereoPanner();
      o.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 700; g.gain.value = 0;
      o.connect(f).connect(g).connect(pan).connect(this.sfxBus); o.start();
      this.rivals.push({ osc: o, gain: g, pan });
    }
  }
  stopRace(): void {
    this.raceOn = false;
    const e = this.engine; if (!e) return;
    for (const o of [e.a, e.b, e.sub, this.skid!.src, this.wind!.src, ...this.rivals.map((r) => r.osc)]) o.stop();
    for (const n of [e.gain, this.skid!.gain, this.wind!.gain, ...this.rivals.map((r) => r.pan)]) n.disconnect();
    this.engine = null; this.skid = null; this.wind = null; this.rivals = [];
  }
  /** `slide` 0..1 is lateral slip, `throttle` 0..1. */
  updateRace(me: CarState, others: readonly CarState[], throttle: number, slide: number, nitro: boolean, topSpeed: number, muted: boolean): void {
    const c = this.ctx, e = this.engine; if (!c || !e) return;
    const t = c.currentTime, k = 0.05;
    const speed = Math.hypot(me.vx, me.vy);
    // Standing still with throttle revs the engine.
    const target = Math.max(engineState(speed, topSpeed).rpm, speed < 3 ? throttle * 0.75 : 0);
    this.revs += (target - this.revs) * 0.18;
    const f = 42 + this.revs * 118 + (nitro ? 14 : 0) + (me.airborne ? 25 : 0);
    e.a.frequency.setTargetAtTime(f, t, k); e.b.frequency.setTargetAtTime(f * 1.5, t, k); e.sub.frequency.setTargetAtTime(f / 2, t, k);
    e.filter.frequency.setTargetAtTime(260 + this.revs * 1100 + throttle * 700 + (nitro ? 1200 : 0), t, k);
    e.gain.gain.setTargetAtTime(muted ? 0 : 0.1 + throttle * 0.07, t, k);
    const loose = me.surface === 'gravel' || me.surface === 'offroad';
    this.skid!.filter.frequency.setTargetAtTime(loose ? 480 : me.surface === 'ice' ? 2400 : 1150 + slide * 350, t, k);
    this.skid!.filter.Q.setTargetAtTime(loose ? 0.8 : 6, t, k);
    const roll = loose ? clamp(speed / 30, 0, 1) * 0.22 : 0;
    this.skid!.gain.gain.setTargetAtTime(muted || me.airborne ? 0 : Math.max(roll, slide * (loose ? 0.3 : 0.6)), t, k);
    this.wind!.filter.frequency.setTargetAtTime(400 + speed * 22 + (nitro ? 900 : 0), t, k);
    this.wind!.gain.gain.setTargetAtTime(muted ? 0 : clamp(speed / 60, 0, 1) ** 2 * 0.14 + (nitro ? 0.22 : 0), t, k);
    const near = others.map((o) => ({ o, d: Math.hypot(o.x - me.x, o.y - me.y) })).sort((a, b) => a.d - b.d);
    this.rivals.forEach((r, i) => {
      const n = near[i];
      const v = n ? Math.hypot(n.o.vx, n.o.vy) : 0;
      r.osc.frequency.setTargetAtTime(38 + engineState(v, topSpeed).rpm * 105 + i * 5, t, 0.08);
      r.gain.gain.setTargetAtTime(muted || !n ? 0 : 0.07 / (1 + (n.d / 9) ** 2), t, 0.08);
      if (n) r.pan.pan.setTargetAtTime(clamp((n.o.x - me.x) / 25, -0.8, 0.8), t, 0.1);
    });
  }

  // ---- music ----
  playMusic(mood: Mood, seed = 1): void {
    const key = `${mood}${seed}`;
    if (key === this.songKey) return;
    this.songKey = key; this.song = composeSong(seed, mood); this.step = 0;
    this.nextAt = (this.ctx?.currentTime ?? 0) + 0.15;
  }

  private schedule(): void {
    const c = this.ctx, s = this.song;
    if (!c || !s || c.state !== 'running') return;
    const len = 60 / s.bpm / 4;
    if (this.nextAt < c.currentTime - 0.3) this.nextAt = c.currentTime + 0.05;
    this.echo.delayTime.value = len * 3;
    while (this.nextAt < c.currentTime + 0.16) {
      if (settings.music > 0) this.playStep(s, this.step, this.nextAt, len);
      this.step++; this.nextAt += len;
    }
  }
  private playStep(s: Song, step: number, t: number, len: number): void {
    const i = step % 16, bar = Math.floor(step / 16), section = Math.floor(bar / 8) % 4, b = bar % 8;
    const chord = s.chords[b]!;
    const hz = (deg: number, oct: number) => {
      const n = s.scale.length, d = ((deg % n) + n) % n;
      return 440 * 2 ** ((s.root + s.scale[d]! + 12 * (oct + Math.floor(deg / n)) - 69) / 12);
    };
    const m = this.musicBus;
    if (section > 0 || b >= 4) {
      if (i % 8 === 0 || i === 10 || (section === 2 && i % 4 === 0)) this.tone(150, 0.16, { type: 'sine', gain: 0.85, to: 42, at: t, bus: m });
      if (i % 8 === 4) { this.burst(0.15, 1500, 0.42, 'bandpass', t, m); this.tone(210, 0.09, { type: 'triangle', gain: 0.25, to: 120, at: t, bus: m }); }
      if (b === 7 && i >= 12) this.burst(0.08, 1800, 0.3, 'bandpass', t, m);
    }
    this.burst(i % 4 === 2 ? 0.09 : 0.03, 8000, i % 2 === 0 ? 0.13 : 0.06, 'highpass', t, m);
    if (s.bass.includes(i)) this.pluck(hz(chord + (i === 14 ? 4 : 0), 0), len * 1.7, 'sawtooth', 0.34, 480, t);
    this.pluck(hz(chord + s.arp[i % 4]!, 2), len * 1.1, 'square', 0.05, 2400, t, true);
    if (i % 8 === 0 && section !== 1) for (const d of [0, 2, 4]) this.pluck(hz(chord + d, 1), len * 7, 'sawtooth', 0.05, 900, t);
    const n = section === 1 || section === 3 ? s.lead[b]![i] : null;
    if (n != null) {
      this.pluck(hz(n, 2), len * 2.6, 'square', section === 3 ? 0.13 : 0.11, 3200, t, true);
      if (section === 3) this.pluck(hz(n + 2, 2), len * 2.2, 'sawtooth', 0.05, 2600, t);
    }
  }
  private pluck(freq: number, dur: number, type: OscillatorType, gain: number, cut: number, t: number, wet = false): void {
    const c = this.ctx!;
    const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = type; o.frequency.value = freq;
    f.type = 'lowpass'; f.Q.value = 5; f.frequency.setValueAtTime(cut * 2.2, t); f.frequency.exponentialRampToValueAtTime(cut * 0.6, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g); g.connect(this.musicBus); if (wet) g.connect(this.echo);
    o.start(t); o.stop(t + dur + 0.02);
  }
}
export const audio = new AudioEngine();
