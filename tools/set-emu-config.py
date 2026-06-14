#!/usr/bin/env python3
"""Inject SESAME credentials straight into the Pebble emulator's localStorage.

Use this when the Clay settings page (`pebble emu-app-config`) is blocked by the
browser's local-network protection. It writes the same keys the app's pkjs reads
(`apiKey`, `locks`) into pypkjs's dbm store, so the emulator picks them up on the
next launch.

Credentials are read from a local JSON file (default: emu-config.local.json,
which is gitignored) so they never end up in shell history or the repo.

Usage:
    python3 tools/set-emu-config.py                 # basalt, emu-config.local.json
    python3 tools/set-emu-config.py --platform emery
    python3 tools/set-emu-config.py --file my.json

IMPORTANT: a running emulator keeps localStorage in memory and will clobber
this file on exit, so stop it first:
    pebble kill
    python3 tools/set-emu-config.py
    pebble install --emulator basalt   # fresh launch re-reads + encrypts storage
"""

import argparse
import dbm.dumb
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def app_uuid():
    with open(os.path.join(ROOT, "package.json")) as f:
        return json.load(f)["pebble"]["uuid"]


def localstorage_dir(platform):
    base = os.path.expanduser("~/Library/Application Support/Pebble SDK")
    # Pick the newest SDK version directory that has this platform.
    candidates = sorted(glob.glob(os.path.join(base, "*", platform, "localstorage")))
    if not candidates:
        # Fall back to a version dir even if localstorage doesn't exist yet.
        vers = sorted(glob.glob(os.path.join(base, "*", platform)))
        if not vers:
            sys.exit(
                "Could not find a Pebble SDK localstorage dir for platform "
                f"'{platform}'. Has the emulator run at least once?"
            )
        path = os.path.join(vers[-1], "localstorage")
        os.makedirs(path, exist_ok=True)
        return path
    return candidates[-1]


def load_config(path):
    if not os.path.exists(path):
        sys.exit(
            f"Config file not found: {path}\n"
            "Copy emu-config.local.example.json to emu-config.local.json and "
            "fill in your real credentials."
        )
    with open(path) as f:
        cfg = json.load(f)

    api_key = (cfg.get("apiKey") or "").strip()
    locks = []
    for i, lock in enumerate(cfg.get("locks", [])):
        uuid = (lock.get("uuid") or "").strip()
        secret = (lock.get("secret") or "").strip()
        if not uuid or not secret:
            continue
        locks.append({
            "name": (lock.get("name") or f"Lock {i + 1}").strip(),
            "uuid": uuid,
            "secret": secret,
        })
    if not api_key:
        sys.exit("apiKey is empty in the config file.")
    if not locks:
        sys.exit("No usable locks (each needs uuid and secret) in the config file.")
    return api_key, locks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--platform", default="basalt",
                        help="emulator platform (default: basalt)")
    parser.add_argument("--file", default=os.path.join(ROOT, "emu-config.local.json"),
                        help="credentials JSON file")
    args = parser.parse_args()

    api_key, locks = load_config(args.file)
    uuid = app_uuid()
    store_path = os.path.join(localstorage_dir(args.platform), uuid)

    db = dbm.dumb.open(store_path, "c")
    try:
        db["apiKey"] = api_key
        db["locks"] = json.dumps(locks)
        # Drop any existing encrypted blob / Clay cache so pkjs re-migrates this
        # plaintext into a fresh encrypted store on next launch.
        for stale in ("cfg_enc", "clay-settings"):
            if stale in db:
                del db[stale]
    finally:
        db.close()

    names = ", ".join(lock["name"] for lock in locks)
    print(f"Wrote {len(locks)} lock(s) [{names}] for {args.platform} emulator.")
    print(f"  store: {store_path}")
    print(f"Now launch fresh:  pebble kill; pebble install --emulator {args.platform}")


if __name__ == "__main__":
    main()
