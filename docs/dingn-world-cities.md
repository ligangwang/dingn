# Building cities in Dingn World

Use these rules for a new city, a single building or a change to a shared system. Source paths in this guide are relative to `packages/world/` in the city development checkout. Start with `shared/README.md` there. Improve the shared implementation when two cities need the same behavior. Keep geography, artwork, local policy and measured dimensions in city data.

## Set the city’s place and time

Give each city a stable ID, short URL, multiplayer room, safe arrivals and map bounds. Register its station and IANA time zone in `shared/weather-sites.mjs`, solar coordinates and map rotation in `shared/city-time.mjs`, and room in `shared/rooms/places.mjs`. Use the same ID throughout. Add its build to `tools/cities.mjs`.

| City | Public path | Local clock | Weather station |
| --- | --- | --- | --- |
| New York | `/nyc/` | `America/New_York` | KNYC |
| San Francisco | `/sf/` | `America/Los_Angeles` | KSFO |

- **Clock and sun.** In live play, use server UTC and the city’s time zone. Use the shared clock’s room fallback and resync after reconnect or sleep. Derive the sun from UTC, latitude, longitude and map orientation. Keep the digital clock, sunrise, sunset, shadows, streetlights and windows in sync even when the player stands still. Daylight saving changes the clock face while the sun keeps moving.
- **Seasons.** Use the city’s local date, hemisphere and planting calendar. Give trees, lawns, flowers and seasonal fountains local schedules. Use observed temperature for clothing and breath. New York in late December is winter even if a player’s device is in summer. Keep San Francisco’s planting distinct. Cities without a calendar retain their original planting.
- **Weather.** Feed everyone in a city the same station observation and recent history through `shared/drive/city-weather.mjs`. A cold December day can be dry. Let observations drive rain, snow, clouds and fog. Simulate wet pavement, puddles, snow cover, thaw and grip from that history so a late joiner sees the same ground. Mark stale data and leave missing readings unknown.
- **Controls.** Players cannot override live time, light or weather. An authorized recording preset changes only that admin’s view. It preserves city time, seasons and everyone else’s sky. Keep offline lighting and weather presets separate.

## Build from the street up

1. **Map the site.** Start with surveyed roads, footprints, heights and shoreline. Work in metres, with +Y up. Record the local origin, north rotation, sources, licenses and changes. Follow the background Blender workflow in `tools/BLENDER.md` and reuse existing models.
2. **Shape the building.** Match the footprint, height, setbacks, roofline and silhouette from a distance. Up close, match floor spacing, materials, window depth, storefronts, doors, canopies and signs. Reuse the facade, tower and rooftop parts. Give landmarks their own measured profiles. Check lighting and reflections at street level and from above.
3. **Make it playable.** Share one transform across the model, entrances, collision shapes, walkways and cameras. Align curbs, ramps and bridge decks with the roads. Keep openings passable. Connect vehicle lanes, signals, crossings and pedestrian routes. Reuse the shared fleet, people and animations. Local liveries such as yellow taxis belong in city data.
4. **Budget by distance.** Batch repeated details and simplify distant geometry. Stream Rapier contacts around the player and the padded camera view. Keep a safety margin behind the vehicle for reversing. Phones can use a smaller offscreen buffer. Keep reachable obstacles solid and avoid a body for each decorative detail.

## Keep cities social

Use Dingn's sign-in on the globe and in every live city. Keep the city usable while checking and when signed out. The shared [World account control](https://github.com/ligangwang/dingnworld/blob/main/world-site/play/public/cities/account.mjs) shows the sign-in link or game nickname. Register new city IDs in its return list and in `src/lib/world-signin.ts`. Return through a fixed short city URL.

Only `https://world.dingn.com` can request a nickname from `/api/world/session`. A room redeems the one-use proof against its own connection ID. Keep account credentials and private profile fields off the socket. Use server-assigned guest numbers and verified names for player labels and chat. Continue to use the socket ID for routing, contact keys for friendships and the movement slot for vehicles.

Every live city supports multiplayer. Keep character and vehicle IDs stable across cities. Show nearby speech above the speaker within 75 m. Clearly distinguish private messages. Use the existing encrypted channel for direct messages, with the same proximity limit for strangers and no distance limit for mutual friends. Reuse Dingn’s language picker and translations. Keep the HUD brief and feedback unobtrusive.

## Verify before release

- From the root of a configured city development checkout, `node packages/world/tools/cities.mjs all` rebuilds and checks local games and stages multiplayer. A shared change needs checks in both NYC and SF. Exercise SF’s multiplayer promenade and full driving game separately when affected.
- With the local games and rooms staged, run `node packages/world/tools/rooms/play-test.mjs nyc --sun --light`. Repeat with `sf` and with `--weather` in place of `--sun`. Compare two clients in different device time zones. Check a stationary shadow, sunset, local midnight, a season boundary, joining during a storm and reconnecting.
- Walk and drive the changed block on desktop and a phone layout. Check doorway and bridge clearance, red lights, turns, reversal, frame time and collider count. Compare the same view in daylight, at night and after rain.
- Before visiting other dingn.com pages, open [analytics opt-out](https://dingn.com/opt-out) in the same browser profile. Keep development tests local. For an authorized World release, use the `dingnworld` repository’s `assets.yml` workflow. Verify the short URLs, retained versions and unaffected cities. Multiplayer server deployment is separate.
