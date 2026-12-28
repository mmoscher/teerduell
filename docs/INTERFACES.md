# Modulschnittstellen (verbindlich)

Types: `src/shared/types.ts`. Imports without file extension.

## src/shared/content/index.ts
- `TRACKS: TrackDef[]` (18), `CARS: CarSpec[]`, `CUPS: { id: string; name: string; trackIds: string[] }[]`
- `getTrack(id)`, `getCar(id)`: throw on unknown id

## src/shared/sim/track.ts
- `class TrackGeometry { constructor(def: TrackDef); readonly def; readonly length: number; readonly samples: TrackSample[] }`
- `TrackSample = { x, y, h, heading, width, surface, dist, curvature }`, spaced about 2 m, closed loop (last sample is not a repeat of the first)
- `at(t: number): TrackSample` interpolated at lap fraction (wraps)
- `locate(x, y, h?, hintT?): { t, offset, onRoad, sample }` nearest centre-line point; `offset` left positive; `h`/`hintT` disambiguate bridges
- `startPose(slot: number): { x, y, h, heading }` 2-wide grid behind the line (t = 0)
- `getGeometry(trackId): TrackGeometry` cached

## src/shared/sim/race.ts
- `createRace(setup: RaceSetup): RaceState`
- `stepRace(state: RaceState, inputs: ReadonlyMap<number, CarInput>): void` advances exactly one tick in place; bots drive themselves
- `stepCar(car: CarState, input: CarInput, state: RaceState): void` one car, for client prediction
- State is plain JSON; all randomness derives from seed/tick/car id. `RaceState` may gain fields, never lose them.

## src/client/net/client.ts
- `class NetClient` : `connect(url, profile): Promise<void>`, `send(msg: ClientMsg)`, `on(type, cb): () => void` for ServerMsg types plus `'close'`, `disconnect()`, `id`, `rtt`
- `class NetRace { constructor(client, setup); update(dtSeconds, input): void; readonly view: RaceState }` prediction for the own car, interpolation for the others
