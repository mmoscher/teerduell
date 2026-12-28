import { describe, expect, it } from 'vitest';
import { buyGear, buyPart, gearPrice, mountGear, offer, parseGarage, partPrice, rewardFor, START_MONEY, statsOf, toLoadout } from '../src/client/garage';
import { addCupRace, CooldownRing, engineState, formatTime, GHOST_RATE, ghostPose, lerpPose, Press, roomLink, WrongWayDetector } from '../src/client/logic';
import { composeSong } from '../src/client/audio';
import { Field } from '../src/client/render/field';
import { THEMES } from '../src/client/render/themes';
import { layout } from '../src/client/ui/glyphs';
import { qrMatrix } from '../src/client/ui/qr';
import { CARS, CUPS, TRACKS } from '../src/shared/content';
import { cleanLoadout, defaultLoadout } from '../src/shared/content/garage';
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

describe('Garage', () => {
  const car = CARS[0]!.id, fresh = () => parseGarage(null);
  it('beginnt mit der Grundausrüstung', () => {
    const g = fresh();
    expect(g.money).toBe(START_MONEY);
    for (const c of CARS) expect(toLoadout(g, c.id)).toEqual(defaultLoadout());
  });
  it('macht aus beschädigten Daten eine gültige Garage', () => {
    for (const raw of [undefined, 7, 'x', [], { money: 'viel', gear: 3, cars: [] }, { money: NaN, cars: { [car]: null } }]) expect(parseGarage(raw)).toEqual(fresh());
    const g = parseGarage({ money: -5.5, gear: { cone: 99, horn: -1, panzer: 3 }, cars: { [car]: { parts: { engine: 17, tyres: 1.7, body: '3' }, gear: { front: 'horn', rear: 'plate', special: null }, color: -9 }, fremd: {} } });
    expect(g.money).toBe(0);
    expect(g.gear.cone).toBe(3); expect(g.gear.horn).toBeUndefined(); expect('panzer' in g.gear).toBe(false);
    expect(g.cars[car]!.parts).toMatchObject({ engine: 4, tyres: 1, body: 0 });
    // wrong slot and gear that is not owned fall back, an empty slot stays empty
    expect(g.cars[car]!.gear).toEqual({ front: 'bolts', rear: 'tar', special: null });
    expect(Object.keys(g.cars).sort()).toEqual(CARS.map((c) => c.id).sort());
    expect(cleanLoadout(toLoadout(g, car))).toEqual(toLoadout(g, car));
  });
  it('übersteht Speichern und Laden', () => {
    const g = fresh(); g.money = 5000; buyGear(g, car, 'cone'); buyPart(g, car, 'engine'); mountGear(g, car, 'spring');
    expect(parseGarage(JSON.parse(JSON.stringify(g)))).toEqual(g);
  });
  it('kauft nur, was bezahlt werden kann, bis alles voll ausgebaut ist', () => {
    const g = fresh(); g.money = partPrice(g, car, 'engine')! - 1;
    expect(offer(g, partPrice(g, car, 'engine'))).toBe('expensive');
    expect(buyPart(g, car, 'engine')).toBe(false); expect(g.cars[car]!.parts.engine).toBe(0);
    g.money = 100_000; let spent = 0;
    for (let p = partPrice(g, car, 'engine'); p !== null; p = partPrice(g, car, 'engine')) { spent += p; expect(buyPart(g, car, 'engine')).toBe(true); }
    expect(g.money).toBe(100_000 - spent); expect(g.cars[car]!.parts.engine).toBe(4);
    expect(offer(g, null)).toBe('max'); expect(buyPart(g, car, 'engine')).toBe(false);
    expect(g.cars[CARS[1]!.id]!.parts.engine).toBe(0);
  });
  it('montiert Gekauftes sofort und nimmt es wieder ab', () => {
    const g = fresh(); g.money = 100_000;
    expect(mountGear(g, car, 'cone')).toBe(false);
    expect(buyGear(g, car, 'cone')).toBe(true); expect(toLoadout(g, car).gear.front).toEqual({ kind: 'cone', level: 1 });
    buyGear(g, car, 'cone'); buyGear(g, car, 'cone'); expect(gearPrice(g, 'cone')).toBeNull();
    expect(toLoadout(g, car).gear.front).toEqual({ kind: 'cone', level: 3 });
    mountGear(g, car, 'cone'); expect(toLoadout(g, car).gear.front).toBeNull();
  });
  it('zahlt für Platz, Treffer und Wracks', () => {
    const s = race([80, 90, null]); const [a, b, c] = s.cars;
    expect(rewardFor(s, a!.id, 1)).toBeGreaterThan(rewardFor(s, b!.id, 1));
    const before = rewardFor(s, c!.id, 1); c!.hits = 3; c!.wrecks = 1;
    expect(rewardFor(s, c!.id, 1)).toBeGreaterThan(before); expect(rewardFor(s, 99, 1)).toBe(0);
  });
  it('zeigt jede Stufe als Verbesserung', () => {
    const none = { engine: 0, tyres: 0, chassis: 0, body: 0, nitro: 0 }, base = statsOf(CARS[0]!, none);
    for (const [part, stat] of [['engine', 'top'], ['engine', 'accel'], ['tyres', 'grip'], ['chassis', 'handling'], ['body', 'armour'], ['nitro', 'nitro']] as const) expect(statsOf(CARS[0]!, { ...none, [part]: 1 })[stat], part).toBeGreaterThan(base[stat]);
  });
});

describe('Tasten', () => {
  it('verliert keinen kurzen Druck', () => {
    const p = new Press(); p.down(); p.up();
    expect(p.read(1000)).toBe(true); expect(p.read(1030)).toBe(true); expect(p.read(1100)).toBe(false);
    p.down(); expect(p.read(2000)).toBe(true); expect(p.read(9000)).toBe(true); p.clear(); expect(p.read(9001)).toBe(false);
  });
  it('füllt den Ring über die ganze Abklingzeit', () => {
    const r = new CooldownRing();
    expect(r.update(0, 50)).toBe(0); expect(r.update(160, 100)).toBe(1); expect(r.update(160, 130)).toBeCloseTo(0.5); expect(r.update(160, 170)).toBe(0);
  });
});
