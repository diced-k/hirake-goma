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
AES-128 + CMAC implementation lives in [`src/pkjs/aes.js`](src/pkjs/aes.js)
(verified against the RFC 4493 test vectors). The same primitives also encrypt
the stored config — see [Security](#security).

## Controls

Pick a lock from the list, then on its screen:

| Button | Action                     |
| ------ | -------------------------- |
| Up     | Unlock                     |
| Select | Refresh status and battery |
| Down   | Lock                       |

## Plugin

The app includes a [Pebble plugin](https://developer.repebble.com/guides/plugins/),
so other watchfaces and apps (and the Index 01 assistant) can use your locks too.
It needs Pebble mobile app 2.0.0 or later; the watchapp itself does not.

| Kind   | Name          | What it offers                                         |
| ------ | ------------- | ------------------------------------------------------ |
| Source | `home/device` | Each lock's `name`, `type`, `locked` state and `battery` |
| Action | `lock`        | Locks one door, chosen by `instanceId` or `name`         |

- **It cannot unlock.** Unlocking is only possible from the watchapp.
- By default the Pebble app asks you before another app locks a door, or reads your
  locks' state if that app can send data off the phone. The Index assistant is
  part of the Pebble app and is not asked.
- It is **off while *Require PIN* is on**, since nothing there can ask for the PIN.
- After installing or updating, open the watchapp once so the plugin receives
  your settings.

## Configuration

Open the app settings (Pebble app → hirake-goma → Settings) and enter your
SESAME credentials:

- **API Key** — your `x-api-key` for the SESAME Web API
- **Device UUID** — the SESAME lock's device UUID
- **Secret Key** — the device secret key (hex)

These are stored **encrypted** on the phone (never in plaintext) and are never
sent to the watch (only the lock names are). See [Security](#security).

> **Lock names:** the watch renders names with its built-in system font, which
> covers basic Latin letters and numbers. Characters from other scripts may not
> display. Names are stored as UTF-8 and truncated on a character boundary, so
> they never render as garbage even when some glyphs are unavailable.

### Where to get these values

All three are on the official SESAME Biz developer page:

1. Open <https://biz.candyhouse.co/biz/developer> and log in with the same
   account as your SESAME app. Your **API key** is at the top.
2. Under **Demo** (デモ) → **1. Select a device** (デバイスを選択), choose
   **Add from personally registered devices** (個人で登録済のデバイスから追加)
   and pick your lock.
3. Copy the **Device UUID** (デバイスUUID) and **Device secret key**
   (デバイスシークレットキー).
4. Optional: **Operate device** (デバイス操作) under step 2 tests the values.
   This really moves the lock.

If you re-register a lock in the SESAME app, fetch both the UUID and the secret
key again.

> The share-key QR in current SESAME app versions holds only a share token, not
> the secret key, so the key can't be read from the QR itself.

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

## Security

Credentials never leave the phone except to call the official SESAME API, and
they are not stored in plaintext.

- **At rest:** your **API key, device UUIDs, and per-lock secret keys** are
  stored only as an encrypted, authenticated blob (AES-128-CTR + AES-CMAC tag)
  in pkjs `localStorage` — never in plaintext. The key is derived from the
  Pebble account token, so a raw `localStorage` / backup dump yields only
  ciphertext.
- **Plugin copy:** the plugin can't derive that key, so it keeps its own copy in
  `Pebble.secureStorage`, which the phone's keystore encrypts and only the plugin
  can read. The copy is handed over encrypted under a one-time key, updated when
  you save settings, and erased when you turn *Require PIN* on.
- **On the watch:** secrets are never sent to the watch — only the lock names.
- **Optional PIN:** turn on *Require PIN* in settings to mix a 4-digit PIN into
  the encryption key. You then enter the PIN on the watch to unlock the app each
  session; the PIN is never stored. This protects the secrets even on a fully
  compromised device, and stops someone who grabs your watch from opening doors.
- **In transit:** the API key and device UUID are sent to
  `https://app.candyhouse.co` over HTTPS (required by the SESAME Web API). The
  device secret key is **never transmitted** — only an AES-CMAC signature
  derived from it.

**Settings page and the PIN.** The settings page can only be opened from the
phone's Pebble app, not the watch. When *Require PIN* is **off**, opening
settings decrypts and pre-fills your saved values, so the API key and secrets are
visible in the form. When it is **on**, settings open blank while locked, so the
secrets are not shown — turn the PIN on if other people may handle your phone.

**Asked to enter your keys again?** The encryption key depends on the Pebble
account token, and your keys are stored only on the phone, with no copy anywhere
else. The token changes when you sign in to a different Pebble account or install
the app another way (for example, sideloading over the store version). The old
data then can't be decrypted, so the settings page asks you to
[enter the values again](#where-to-get-these-values).

**Forgot your PIN?** Reinstalling the app does **not** help — `localStorage`
survives reinstalls, and the saved config cannot be decrypted without the PIN (by
design). To recover, open the settings page on the phone (it opens even while
locked), turn *Require PIN* off or set a new PIN, re-enter your API key and
locks, and Save. This overwrites the old blob; the previous data is discarded but
no old secret is ever revealed.

Honest limits: without a PIN, at-rest encryption is defense-in-depth — code
running as the app on a rooted/compromised device can recompute the key from the
account token. Only PIN mode resists that, and only while the PIN is unknown to
the attacker. This is inherent to any app that must use a secret on the same
device; pkjs has no hardware-backed keystore.

## Build

Requires the [Pebble SDK / `pebble` tool](https://github.com/pebble-dev/pebble-tool).

```sh
pebble build
pebble install --emulator basalt   # or --phone <ip> for a real watch
npm test                           # plugin and credential sync tests
```

The SDK doesn't resolve `require()` in a plugin script, so the build first bundles
`src/plugin/index.js` into `src/plugin/plugin.gen.js` (gitignored).

## Layout

```
src/
  c/hirake-goma.c     # watch UI: lock menu, control screen, PIN entry
  pkjs/
    index.js          # message routing, encrypted config persistence
    sesame.js         # SESAME Web API client + request signing
    aes.js            # pure-JS AES-128 + AES-CMAC primitives
    crypto.js         # at-rest config encryption (key derivation, CTR, tag)
    config.js         # Clay settings page
    plugin-sync.js    # hands the config to the plugin
  plugin/index.js     # plugin: lock state source and lock action
tools/
  bundle_plugin.py    # bundle the plugin script (run by the build)
  set-emu-config.py   # inject credentials into the emulator (dev only)
  decode-sesame-qr.py # extract a device secret key from an old-format share-key QR (local)
```

## Publish Info

- **Publisher:** Mowken Apps
- **Title:** Hirake Goma
- **Category:** Tools & Utilities
- **Tagline:** Control your SESAME smart lock from your wrist.
- **Description:**

  > Lock, unlock, and check your SESAME (Candy House) smart lock straight from
  > your Pebble. Pick a lock from the menu, then use the action bar buttons —
  > Up to unlock, Down to lock, and the middle button to refresh status and
  > battery. The list shows each lock's state and battery at a glance. Supports
  > multiple locks.
  >
  > Includes a plugin (Pebble mobile app 2.0.0 or later), so other watchfaces and
  > apps can show whether your doors are locked, and lock them with your
  > permission. For safety, the plugin can only lock, not unlock; unlocking works
  > in this app as usual. Unlocking from the plugin is being considered for a
  > future version. The plugin is off while a PIN is required.
  >
  > Your SESAME API key and device secret keys are stored encrypted on your
  > phone, never in plaintext and never sent to the watch. An optional PIN
  > (entered on the watch) can lock the app so a lost watch can't open your door.
  > Requires a SESAME Web API key, plus the device UUID and secret key of each
  > lock. All three are on the SESAME Biz developer page:
  > https://biz.candyhouse.co/biz/developer

- **Source code URL:** `https://github.com/diced-k/hirake-goma`
- **Support email / website:** *(your contact)*

## License

MIT — see [LICENSE](LICENSE).

Not affiliated with or endorsed by CANDY HOUSE, Inc. "SESAME" is a trademark of
its respective owner.
