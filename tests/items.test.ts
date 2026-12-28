import { describe, expect, it } from 'vitest';
import { cleanLoadout, COOLDOWNS, defaultLoadout, GEAR, getCar, TRACKS, tunedSpec } from '../src/shared/content';
import { packState, unpackState } from '../src/shared/room/codec';
import { parseClientMsg } from '../src/shared/room/protocol';
import { botLoadout, humanLevel } from '../src/shared/sim/botItems';
import {
  BOX_RESPAWN, boxPositions, drawItem, hitDamage, hitQuality, ITEM_START, MAX_ENTITIES, PROTECT_TICKS, TUNING, WRECK_TICKS,
} from '../src/shared/sim/items';
import { bump, overlap, SPIN_TICKS } from '../src/shared/sim/physics';
import { createRace, stepRace, type SimCar, type SimState } from '../src/shared/sim/race';
import { getGeometry, registerTrack } from '../src/shared/sim/track';
import {
  GEAR_SLOTS, ITEM_KINDS, NO_INPUT, PART_IDS, type CarInput, type GearSlot, type ItemKind, type Loadout, type RaceSetup,
} from '../src/shared/types';

/** Long straights, so that things fly where they are aimed. */
const oval = Array.from({ length: 80 }, (_, i) => {
  const a = i / 80 * 2, straight = 600, r = 100, half = straight + Math.PI * r;
  const d = (a % 1) * half, back = a >= 1 ? -1 : 1;
  const p = d < straight ? { x: d - straight / 2, y: -r } : { x: straight / 2 + r * Math.sin((d - straight) / r), y: -r * Math.cos((d - straight) / r) };
  return { x: p.x * back, y: p.y * back };
});
registerTrack({ id: 'oval', name: 'Oval', theme: 'city', cup: 'test', difficulty: 1, laps: 9, width: 16, points: oval, hazards: [] });
const G = getGeometry('oval');

const loadout = (front: ItemKind, rear: ItemKind, special: ItemKind, level = 1, parts = 0): Loadout => ({
  parts: { engine: parts, tyres: parts, chassis: parts, body: parts, nitro: parts },
  gear: { front: { kind: front, level }, rear: { kind: rear, level }, special: { kind: special, level } },
});
const human = (id: number, l?: Loadout, specId = 'morgenrot'): RaceSetup['drivers'][0] =>
  ({ id, name: `F${id}`, specId, color: 0, isBot: false, ...(l ? { loadout: l } : {}) });
/** Everybody at 25 m/s in a row on the first straight: car 1 at the back, `gap` metres apart. */
function scene(n: number, l?: Loadout, gap = 15, specId?: string): SimState {
  const s = createRace({ trackId: 'oval', seed: 3, laps: 9, drivers: Array.from({ length: n }, (_, i) => human(i + 1, l, specId)) });
  s.tick = 180 + ITEM_START * 60; s.phase = 'racing';
  s.boxes.forEach((b) => { b.readyAt = Infinity; });
  s.cars.forEach((c, i) => put(c, 0.03 + i * gap / G.length, 0, 25));
  s.cars.forEach((c, i) => { c.lap = 0; c.checkpoint = 0; c.place = n - i; });
  return s;
}
function put(c: SimCar, t: number, offset: number, speed: number): void {
  const p = G.at(t);
  Object.assign(c, {
    x: p.x - Math.sin(p.heading) * offset, y: p.y + Math.cos(p.heading) * offset, h: G.groundHeight(t, offset),
    heading: p.heading, vx: Math.cos(p.heading) * speed, vy: Math.sin(p.heading) * speed, vh: 0, progress: t, surface: 'asphalt',
  });
}
const press = (o: Partial<CarInput>, id = 1): Map<number, CarInput> => new Map([[id, { ...NO_INPUT, throttle: 0.5, ...o }]]);
/** Press once, then let go. */
function act(s: SimState, o: Partial<CarInput>, ticks = 1, id = 1): void {
  stepRace(s, press(o, id));
  for (let i = 1; i < ticks; i++) stepRace(s, press({}, id));
}
const run = (s: SimState, ticks: number, each: (s: SimState) => void = () => {}): void => { for (let i = 0; i < ticks; i++) { stepRace(s, new Map()); each(s); } };
const speed = (c: SimCar): number => Math.hypot(c.vx, c.vy);
const events = (s: SimState, kind: string) => s.events.filter((e) => e.kind === kind);

