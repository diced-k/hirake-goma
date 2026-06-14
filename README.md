# hirake-goma

A [Pebble](https://repebble.com) watchapp that controls a
[SESAME](https://jp.candyhouse.co/) (Candy House) smart lock via the SESAME Web
API. Lock, unlock, and toggle your door straight from your wrist.

> 「開けゴマ」 — *hirake goma* ("open sesame").

## How it works

The watch itself cannot make HTTPS requests, so all network traffic goes through
the **PebbleKit JS** layer running on the phone:

```
[watch C app]  --AppMessage-->  [pkjs]  --HTTPS-->  SESAME Web API
```

SESAME's control endpoint requires each request to be signed with
`AES-CMAC(secretKey, timestamp)`. pkjs has no crypto library, so a small pure-JS
AES-128 + CMAC implementation lives in [`src/pkjs/sesame.js`](src/pkjs/sesame.js)
(verified against the RFC 4493 test vectors).

## Controls

| Button        | Action          |
| ------------- | --------------- |
| Up            | Lock            |
| Select        | Toggle          |
| Down          | Unlock          |
| Select (long) | Refresh status  |

## Configuration

Open the app settings (Pebble app → hirake-goma → Settings) and enter your
SESAME credentials:

- **API Key** — your `x-api-key` for the SESAME Web API
- **Device UUID** — the SESAME lock's device UUID
- **Secret Key** — the device secret key (hex)

These are stored only in the phone-side JS (`localStorage`) and are never sent to
the watch (only the lock names are).

> **Lock names:** the watch renders names with its built-in system font, which
> covers basic Latin letters and numbers. Characters from other scripts may not
> display. Names are stored as UTF-8 and truncated on a character boundary, so
> they never render as garbage even when some glyphs are unavailable.

## Build

Requires the [Pebble SDK / `pebble` tool](https://github.com/pebble-dev/pebble-tool).

```sh
pebble build
pebble install --emulator basalt   # or --phone <ip> for a real watch
```

## Layout

```
src/
  c/hirake-goma.c     # watch UI + AppMessage
  pkjs/
    index.js          # message routing, config persistence
    sesame.js         # SESAME Web API client + AES-CMAC signing
    config.js         # Clay settings page
```

## Status

Early scaffold. The control/signing path is implemented and unit-tested; needs
end-to-end testing against a real SESAME device.
