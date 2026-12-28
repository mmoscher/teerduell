import { DT, GEAR_SLOTS, NO_INPUT, TICK_RATE, type CarInput, type CarState, type RaceSetup, type RaceState } from '../types';
import { cleanLoadout, getCar } from '../content';
import { botInput } from './ai';
import { botLoadout, humanLevel } from './botItems';
import { boxPositions, maxAmmo, stepItems, stepWrecks, type SimEntity } from './items';
import { CHECKPOINTS, collideCars, COUNTDOWN, overlap, raceDistance, stepCar, type SimCar } from './physics';
import { findTrack, getGeometry } from './track';

export { CHECKPOINTS, COUNTDOWN, raceDistance, stepCar, type SimCar } from './physics';
export { botInput } from './ai';
export { botLoadout } from './botItems';
export { boxPositions, type SimEntity } from './items';

/** Seconds the others get after the first car has finished. */
export const FINISH_TIMEOUT = 45;
/** Hard limit so that an abandoned race always ends. */
export const MAX_RACE_TIME = 20 * 60;

/** What createRace returns; the extra fields travel with snapshots. */
export interface SimState extends RaceState { seed: number; nextId: number; cars: SimCar[]; entities: SimEntity[] }

export function createRace(setup: RaceSetup): SimState {
  const geom = getGeometry(setup.trackId), items = setup.items !== false, tuning = setup.tuning !== false;
  const level = tuning ? humanLevel(setup) : 0;
  const cars = setup.drivers.map((d, slot): SimCar => {
    getCar(d.specId); // throws on unknown cars
    const pose = geom.startPose(slot);
    const loc = geom.locate(pose.x, pose.y, pose.h);
    // Without tuning everybody drives what the factory built; bots without a loadout get a fitting one.
    const loadout = !tuning ? cleanLoadout(undefined, d.specId)
      : d.isBot && !d.loadout ? botLoadout(setup.seed | 0, d.id, geom.def.difficulty, level) : cleanLoadout(d.loadout, d.specId);
    if (!items) loadout.gear = { front: null, rear: null, special: null };
    const ammo = { front: 0, rear: 0, special: 0 };
    for (const k of GEAR_SLOTS) { const gear = loadout.gear[k]; if (gear) ammo[k] = maxAmmo(gear.kind, gear.level); }
    return {
      ...d, ...pose, loadout, ammo, cooldownUntil: { front: 0, rear: 0, special: 0 }, item: null, jammedUntil: 0,
      destroyedUntil: 0, respawn: null, lastHitBy: null, hits: 0, wrecks: 0, spinUntil: 0, slowUntil: 0, shieldUntil: 0,
      ropeTarget: null, ropeUntil: 0, slowFactor: 1, hop: false, protectedUntil: 0, spinSafe: 0, lastHitAt: 0, lastHitItem: 'bolts',
      boltHits: 0, held: 0, vx: 0, vy: 0, vh: 0, nitro: 0.5, damage: 0,
      lap: -1, progress: loc.t, checkpoint: CHECKPOINTS - 1, place: slot + 1,
      lapTimes: [], lapStart: 0, finishTime: null,
      drifting: false, airborne: false, surface: loc.sample.surface, lastInputSeq: 0,
      steer: 0, yaw: 0, slick: 0, boost: 0, wet: false, nitroOn: false, wrongWay: 0, stuck: 0, ghost: 0, pace: 1,
    };
  });
  return {
    tick: 0, phase: 'countdown', time: -COUNTDOWN, trackId: setup.trackId,
    laps: Math.max(1, Math.floor(setup.laps ?? findTrack(setup.trackId).laps)), seed: setup.seed | 0, cars,
    items, boxes: items ? boxPositions(geom).map(() => ({ readyAt: 0 })) : [], entities: [], events: [], nextId: 1,
  };
}

/** Advance only the race clock. The client uses this while predicting its own car. */
export function stepClock(state: RaceState): void {
  state.tick++;
  state.time = (state.tick - COUNTDOWN * TICK_RATE) * DT;
  if (state.phase === 'countdown' && state.time > 0) state.phase = 'racing';
}

/** The controls that really apply: bots and finished cars are driven by the computer. */
export function controlsFor(state: RaceState, car: CarState, input: CarInput | undefined): CarInput {
  if (car.isBot || car.finishTime !== null) return botInput(state, car);
  (car as SimCar).pace = 1;
  return input ?? NO_INPUT;
}

export function stepRace(state: RaceState, inputs: ReadonlyMap<number, CarInput>): void {
  stepClock(state);
  if (state.phase === 'countdown') return;
  const cars = state.cars as SimCar[];
  if (state.items) stepWrecks(state);
  // Decide first, then move, so that the order of cars does not matter to the bots.
  const controls = cars.map((c) => controlsFor(state, c, inputs.get(c.id)));
  cars.forEach((c, i) => {
    const ghost = c.ghost > 0;
    stepCar(c, controls[i]!, state);
    // Become solid again only where nobody else is.
    if (ghost && c.ghost === 0 && cars.some((o) => o !== c && o.destroyedUntil === 0 && overlap(c, o))) c.ghost = DT;
  });
  collideCars(cars);
  if (state.phase === 'finished') return; // roll out; the table no longer changes
  if (state.items) stepItems(state, controls);
  updatePlaces(cars);
  if (isOver(state)) state.phase = 'finished';
}

/** The race is over because all people are through: work out when the computer drivers would have arrived. Cars stay where they are. */
export function settleBots(state: SimState): void {
  const open = (c: CarState): boolean => c.isBot && c.finishTime === null;
  if (!state.cars.some((c) => !c.isBot && c.finishTime !== null) || !state.cars.some(open)) return;
  const s = structuredClone(state), limit = Math.min(...state.cars.map((c) => c.finishTime ?? Infinity)) + FINISH_TIMEOUT;
  while (s.time < limit && s.cars.some(open)) { s.phase = 'racing'; stepRace(s, new Map()); } // laps count only while racing
  state.cars.forEach((c, i) => { const e = s.cars[i]!; if (open(c) && e.finishTime !== null) { c.finishTime = e.finishTime; c.lapTimes = e.lapTimes; c.lap = e.lap; } });
  updatePlaces(state.cars);
}

function updatePlaces(cars: CarState[]): void {
  const order = [...cars].sort((a, b) => {
    if (a.finishTime !== null || b.finishTime !== null) {
      return (a.finishTime ?? Infinity) - (b.finishTime ?? Infinity) || a.id - b.id;
    }
    return raceDistance(b) - raceDistance(a) || a.id - b.id;
  });
  order.forEach((c, i) => { c.place = i + 1; });
}

function isOver(state: RaceState): boolean {
  if (state.time > MAX_RACE_TIME) return true;
  const humans = state.cars.filter((c) => !c.isBot);
  if ((humans.length ? humans : state.cars).every((c) => c.finishTime !== null)) return true;
  let first = Infinity;
  for (const c of state.cars) if (c.finishTime !== null) first = Math.min(first, c.finishTime);
  return state.time > first + FINISH_TIMEOUT;
}