describe('crates', () => {
  it.each(TRACKS.map((t) => t.id))('%s: rows on straight road, clear of grid and hazards', (id) => {
    const g = getGeometry(id), boxes = boxPositions(g), rows = new Map<number, number>();
    for (const b of boxes) {
      const l = g.locate(b.x, b.y, b.h);
      expect(l.onRoad).toBe(true);
      expect(Math.abs(l.sample.h - b.h)).toBeLessThan(0.1);
      expect(Math.abs(l.sample.curvature)).toBeLessThan(1 / 45);
      const d = l.t * g.length;
      expect(Math.min(d, g.length - d)).toBeGreaterThan(55);
      for (const z of g.def.hazards) expect(Math.abs(d - z.t * g.length)).toBeGreaterThan(z.radius + 10);
      rows.set(Math.round(d / 10), (rows.get(Math.round(d / 10)) ?? 0) + 1);
    }
    expect(boxes.length).toBeGreaterThanOrEqual(9);
    expect(boxes.length).toBeLessThanOrEqual(20);
    expect(createRace({ trackId: id, seed: 1, drivers: [human(1)] }).boxes).toHaveLength(boxes.length);
  });

  it('give an item and ammo for the emptiest slot, then come back', () => {
    const s = scene(1), c = s.cars[0]!, p = boxPositions(G)[1]!, l = G.locate(p.x, p.y, p.h);
    s.boxes.forEach((b) => { b.readyAt = 0; });
    c.ammo = { front: GEAR.bolts.ammo[0], rear: 0, special: 1 };
    put(c, l.t - 10 / G.length, l.offset, 25);
    run(s, 25);
    expect(c.item).not.toBeNull();
    expect(c.ammo).toEqual({ front: GEAR.bolts.ammo[0], rear: 1, special: 1 });
    const taken = s.boxes.filter((b) => b.readyAt > s.tick);
    expect(taken).toHaveLength(1);
    expect(taken[0]!.readyAt - s.tick).toBeGreaterThan(BOX_RESPAWN - 30);
    // the held item stays
    const item = c.item;
    s.boxes.forEach((b) => { b.readyAt = 0; });
    put(c, l.t - 10 / G.length, l.offset, 25);
    run(s, 25);
    expect(c.item).toBe(item);
    expect(c.ammo.rear).toBe(2);
  });

  it('draw helpers at the back and defence in front', () => {
    const share = (place: number, kinds: ItemKind[]): number => {
      let n = 0;
      for (let i = 0; i < 1000; i++) if (kinds.includes(drawItem(place, 8, i / 1000))) n++;
      return n / 1000;
    };
    expect(share(8, ['rope', 'radar', 'tyre'])).toBeGreaterThan(share(1, ['rope', 'radar', 'tyre']) + 0.4);
    expect(share(1, ['tar', 'horn', 'service'])).toBeGreaterThan(share(8, ['tar', 'horn', 'service']) + 0.3);
    expect(share(5, [...ITEM_KINDS])).toBe(1);
    for (let i = 0; i < 200; i++) expect(['cone', 'tar', 'horn']).not.toContain(drawItem(1 + i % 8, 8, i / 200, ['cone', 'tar', 'horn']));
  });
});

