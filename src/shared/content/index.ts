import type { CarSpec, TrackDef } from '../types';
import { CARS } from './cars';
import { TRACKS } from './tracks';

export { CARS, TRACKS };

const CUP_NAMES: [id: string, name: string][] = [
  ['kiesel', 'Kieselstein-Cup'],
  ['funken', 'Funkenflug-Cup'],
  ['raureif', 'Raureif-Cup'],
  ['neon', 'Neonnacht-Cup'],
  ['hitze', 'Hitzewelle-Cup'],
  ['krone', 'Teerkronen-Cup'],
];

export const CUPS: { id: string; name: string; trackIds: string[] }[] = CUP_NAMES.map(([id, name]) => ({
  id, name, trackIds: TRACKS.filter((track) => track.cup === id).map((track) => track.id),
}));

export function getTrack(id: string): TrackDef {
  const track = TRACKS.find((t) => t.id === id);
  if (!track) throw new Error(`Unbekannte Strecke: ${id}`);
  return track;
}

export function getCar(id: string): CarSpec {
  const car = CARS.find((c) => c.id === id);
  if (!car) throw new Error(`Unbekanntes Fahrzeug: ${id}`);
  return car;
}
export * from './garage';
