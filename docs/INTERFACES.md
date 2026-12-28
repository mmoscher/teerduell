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

## Änderungen Items
`src/shared/types.ts` is unchanged. Additions around it:

Content (`src/shared/content/garage.ts`, also exported by `content/index.ts`)
- `COOLDOWNS: Record<ItemKind, number>` seconds between two uses, for the cooldown ring
  (`(cooldownUntil[slot] - tick) / (COOLDOWNS[kind] * TICK_RATE)`)
- `tunedSpec(spec, parts): CarSpec` driving values with parts, for before/after bars. `grip` may exceed 1. `armour(level)`,
  `nitroTank(level)`: factors for body and nitro
- `cleanLoadout(raw: unknown): Loadout` turns anything into a valid loadout (also for localStorage)

Race
- `createRace` reads `setup.items`, `setup.tuning` (both default true) and `drivers[].loadout`. A missing loadout is the default one; a
  **bot without a loadout gets a fitting one automatically** (track difficulty, average part level of the people, seed), so callers leave it out.
  With `tuning: false` everybody gets stock parts and default gear, with `items: false` all gear slots are null and there are no crates
- `boxPositions(geometry)`: same order as `state.boxes`; a crate is there when `readyAt <= tick`. `h` is the road surface
- `src/shared/sim/items.ts`: `ENTITY_RADIUS`, `TUNING`, `maxAmmo(kind, level)`
- Buttons: `front` is held only for `bolts`; every other gear and `item` act once per press. Nothing happens (and no ammo is lost) during
  the first 3 s, while jammed (gear only), on cooldown, and for rope or radar without a car ahead
- All `...Until` ticks except `cooldownUntil` are set back to 0 when over. Things on the road of kind tar, plate, cone and tyre have `h` = road surface
- During a spin the simulation itself turns `heading` once around in 1 s; during `destroyedUntil` the car stands still at `respawn`
- `SimCar` (what `createRace`, `NetRace.view` and snapshots really contain) also has `protectedUntil` (tick, cannot be hit after a wreck),
  `ghost` (s, no collisions), `hop` (jump by spring), `slowFactor`

Events (`state.events`, deduplicate by `id`)

| kind | car | target | item |
|---|---|---|---|
| pickup | who took the crate | null | the item, or the gear kind that got ammo |
| use | user | car ahead for `rope`, else null | what was used; `bolts` only once per burst |
| hit | who shot | who was hit | weapon; also tar, horn, radar, jammer with `damage` 0 |
| blocked | who shot | who was protected | weapon |
| destroyed | **the wrecked car** | who gets the credit, or null | last weapon that hit |
| respawn | the car that returns | null | - |

Network
- `Profile` has an optional `loadout`; `NetClient` sends it right after the greeting. Later changes: `send({ t: 'profile', loadout })`
- `settings` takes `items` and `tuning`. Loadouts are part of the `raceStart` setup
- New `NetError` kind `'host-gone'`: this tab was in that room before and it no longer exists. Stop retrying then
- `raceEnd` carries the finished table. From then on places, times, laps, hits and wrecks no longer change, neither in later snapshots
  nor in `NetRace.view`; use either
- `NetRace.view.events` keeps every event for about 0.5 s; those of other cars appear together with the delayed picture of these cars.
  Things on the road near the own car are shown in the time of the own car, others in that of the other cars