describe('gear', () => {
  it('tar slows whoever drives through it, only once at a time', () => {
    const s = scene(2, loadout('cone', 'tar', 'horn')), [victim, user] = s.cars as [SimCar, SimCar];
    act(s, { rear: true }, 1, 2);
    expect(s.entities.map((e) => e.kind)).toEqual(['tar']);
    const go = new Map([[1, { ...NO_INPUT, throttle: 1 }], [2, { ...NO_INPUT, throttle: 1 }]]);
    let slowed = 0, hits = 0;
    for (let i = 0; i < 150; i++) { stepRace(s, go); if (victim.slowUntil) slowed++; hits += s.events.filter((e) => e.kind === 'hit' && e.tick === s.tick).length; }
    expect(slowed).toBeGreaterThan(85);
    expect(slowed).toBeLessThanOrEqual(92);
    expect(hits).toBe(1);
    expect(victim.damage).toBe(0);
    expect(speed(user)).toBeGreaterThan(speed(victim) + 5);
    expect([user.hits, user.ammo.rear, user.slowUntil]).toEqual([1, GEAR.tar.ammo[0] - 1, 0]);
  });

  it('a cone spins for a second and hurts, a spinning car is immune against the next spin', () => {
    const s = scene(2, loadout('cone', 'tar', 'horn')), victim = s.cars[1]!, before = victim.heading;
    act(s, { front: true }, 40);
    expect(victim.spinUntil).toBeGreaterThan(s.tick);
    const until = victim.spinUntil;
    expect(victim.damage).toBeCloseTo(hitDamage('cone', 1, 1, victim), 5);
    act(s, { front: true }, 30);
    run(s, 10);
    act(s, { front: true }, 40);
    expect(victim.damage).toBeGreaterThan(0.25); // still hurts
    expect(victim.spinUntil === 0 || victim.spinUntil === until).toBe(true);
    run(s, 60);
    expect(victim.spinUntil).toBe(0);
    expect(Math.cos(victim.heading - before)).toBeGreaterThan(0.95); // once around
    expect(until - s.tick).toBeLessThan(SPIN_TICKS);
  });

  it('a cone bounces off the barrier once', () => {
    const s = scene(1, loadout('cone', 'tar', 'horn')), c = s.cars[0]!;
    c.heading += 0.5;
    act(s, { front: true });
    let turns = 0, last = s.entities[0]!.heading, gone = 0;
    run(s, 160, () => { const e = s.entities[0]; if (!e) gone ||= s.tick; else if (Math.abs(e.heading - last) > 0.1) { turns++; last = e.heading; } });
    expect(turns).toBe(1);
    expect(gone).toBeGreaterThan(0);
  });

  it('a tyre follows the road around a bend; a drift or a jump avoids it', () => {
    const chase = (dodge?: (c: SimCar) => void, from = 13): SimState => {
      const s = scene(2, loadout('tyre', 'tar', 'horn'), 50), c = s.cars[1]!;
      put(s.cars[0]!, 0.36, 0, 25); put(c, 0.36 + 50 / G.length, 0, 25);
      act(s, { front: true });
      for (let i = 0; i < 400 && s.entities.length; i++) {
        const e = s.entities[0]!;
        // hold the lane at constant speed unless dodging
        if (dodge && Math.hypot(e.x - c.x, e.y - c.y) < from) dodge(c);
        else put(c, c.progress, 0, 25);
        stepRace(s, new Map());
      }
      return s;
    };
    const hit = chase().cars[1]!;
    expect(hit.damage).toBeGreaterThan(0.3);
    expect(chase((c) => {
      const l = G.locate(c.x, c.y, c.h, c.progress), cos = Math.cos(c.heading), sin = Math.sin(c.heading);
      if (l.offset < 6) { c.vx = cos * 25 - sin * 9; c.vy = sin * 25 + cos * 9; }
      c.drifting = true;
    }).cars[1]!.damage).toBe(0);
    expect(chase((c) => { if (!c.airborne) { c.vh = 9; c.airborne = c.hop = true; } }, 9).cars[1]!.damage).toBe(0);
  });

  it('bolts: about 8 per second while held, range 45 m, hits count by five', () => {
    const s = scene(2, loadout('bolts', 'tar', 'horn'), 20), [c, victim] = s.cars as [SimCar, SimCar];
    const ammo = c.ammo.front;
    for (let i = 0; i < 120; i++) { stepRace(s, press({ front: true })); put(c, 0.03, 0, 0); put(victim, 0.03 + 20 / G.length, 0, 0); }
    expect(ammo - c.ammo.front).toBeGreaterThanOrEqual(14);
    expect(ammo - c.ammo.front).toBeLessThanOrEqual(17);
    const landed = Math.round(victim.damage / hitDamage('bolts', 1, 1, victim));
    expect(landed).toBeGreaterThanOrEqual(12);
    expect(c.hits).toBe(Math.floor(landed / 5));
    expect(victim.spinUntil + victim.slowUntil).toBe(0);

    const far = scene(2, loadout('bolts', 'tar', 'horn'), 50);
    far.cars.forEach((k) => { k.vx = k.vy = 0; });
    for (let i = 0; i < 90; i++) { stepRace(far, press({ front: true })); far.cars.forEach((k, n) => put(k, 0.03 + n * 50 / G.length, 0, 0)); }
    expect(far.cars[1]!.damage).toBe(0);
  });

  it('a plate arms late, throws the car up and is used up', () => {
    const s = scene(2, loadout('cone', 'plate', 'horn')), victim = s.cars[0]!;
    act(s, { rear: true }, 1, 2);
    let top = 0;
    run(s, 90, () => { top = Math.max(top, victim.h - G.groundHeight(victim.progress, 0)); });
    expect(top).toBeGreaterThan(0.8);
    expect(victim.damage).toBeGreaterThan(0.08);
    expect(s.entities).toHaveLength(0);

    const early = scene(2, loadout('cone', 'plate', 'horn'), 8);
    act(early, { rear: true }, 1, 2);
    put(early.cars[0]!, early.cars[0]!.progress, 0, 60);
    run(early, 15);
    expect(early.cars[0]!.airborne).toBe(false);
  });

  it('the horn pushes cars away and removes cones and tyres', () => {
    const s = scene(3, loadout('cone', 'tar', 'horn'), 30), [shooter, user, near] = s.cars as [SimCar, SimCar, SimCar];
    put(near, user.progress, 4, 25);
    act(s, { front: true }, 32);
    expect(s.entities.some((e) => e.kind === 'cone')).toBe(true);
    act(s, { special: true }, 1, 2);
    expect(s.entities).toHaveLength(0);
    expect(Math.abs(-Math.sin(near.heading) * near.vx + Math.cos(near.heading) * near.vy)).toBeGreaterThan(3);
    expect([near.damage, user.hits, shooter.vx > 0]).toEqual([0, 1, true]);
  });

  it('the spring jumps over cars, tar and cones and lands on the road', () => {
    const s = scene(2, loadout('cone', 'tar', 'spring'), 12), c = s.cars[0]!, blocker = s.cars[1]!;
    put(blocker, blocker.progress, 0, 0);
    act(s, { special: true });
    expect(c.airborne).toBe(true);
    run(s, 70);
    expect(c.progress).toBeGreaterThan(blocker.progress);
    expect([c.damage, blocker.damage, c.airborne]).toEqual([0, 0, false]);
    // even in a bend at full speed
    put(c, 0.42, 0, 55);
    run(s, 160);
    act(s, { special: true }, 70);
    const l = G.locate(c.x, c.y, c.h, c.progress);
    expect(Math.abs(l.offset)).toBeLessThan(l.sample.barrierL);
  });

  it('the rope pulls towards the car ahead and is not wasted without one', () => {
    const s = scene(2, loadout('cone', 'tar', 'rope'), 40), free = scene(2, loadout('cone', 'tar', 'rope'), 40);
    act(s, { special: true, throttle: 1 });
    expect(s.cars[0]!.ropeTarget).toBe(2);
    for (let i = 0; i < 120; i++) for (const k of [s, free]) stepRace(k, new Map([[1, { ...NO_INPUT, throttle: 1 }], [2, { ...NO_INPUT, throttle: 1 }]]));
    expect(s.cars[0]!.progress).toBeGreaterThan(free.cars[0]!.progress + 5 / G.length);
    run(s, 60);
    expect([s.cars[0]!.ropeTarget, s.cars[0]!.ropeUntil]).toEqual([null, 0]);
    act(free, { special: true }, 1, 2);
    expect(free.cars[1]!.ammo.special).toBe(GEAR.rope.ammo[0]);
  });

  it('the radar slows everyone ahead a little, the jammer blocks gear but not crate items', () => {
    const s = scene(3, loadout('cone', 'tar', 'radar'));
    act(s, { special: true });
    expect(s.cars.map((c) => c.slowUntil > 0)).toEqual([false, true, true]);
    expect(s.cars[1]!.slowFactor).toBeGreaterThan(0.75);
    expect(s.cars[0]!.hits).toBe(1);

    const j = scene(2, loadout('cone', 'tar', 'jammer')), c = j.cars[1]!;
    act(j, { special: true });
    expect(c.jammedUntil - j.tick).toBe(180);
    c.item = 'spring';
    act(j, { front: true, rear: true, special: true, item: true }, 1, 2);
    expect(j.entities).toHaveLength(0);
    expect([c.item, c.airborne]).toEqual([null, true]);
    run(j, 180);
    act(j, { rear: true }, 1, 2);
    expect(j.entities).toHaveLength(1);
  });

  it('the service repairs and its shield takes one hit', () => {
    const s = scene(2, loadout('cone', 'tar', 'service')), c = s.cars[1]!;
    c.damage = 0.8;
    act(s, { special: true }, 1, 2);
    expect(c.damage).toBeCloseTo(0.3);
    act(s, { front: true }, 30);
    expect([c.spinUntil, c.shieldUntil]).toEqual([0, 0]);
    expect(c.damage).toBeCloseTo(0.3);
    expect(events(s, 'blocked').length + events(s, 'hit').length).toBeLessThanOrEqual(1);
    run(s, 40);
    act(s, { front: true }, 40);
    expect(c.damage).toBeGreaterThan(0.35);
  });

  it('respects ammo, cooldown, the first seconds and single presses', () => {
    const s = scene(1, loadout('cone', 'tar', 'horn')), c = s.cars[0]!;
    const count = (kind: string): number => s.entities.filter((e) => e.kind === kind).length;
    for (let i = 0; i < 200; i++) stepRace(s, press({ rear: true, front: true })); // held
    expect([count('tar'), c.ammo.rear, c.ammo.front]).toEqual([1, GEAR.tar.ammo[0] - 1, GEAR.cone.ammo[0] - 1]);
    act(s, { rear: true }, 2); act(s, { rear: true }, 2);
    expect(c.ammo.rear).toBe(GEAR.tar.ammo[0] - 2);
    for (let i = 0; i < 9; i++) act(s, { rear: true }, COOLDOWNS.tar * 60 + 2);
    expect(c.ammo.rear).toBe(0);
    const early = scene(1); early.tick = 200;
    act(early, { rear: true, front: true });
    expect(early.entities).toHaveLength(0);
    const over = scene(1); over.cars[0]!.finishTime = 1;
    act(over, { rear: true });
    expect(over.entities).toHaveLength(0);
  });

  it('is off without items', () => {
    const s = createRace({ trackId: 'oval', seed: 1, items: false, drivers: [human(1), { ...human(2), isBot: true }] });
    s.cars[0]!.item = 'cone';
    for (let i = 0; i < 800; i++) stepRace(s, press({ front: i % 2 === 0, rear: i % 2 === 0, item: i % 2 === 0, special: true }));
    expect([s.boxes.length, s.entities.length, s.events.length, s.cars[0]!.loadout.gear.front]).toEqual([0, 0, 0, null]);
  });
});

