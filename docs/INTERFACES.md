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

## src/shared/sim, additions
- `raceDistance(car)`: laps driven as a real number, for gaps in the HUD. `COUNTDOWN` = 3 s
- `TrackSample.barrierL/barrierR`: distance from the centre line to the barrier per side (narrower at bridges)
- `TrackGeometry.groundHeight(t, offset)` includes ramps; `rampRise(radius, along)` is the ramp profile: it rises along
  the driving direction from `t - radius` to `t + radius`, then drops
- Cars of `createRace` are `SimCar` with extra fields useful for effects: `nitroOn`, `boost`, `slick`, `wet`, `wrongWay` (s), `ghost` (s, after a reset)

## src/client/net/client.ts (peer to peer, no server)
The host's browser runs the room (`src/shared/room/room.ts`); host and guests use the same `NetClient`.
- `NetClient.host(profile, cfg?): Promise<NetClient>` opens a room, `NetClient.join(code, profile, cfg?): Promise<NetClient>` joins one.
  `profile = { name, specId, color }`. Both reject with `NetError`, `kind`: `'no-room' | 'full' | 'racing' | 'version' | 'broker-unreachable' | 'peer-unreachable' | 'timeout'`;
  `message` is German and can be shown.
- `code`, `isHost`, `id`, `rtt` (ms), `paused`, `connected` and `room` (latest `RoomInfo` or null) are readonly
- `send(msg: ClientMsg)`; `settings` and `start` only work for the host
- `on(type, cb): () => void` for every `ServerMsg` type plus `'close'` with `{ reason, message }`,
  `reason`: `'host-left' | 'connection-lost' | 'kicked' | 'replaced'`; `message` is German
- `disconnect()` leaves without a `'close'` event. When the host does it, the room ends for everybody (no host migration)
- Resolution of `host`/`join` comes after the first `room` message, so `client.room` is set. Register handlers for `raceStart`
  right after the `await`, in the same task: a guest who rejoins gets `raceStart` immediately afterwards
- `raceStart` also arrives when rejoining a running race. A guest who drops is driven by a bot and takes over again after
  `join` with the same code in the same tab (token in sessionStorage)
- `pause` `{ paused }`: the host's page is hidden or does not answer; the race stands still on all devices. `NetRace` handles it, the UI only shows it
- `raceEnd` returns everybody to the lobby state; `room.racing` is false then and the host may `start` again
- `class NetRace { constructor(client, setup); update(dtSeconds, input): void; readonly view: RaceState; dispose() }` prediction for the
  own car, interpolation for the others. `view` is always the same object. Call `dispose()` when leaving the race
- `src/client/net/config.ts`: `netConfigFromUrl(search)` reads `?broker=http://127.0.0.1:9000/teer&ice=none`; `cfg` defaults to it
