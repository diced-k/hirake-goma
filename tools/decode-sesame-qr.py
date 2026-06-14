#!/usr/bin/env python3
"""Decode a SESAME share-key QR string into its secret key, locally.

The SESAME app can export a device key as a QR code:
    Settings > Share this Sesame's key > Owner key
The QR text looks like:
    ssm://UI?t=sk&sk=<base64>&l=0&n=<name>
The `sk` value is base64; the first 16 bytes of the decoded blob are the device
secret key (32 hex chars) used to sign Web API control requests.

This runs entirely on your machine, so the secret never leaves it (unlike
pasting the QR into an online reader).

Usage:
    python3 tools/decode-sesame-qr.py 'ssm://UI?t=sk&sk=....&n=Front%20Door'
    python3 tools/decode-sesame-qr.py '<just the sk base64 value>'
"""

import base64
import sys
from urllib.parse import parse_qs, unquote


def b64decode_loose(s):
    s = s.strip()
    pad = "=" * (-len(s) % 4)
    for decoder in (base64.urlsafe_b64decode, base64.b64decode):
        try:
            return decoder(s + pad)
        except Exception:
            continue
    sys.exit("Could not base64-decode the sk value.")


def main():
    if len(sys.argv) < 2:
        sys.exit("Usage: decode-sesame-qr.py '<QR string or sk value>'")

    arg = sys.argv[1].strip()
    name = None
    if "sk=" in arg:
        query = arg.split("?", 1)[-1]
        params = parse_qs(query)
        sk = (params.get("sk") or [None])[0]
        name = (params.get("n") or [None])[0]
        if name:
            name = unquote(name)
    else:
        sk = arg

    if not sk:
        sys.exit("No 'sk' value found in input.")

    blob = b64decode_loose(unquote(sk))
    if len(blob) < 16:
        sys.exit(f"Decoded blob is only {len(blob)} bytes; this may not be a key QR.")

    print(f"Secret Key : {blob[:16].hex()}")
    if name:
        print(f"Name       : {name}")
    print(f"(decoded {len(blob)} bytes total: {blob.hex()})")


if __name__ == "__main__":
    main()