describe('damage', () => {
  it('grows with weapon, level and aim, shrinks with armour and mass', () => {
    const car = (body: number, spec = 'morgenrot'): SimCar => scene(1, loadout('bolts', 'tar', 'horn', 1, body), 15, spec).cars[0]!;
    const c = car(0), order = (['bolts', 'cone', 'plate', 'tyre'] as const).map((k) => hitDamage(k, 1, 1, c));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const k of ITEM_KINDS) if (!(k in TUNING.damage)) expect(hitDamage(k, 3, 1, c)).toBe(0);
    expect(hitDamage('cone', 2, 1, c)).toBeGreaterThan(hitDamage('cone', 1, 1, c));
    expect(hitDamage('cone', 3, 1, c)).toBeGreaterThan(hitDamage('cone', 2, 1, c));
    expect(hitDamage('tyre', 1, 0.4, c) / hitDamage('tyre', 1, 1, c)).toBeCloseTo(0.4);
    expect(hitDamage('tyre', 1, 1, car(4)) / hitDamage('tyre', 1, 1, c)).toBeCloseTo(0.52);
    expect(hitDamage('tyre', 1, 1, car(0, 'rammbart'))).toBeLessThan(hitDamage('tyre', 1, 1, car(0, 'brummkreisel')));
    const q = (offset: number): number => hitQuality(c, { x: c.x - Math.sin(c.heading) * offset, y: c.y + Math.cos(c.heading) * offset, vx: c.vx * 3, vy: c.vy * 3 }, 0.5);
    expect([q(0), q(1.45)]).toEqual([1, expect.closeTo(0.425, 2)]);
    expect(q(0.8)).toBeLessThan(q(0.5));
  });

  it('bumps alone stop at 0.9', () => {
    const c = scene(1).cars[0]!;
    for (let i = 0; i < 50; i++) bump(c, 0.1);
    expect(c.damage).toBe(0.9);
    c.lastHitBy = 2;
    for (let i = 0; i < 5; i++) bump(c, 0.1);
    expect(c.damage).toBe(1);
  });
});

