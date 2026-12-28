import { DT, NO_INPUT, TICK_RATE, type CarInput, type CarState, type RaceSetup, type RaceState } from '../types';
import { getCar } from '../content';
import { botInput } from './ai';
import { CHECKPOINTS, collideCars, COUNTDOWN, raceDistance, stepCar, type SimCar } from './physics';
import { findTrack, getGeometry } from './track';

export { CHECKPOINTS, COUNTDOWN, raceDistance, stepCar, type SimCar } from './physics';
export { botInput } from './ai';

/** Seconds the others get after the first car has finished. */
export const FINISH_TIMEOUT = 45;
/** Hard limit so that an abandoned race always ends. */
export const MAX_RACE_TIME = 20 * 60;

/** What createRace returns; the extra fields travel with snapshots. */
export interface SimState extends RaceState { seed: number; cars: SimCar[] }

export function createRace(setup: RaceSetup): SimState {
  const geom = getGeometry(setup.trackId);
  const cars = setup.drivers.map((d, slot): SimCar => {
    getCar(d.specId); // throws on unknown cars
    const pose = geom.startPose(slot);
    const loc = geom.locate(pose.x, pose.y, pose.h);
    return {
      ...d, ...pose, vx: 0, vy: 0, vh: 0, nitro: 0.5, damage: 0,
      lap: -1, progress: loc.t, checkpoint: CHECKPOINTS - 1, place: slot + 1,
      lapTimes: [], lapStart: 0, finishTime: null,
      drifting: false, airborne: false, surface: loc.sample.surface, lastInputSeq: 0,
      steer: 0, yaw: 0, slick: 0, boost: 0, wet: false, nitroOn: false, wrongWay: 0, stuck: 0, ghost: 0, pace: 1,
    };
  });
  return {
    tick: 0, phase: 'countdown', time: -COUNTDOWN, trackId: setup.trackId,
    laps: Math.max(1, Math.floor(setup.laps ?? findTrack(setup.trackId).laps)), seed: setup.seed | 0, cars,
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
  // Decide first, then move, so that the order of cars does not matter to the bots.
  const controls = cars.map((c) => controlsFor(state, c, inputs.get(c.id)));
  cars.forEach((c, i) => stepCar(c, controls[i]!, state));
  collideCars(cars);
  updatePlaces(cars);
  if (state.phase === 'racing' && isOver(state)) state.phase = 'finished';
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
