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

## Testing on the emulator

You can exercise the whole flow (including real SESAME API calls — pkjs runs on
your machine with real network access) in the emulator.

The normal way is the settings page:

```sh
pebble install --emulator basalt
pebble emu-app-config        # enter credentials in the browser, Save
pebble logs --emulator basalt
```

If the browser blocks the Save with a *"local network"* error (Chrome's
Local/Private Network Access protection), either allow it via the address-bar
prompt, open the config URL in Safari/Firefox, or bypass the browser entirely by
injecting credentials directly:

```sh
cp emu-config.local.example.json emu-config.local.json   # then edit with real values
pebble kill                                              # a running emulator would clobber the file
python3 tools/set-emu-config.py                          # writes to pkjs localStorage
pebble install --emulator basalt                         # fresh launch re-reads + encrypts it
```

`emu-config.local.json` holds your real API key / secrets and is gitignored.
The injected plaintext is migrated into the encrypted store (see below) on first
launch and then scrubbed.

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