describe('wrecks', () => {
  const shoot = (prepare: (c: SimCar, s: SimState) => void = () => {}, extra = 0): SimState => {
    const s = scene(2 + extra, loadout('cone', 'tar', 'horn')), c = s.cars[1]!;
    if (extra) put(s.cars[2]!, 0.4, 0, 0);
    prepare(c, s);
    c.damage = 0.99;
    act(s, { front: true });
    for (let i = 0; i < 60 && !c.destroyedUntil; i++) run(s, 1);
    expect(c.destroyedUntil).toBe(s.tick + WRECK_TICKS);
    return s;
  };

  it('returns repaired where it was shot, keeps everything, gives the credit', () => {
    const s = shoot((c) => { c.item = 'horn'; c.ammo.rear = 1; }), [a, c] = s.cars as [SimCar, SimCar];
    const at = { x: c.x, y: c.y }, keep = [c.lap, c.checkpoint, c.item, c.ammo.rear], progress = c.progress;
    expect(c.respawn).toMatchObject(at);
    expect(events(s, 'destroyed')).toMatchObject([{ car: 2, target: 1, item: 'cone' }]);
    expect([a.wrecks, a.hits]).toEqual([1, 1]);
    put(a, 0.5, 0, 0);
    for (let i = 0; i < WRECK_TICKS - 1; i++) { act(s, { throttle: 1, rear: true, item: true }, 1, 2); expect([c.x, c.y, c.vx]).toEqual([at.x, at.y, 0]); }
    run(s, 1);
    expect(c.destroyedUntil).toBe(0);
    expect(Math.hypot(c.x - at.x, c.y - at.y)).toBeLessThan(0.01);
    expect(Math.cos(c.heading - G.at(c.progress).heading)).toBeCloseTo(1, 5);
    expect([c.lap, c.checkpoint, c.item, c.ammo.rear]).toEqual(keep);
    expect(c.progress).toBeCloseTo(progress, 4);
    expect([c.damage, c.vx, c.respawn, c.protectedUntil - s.tick]).toEqual([0, 0, null, PROTECT_TICKS]);
    expect(events(s, 'respawn')).toMatchObject([{ car: 2 }]);
  });

  it('is protected after returning until it fires', () => {
    const s = shoot(), [a, c] = s.cars as [SimCar, SimCar];
    put(a, 0.5, 0, 0);
    run(s, WRECK_TICKS);
    put(a, c.progress - 10 / G.length, 0, 0);
    act(s, { front: true }, 30);
    expect([c.damage, c.spinUntil]).toEqual([0, 0]);
    expect(c.protectedUntil).toBeGreaterThan(0);
    act(s, { rear: true }, 1, 2);
    expect(c.protectedUntil).toBe(0);
    act(s, {}, 40);
    act(s, { front: true }, 30);
    expect(c.damage).toBeGreaterThan(0);
  });

  it('is no obstacle and no target while wrecked', () => {
    const s = shoot(), [a, c] = s.cars as [SimCar, SimCar];
    put(a, c.progress - 15 / G.length, 0, 40);
    a.ammo.front = 3;
    act(s, { front: true }, 40);
    expect(speed(a)).toBeGreaterThan(30);
    expect([a.damage, a.hits, c.destroyedUntil > 0]).toEqual([0, 1, true]);
  });

  it('comes back on the road, not in the air, not inside another car', () => {
    const beside = shoot((c, s) => { put(c, c.progress, 11.5, 25); put(s.cars[0]!, s.cars[0]!.progress, 11.5, 25); });
    const c = beside.cars[1]!;
    expect(G.locate(c.respawn!.x, c.respawn!.y).onRoad).toBe(true);
    expect(G.locate(c.respawn!.x, c.respawn!.y).offset).toBeGreaterThan(5);

    const air = shoot((k) => { k.h += 0.8; k.vh = 2; k.airborne = true; });
    expect(air.cars[1]!.respawn!.h).toBeCloseTo(G.groundHeight(air.cars[1]!.progress, 0), 5);

    const busy = shoot(() => {}, 1), k = busy.cars[1]!, other = busy.cars[2]!;
    for (let i = 0; i < WRECK_TICKS; i++) { put(other, k.progress, 0, 0); put(busy.cars[0]!, 0.5, 0, 0); run(busy, 1); }
    expect(k.destroyedUntil).toBe(0);
    expect(overlap(k, other)).toBe(false);
    expect(Math.hypot(k.x - other.x, k.y - other.y)).toBeLessThan(7);
  });

  it('stays on its own level at a bridge', () => {
    for (const def of TRACKS.filter((t) => t.bridge)) {
      const g = getGeometry(def.id), n = g.samples.length;
      let seen = 0;
      for (let i = 0; i < n; i += 2) {
        const p = g.samples[i]!;
        const crossed = g.samples.some((q, k) => Math.min(Math.abs(i - k), n - Math.abs(i - k)) > 20 && Math.hypot(p.x - q.x, p.y - q.y) < 5);
        if (!crossed || seen++ > 12) continue;
        const s = createRace({ trackId: def.id, seed: 1, drivers: [human(1), human(2)] }), c = s.cars[0]!;
        s.tick = 500; s.phase = 'racing';
        Object.assign(c, { x: p.x, y: p.y, h: p.h + 1.5, vh: 3, airborne: true, progress: i / n, damage: 1, lastHitBy: 2, lastHitAt: 500 });
        for (let k = 0; k < WRECK_TICKS + 1; k++) stepRace(s, new Map());
        expect(c.damage).toBe(0);
        expect(Math.abs(c.h - p.h)).toBeLessThan(1);
        expect(Math.abs(c.progress - i / n) * g.length).toBeLessThan(2);
      }
      expect(seen).toBeGreaterThan(0);
    }
  });

  it('gives no credit after five seconds', () => {
    const s = scene(2), c = s.cars[1]!;
    c.lastHitBy = 1; c.lastHitAt = s.tick;
    run(s, 301);
    expect(c.lastHitBy).toBeNull();
  });
});

