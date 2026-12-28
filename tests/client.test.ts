import { describe, expect, it } from 'vitest';
import { addCupRace, engineState, formatTime, GHOST_RATE, ghostPose, lerpPose, roomLink, WrongWayDetector } from '../src/client/logic';
import { composeSong } from '../src/client/audio';
import { Field } from '../src/client/render/field';
import { THEMES } from '../src/client/render/themes';
import { layout } from '../src/client/ui/glyphs';
import { qrMatrix } from '../src/client/ui/qr';
import { CARS, CUPS, TRACKS } from '../src/shared/content';
import { createRace } from '../src/shared/sim/race';
import { getGeometry } from '../src/shared/sim/track';

const race = (finish: (number | null)[]) => {
  const s = createRace({ trackId: TRACKS[0]!.id, seed: 1, drivers: finish.map((_, i) => ({ id: i + 1, name: `F${i}`, specId: CARS[0]!.id, color: 0, isBot: true })) });
  s.cars.forEach((c, i) => { c.finishTime = finish[i]!; c.place = i + 1; });
  return s;
};

describe('Anzeige', () => {
  it('formatiert Zeiten deutsch und ohne Aufrunden', () => {
    expect(formatTime(83.456)).toBe('1:23,45');
    expect(formatTime(59.999)).toBe('0:59,99');
    expect(formatTime(0.29)).toBe('0:00,29');
    expect(formatTime(null)).toBe('–:––,––');
  });
  it('dreht auf dem kürzesten Weg und verwischt keine Sprünge', () => {
    const a = { x: 0, y: 0, h: 0, heading: 3.1 }, b = { x: 1, y: 0, h: 0, heading: -3.1 };
    expect(Math.abs(lerpPose(a, b, 0.5).heading)).toBeCloseTo(Math.PI, 2);
    expect(lerpPose(a, { ...b, x: 50 }, 0.5).x).toBe(50);
  });
  it('meldet die falsche Richtung erst nach kurzer Zeit', () => {
    const d = new WrongWayDetector();
    expect(d.update({ vx: -10, vy: 0 }, 0, 0.5)).toBe(false);
    expect(d.update({ vx: -10, vy: 0 }, 0, 0.5)).toBe(true);
    expect(d.update({ vx: 10, vy: 0 }, 0, 0.5)).toBe(false);
  });
  it('schaltet hoch, ohne den Drehzahlbereich zu verlassen', () => {
    let gear = 1;
    for (let v = 0; v <= 70; v++) { const e = engineState(v, 60); expect(e.gear).toBeGreaterThanOrEqual(gear); expect(e.rpm).toBeGreaterThanOrEqual(0); expect(e.rpm).toBeLessThanOrEqual(1.1); gear = e.gear; }
    expect(gear).toBe(5);
  });
  it('kennt für alle Überschriften ein Zeichen', () => {
    for (const t of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ0123456789!', ...TRACKS.map((x) => x.name).join('').replace(/\s/g, '')]) expect(layout(t).lines.length, t).toBeGreaterThan(0);
  });
});

describe('Cup', () => {
  it('zählt Punkte zusammen, ohne Ziel gibt es keine', () => {
    let t = addCupRace([], race([60, 61, null]));
    expect(t.map((e) => e.points)).toEqual([10, 8, 0]);
    const second = race([60, 61, 62]);
    second.cars[0]!.place = 3; second.cars[2]!.place = 1;
    t = addCupRace(t, second);
    expect(t.map((e) => [e.id, e.points])).toEqual([[1, 16], [2, 16], [3, 10]]);
  });
  it('hat drei Strecken je Cup', () => { for (const c of CUPS) expect(c.trackIds).toHaveLength(3); });
});

describe('Geisterauto', () => {
  it('interpoliert und endet mit der Runde', () => {
    const g = { time: 1, specId: 'x', frames: [0, 0, 0, 0, 2, 0, 0, 0, 4, 0, 0, 0] };
    expect(ghostPose(g, 0.5 / GHOST_RATE)!.x).toBeCloseTo(1);
    expect(ghostPose(g, 9)).toBeNull();
  });
});

describe('Raumlink und QR-Code', () => {
  it('behält Unterpfad und Parameter', () => {
    expect(roomLink('https://a.github.io/teerduell/spiel/?broker=x#y', 'K7PXM')).toBe('https://a.github.io/teerduell/spiel/?broker=x&raum=K7PXM');
  });
  it('wählt die passende Größe', () => {
    expect(qrMatrix('A')).toHaveLength(21);
    const m = qrMatrix('https://beispiel.github.io/teerduell/spiel/?raum=K7PXM')!;
    expect(m).toHaveLength(33);
    // Finder pattern in three corners
    for (const [r, c] of [[0, 0], [0, 26], [26, 0]] as const) { expect(m[r]![c]).toBe(true); expect(m[r + 1]![c + 1]).toBe(false); expect(m[r + 3]![c + 3]).toBe(true); }
    expect(qrMatrix('x'.repeat(135))).toBeNull();
  });
});

describe('Musik', () => {
  it('ist für denselben Startwert gleich', () => {
    expect(composeSong(3, 'race')).toEqual(composeSong(3, 'race'));
    expect(composeSong(3, 'race').lead).toHaveLength(8);
  });
});

describe('Gelände', () => {
  it.each(TRACKS.map((t) => [t.id] as const))('liegt auf %s überall unter der Fahrbahn', (id) => {
    const g = getGeometry(id), f = new Field(g, THEMES[g.def.theme]);
    for (let i = 0; i < g.samples.length; i += 5) {
      const s = g.samples[i]!;
      for (const k of [-1, -0.5, 0, 0.5, 1]) {
        const o = k > 0 ? k * s.barrierL : k * s.barrierR;
        expect(f.height(s.x - Math.sin(s.heading) * o, s.y + Math.cos(s.heading) * o)).toBeLessThan(s.h - 0.1);
      }
    }
  });
});
