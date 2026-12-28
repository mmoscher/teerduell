# Items, gear, garage, damage: binding spec

Types: `src/shared/types.ts`. Prices, names, ammo, reward: `src/shared/content/garage.ts` (numbers there may be tuned).
Everything is our own design in a road-works theme. Do not reproduce another game's weapon set, names, look, sounds or values.

## Rules
- Crates: `src/shared/sim/items.ts` exports `boxPositions(geometry): { x, y, h }[]`: rows of 3 to 4 crates, 3 to 5 rows per lap, on fairly straight road, away from the start grid, ramps and hazards. They return after about 5 s. A crate gives a single-use item if none is held (own slot and button `item`) and a little ammo for the emptiest gear slot. The draw is deterministic; rope, radar, tyre more likely at the back, tar, horn, service in front.
- Gear: three slots front/rear/special with own buttons, ammo per race and a cooldown; same effects as crate items, stronger with level. Nobody can fire in the first 3 s after the start.
- tar: puddle behind, 20 s, strong slowdown for 1.5 s. cone: straight, one bounce off barriers, spin 1 s. tyre: follows the centre line to the next car ahead, spin, dodgeable by a sharp drift or jump. bolts: held, about 8 per second, slight aim help, range 45 m, tiny slowdown. plate: armed after 0.5 s, lies 25 s, tosses the car up and turns it. horn: 12 m, pushes cars away, destroys nearby cones and tyres. spring: jump over cars, tar and cones, lands inside the barriers. rope: 2.5 s pull to the car ahead within 60 m. radar: cars ahead slowed for 2 s, never crippling. jammer: 25 m, no gear for others for 3 s. service: repairs, 4 s shield that blocks one hit.
- Slow, spin and jam never stack or chain: refresh at most, 2 s immunity after a spin. Driving feel comes first. Finished cars are neither users nor targets.
- Parts per level: engine +2.5 % top speed and +4 % acceleration, tyres +3 % grip, chassis +4 % steering rate, body -12 % damage taken, nitro +12 % capacity and refill.
- `tuning: false`: stock parts and default gear for all. `items: false`: no crates and no gear. Time trial: both off.

## Damage and wrecks
- Damage of a hit = weapon base x level factor x hit quality (direct 1.0 to graze 0.4), reduced by the target's body part and mass. Light: bolts 0.06. Medium: cone 0.26, plate 0.28. Heavy: tyre 0.45. The others deal none. One tuning table.
- Collisions add damage by impact speed, but do not lift it above 0.9 unless somebody hit that car within the last 5 s.
- At 1.0 the car is destroyed: event `destroyed`, wreck for 2 s without input, collisions or targeting. It returns exactly where it was shot, heading along the track, repaired, standing, protected for 2.5 s or until it fires. If that point is off the road, in the air or on the wrong bridge level: nearest road point at the correct height; never inside another car. Lap, progress, checkpoint, ammo and crate item stay. `lastHitBy` within 5 s gets the wreck.
- `hits`: one per hit; bolts count one per five.
- Target: about 1 to 3 wrecks per car and race at most.

## Network
- Host authoritative. Own car: predict only what is safe; stop predicting while destroyed and snap cleanly on respawn. Loadouts travel once in the race setup, never in snapshots. At most 40 entities, snapshots under about 1.4 kB with 8 cars. Peer id prefix `teerduell-v2-`.
- The room validates and clamps everything from peers, loadouts included (kind fits slot, levels in range).
- At race end the host sends the finished final table; all devices show exactly that.
- A rejoin after a lost host that yields no-room is reported as its own kind `host-gone`.

## Client
- Money "Kronkorken": `raceReward` from the final table offline, cup and online; time trial a small fixed amount; starting balance 600. localStorage per device: balance, owned gear with levels, per car parts, mounted gear and colour. Validate on load, tolerate broken or missing data.
- Garage (from main menu, car selection, lobby, results): rotating preview, 5 parts with 4 levels, before/after bars, three gear slots with buy, mount, upgrade, paint. Mounted gear visible on the car. Clear states: affordable, too expensive, owned, mounted, maxed.
- Race: touch buttons Front, Heck, Spezial (icon, ammo, cooldown ring; only if mounted) and the crate item, reachable by the right thumb with nitro, brake and drift, no overlap at 667x375. Front is hold-to-fire and works while steering. Keys: J front, K rear, L special, E crate item; gamepad too; shown in the key help.
- Damage stages: from 0.3 dents, from 0.6 smoke, from 0.85 flames, 1.0 cartoonish explosion and wreck, then a respawn effect and blinking protection. No people, no blood. Feedback scaled by `ItemEvent.damage`: sparks, shake (off for prefers-reduced-motion), haptics, sound. "Zerstört von NAME" with countdown; "NAME zerstört" for the shooter. Results list hits, wrecks and money.
- Toggles "Items und Ausrüstung" and "Tuning" in single race, cup and lobby (host sets, guests see). Help screen explaining gear, crates, parts and money.
- When the host is gone: stop retrying, "Der Gastgeber ist nicht mehr da."

## Changes after the first evening of play
- Scarce ammunition (bolts 20/26/32 instead of 60/80/110) with stronger hits; a crate never draws what the car carries anyway.
- Every car has its own factory gear (`defaultLoadout(specId)`); bolts, cone, tar, plate, spring and horn are free. Old garages are converted once, purchases of now free gear are refunded.
- Buttons carry the weapon's short name; overview during the countdown, card for every crate find.
- Phone steering: tilt (gravity, centred during the countdown, brake and drift on the left), sliding thumb (default) or two buttons; sensitivity in the settings. Full deflection equals what the tyres allow at the present speed (`steerShare`).