describe('loadouts', () => {
  it('are cleaned whatever comes in', () => {
    expect(cleanLoadout(undefined)).toEqual(defaultLoadout());
    expect(cleanLoadout({ parts: { engine: 99, tyres: -3, chassis: 2.7, body: NaN, nitro: '4' }, gear: { front: { kind: 'tar', level: 2 }, rear: { kind: 'plate', level: 9 }, special: { kind: '__proto__', level: 1 } } }))
      .toEqual({ parts: { engine: 4, tyres: 0, chassis: 2, body: 0, nitro: 0 }, gear: { front: null, rear: { kind: 'plate', level: 3 }, special: null } });
    for (const v of [null, 5, 'x', [], {}, { parts: [], gear: 3 }, { gear: { front: null, rear: [], special: {} } }]) {
      const l = cleanLoadout(v);
      for (const p of PART_IDS) expect(l.parts[p]).toBe(0);
    }
    const msg = parseClientMsg(JSON.stringify({ t: 'profile', loadout: { parts: { engine: 1e9 }, gear: { rear: { kind: 'tyre', level: 3 } } } }));
    expect(msg).toMatchObject({ t: 'profile', loadout: { parts: { engine: 4 }, gear: { rear: null } } });
    expect(parseClientMsg('{"t":"profile","loadout":7}')).toBeNull();
  });

  it('change the car, unless tuning is off', () => {
    const spec = getCar('morgenrot'), full = tunedSpec(spec, { engine: 4, tyres: 4, chassis: 4, body: 4, nitro: 4 });
    expect(full.topSpeed / spec.topSpeed).toBeCloseTo(1.1);
    expect(full.acceleration / spec.acceleration).toBeCloseTo(1.16);
    expect((1 + full.grip) / (1 + spec.grip)).toBeCloseTo(1.12);
    expect(full.handling / spec.handling).toBeCloseTo(1.16);
    const l = loadout('tyre', 'plate', 'horn', 3, 4);
    const run5 = (tuning: boolean): SimState => {
      const s = createRace({ trackId: 'oval', seed: 1, tuning, drivers: [human(1, l), human(2)] });
      s.tick = 180;
      s.cars.forEach((c, i) => put(c, 0.03, i * 6 - 3, 0));
      s.boxes = [];
      for (let i = 0; i < 360; i++) stepRace(s, new Map([1, 2].map((id) => [id, { ...NO_INPUT, throttle: 1, nitro: true }])));
      return s;
    };
    const on = run5(true), off = run5(false);
    expect(speed(on.cars[0]!)).toBeGreaterThan(speed(on.cars[1]!) + 3);
    expect(speed(off.cars[0]!)).toBeCloseTo(speed(off.cars[1]!), 5);
    expect(off.cars[0]!.loadout).toEqual(defaultLoadout(off.cars[0]!.specId));
  });

  it('of bots follow the people and the track', () => {
    const level = (difficulty: number, people: number): number => {
      let sum = 0;
      for (let i = 0; i < 200; i++) for (const p of PART_IDS) sum += botLoadout(5, i, difficulty, people).parts[p];
      return sum / 200 / PART_IDS.length;
    };
    expect(level(1, 0)).toBeLessThan(0.3);
    expect(level(5, 0)).toBeGreaterThan(level(1, 0) + 0.5);
    expect(level(3, 3)).toBeGreaterThan(2.5);
    for (let i = 0; i < 100; i++) { const l = botLoadout(i, i, 5, 4); expect(cleanLoadout(l)).toEqual(l); }
    expect(humanLevel({ trackId: 'oval', seed: 1, drivers: [human(1, loadout('bolts', 'tar', 'horn', 1, 4)), human(2), { ...human(3), isBot: true }] })).toBe(2);
  });
});

const eight = (trackId: string, seed: number, l?: (i: number) => Loadout): RaceSetup => ({
  trackId, seed, laps: 1,
  drivers: Array.from({ length: 8 }, (_, i) => ({ id: i + 1, name: 'x', specId: ['donnerkeil', 'rammbart', 'brummkreisel', 'morgenrot'][i % 4]!, color: 0, isBot: true, ...(l ? { loadout: l(i) } : {}) })),
});
const wild = (i: number): Loadout => {
  const pick = (slot: GearSlot): ItemKind => { const k = ITEM_KINDS.filter((x) => GEAR[x].slot === slot); return k[i % k.length]!; };
  return loadout(pick('front'), pick('rear'), pick('special'), 3, i % 5);
};

describe('whole races', () => {
  it('are deterministic with everything on and survive JSON', () => {
    const a = createRace(eight('kreuzviertel', 9, wild)), b = createRace(eight('kreuzviertel', 9, wild));
    for (let i = 0; i < 2400; i++) stepRace(a, new Map());
    for (let i = 0; i < 1100; i++) stepRace(b, new Map());
    const c = JSON.parse(JSON.stringify(b)) as SimState;
    for (let i = 0; i < 1300; i++) stepRace(c, new Map());
    expect(c).toEqual(JSON.parse(JSON.stringify(a)));
    expect(a.cars.some((k) => k.hits > 0)).toBe(true);
  });

  it.each(TRACKS.map((t) => t.id))('bots with everything finish %s; frames stay small and exact', (id) => {
    const setup = eight(id, 21, wild), s = createRace(setup), g = getGeometry(id);
    let biggest = 0;
    while (s.phase !== 'finished' && s.time < 260) {
      stepRace(s, new Map());
      for (const c of s.cars) {
        const l = g.locate(c.x, c.y, c.h, c.progress);
        if (!(Math.abs(l.offset) <= Math.max(l.sample.barrierL, l.sample.barrierR) + 1)) throw new Error(`outside at ${c.progress}`);
        if (c.damage > 1 || !Number.isFinite(c.vx + c.h) || (c.destroyedUntil > 0) !== (c.respawn !== null)) throw new Error('broken car');
      }
      if (s.entities.length > MAX_ENTITIES) throw new Error('too many entities');
      if (s.tick % 10 === 0) biggest = Math.max(biggest, packState(1, s).length);
    }
    expect(s.cars.every((c) => c.finishTime !== null)).toBe(true);
    expect(s.cars.reduce((n, c) => n + c.wrecks, 0)).toBeLessThan(16);
    expect(biggest).toBeLessThan(1400);
  });

  it('the table does not change after the end', () => {
    const s = createRace({ ...eight('hafenrund', 3), drivers: eight('hafenrund', 3).drivers.map((d, i) => ({ ...d, isBot: i > 0 })) });
    while (s.phase !== 'finished') stepRace(s, new Map());
    expect(s.cars.some((c) => c.finishTime === null)).toBe(true);
    const table = (): unknown => s.cars.map((c) => [c.place, c.lap, c.finishTime, c.hits, c.wrecks, ...c.lapTimes]), before = table();
    for (let i = 0; i < 400; i++) stepRace(s, new Map(s.cars.map((c) => [c.id, { ...NO_INPUT, throttle: 1, front: true }])));
    expect(table()).toEqual(before);
  });

  it('random buttons never break anything', () => {
    const s = createRace({ ...eight('neonknoten', 5, wild), drivers: eight('neonknoten', 5, wild).drivers.map((d) => ({ ...d, isBot: false })) });
    let r = 1;
    const random = (): number => { r = Math.imul(r, 48271) % 2147483647; return Math.abs(r) / 2147483647; };
    for (let i = 0; i < 5000; i++) {
      stepRace(s, new Map(s.cars.map((c) => [c.id, {
        throttle: random() * 1.5, brake: random() < 0.1 ? 1 : 0, steer: Math.sin(i / 50 + c.id), handbrake: random() < 0.1, nitro: random() < 0.3,
        item: random() < 0.3, front: random() < 0.5, rear: random() < 0.2, special: random() < 0.2 }])));
      if (i % 20 === 0) for (const c of s.cars) { c.item ??= ITEM_KINDS[Math.floor(random() * ITEM_KINDS.length)]!; for (const k of GEAR_SLOTS) c.ammo[k] = 9; }
      for (const c of s.cars) if (!Number.isFinite(c.x + c.y + c.h + c.vx + c.heading + c.damage)) throw new Error('not finite');
    }
    expect(s.entities.length).toBeLessThanOrEqual(MAX_ENTITIES);
    expect(s.cars.reduce((n, c) => n + c.wrecks, 0)).toBeGreaterThan(0);
  });
});

describe('codec', () => {
  it('carries items, wrecks, things and events', () => {
    const setup = eight('teerkrone', 4, wild), s = createRace(setup);
    let checked = 0;
    for (let i = 0; i < 4000; i++) {
      stepRace(s, new Map());
      if (i % 50 || !s.entities.length || !s.events.length) continue;
      checked++;
      const b = unpackState(packState(3, s), 3, setup)!.state;
      s.cars.forEach((c, k) => {
        const d = b.cars[k]!;
        for (const f of ['item', 'ammo', 'ropeTarget', 'lastHitBy', 'hits', 'wrecks', 'hop', 'loadout', 'destroyedUntil', 'protectedUntil', 'spinUntil', 'slowUntil', 'shieldUntil', 'ropeUntil', 'jammedUntil'] as const) expect(d[f], f).toEqual(c[f]);
        expect(d.slowFactor).toBeCloseTo(c.slowFactor, 2);
        for (const g of GEAR_SLOTS) expect(Math.abs(d.cooldownUntil[g] - (c.cooldownUntil[g] > s.tick ? c.cooldownUntil[g] : 0))).toBeLessThanOrEqual(1);
        if (c.respawn) for (const f of ['x', 'y', 'h', 'heading'] as const) expect(d.respawn![f]).toBeCloseTo(c.respawn[f], 1);
      });
      expect(b.entities.map((e) => [e.id, e.kind, e.owner])).toEqual(s.entities.map((e) => [e.id, e.kind, e.owner]));
      b.entities.forEach((e, k) => { for (const f of ['x', 'y', 'h', 'vx', 'vy'] as const) expect(e[f]).toBeCloseTo(s.entities[k]![f], 1); });
      for (const e of b.events) expect(s.events.find((o) => o.id === e.id)).toMatchObject({ kind: e.kind, item: e.item, car: e.car, target: e.target, tick: e.tick });
      expect(b.boxes.map((x) => x.readyAt > s.tick)).toEqual(s.boxes.map((x) => x.readyAt > s.tick));
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('stays below the limit in the worst case and rejects damaged frames', () => {
    const setup = eight('teerkrone', 4, wild), s = createRace(setup);
    for (let i = 0; i < 1000; i++) stepRace(s, new Map());
    const e = { kind: 'bolt', owner: 1, x: 1, y: 2, h: 3, heading: 0, vx: 90, vy: 3, until: s.tick + 9, t: 0, level: 1, bounced: false } as const;
    s.entities = Array.from({ length: 40 }, (_, i) => ({ ...e, id: s.nextId + i }));
    s.events = Array.from({ length: 80 }, (_, i) => ({ id: s.nextId + 40 + i, tick: s.tick, kind: i === 3 ? 'destroyed' : 'hit', item: 'bolts', car: 1, target: 2, damage: 0.01, x: 0, y: 0, h: 0 }));
    s.nextId += 200;
    const data = packState(1, s);
    expect(data.length).toBeLessThanOrEqual(1400);
    expect(unpackState(data, 1, setup)!.state.events.some((x) => x.kind === 'destroyed')).toBe(true);
    for (let n = 0; n < data.length; n += 3) expect(unpackState(data.slice(0, n), 1, setup)).toBeNull();
    let r = 7;
    for (let i = 0; i < 3000; i++) {
      const bad = data.slice();
      for (let k = 0; k < 4; k++) { r = Math.imul(r, 48271) % 2147483647; bad[2 + Math.abs(r) % (bad.length - 2)] = r & 255; }
      const got = unpackState(bad, 1, setup);
      if (got) for (const c of got.state.cars) if (!Number.isFinite(c.x + c.damage + c.vx)) throw new Error('not finite');
    }
  });
});
