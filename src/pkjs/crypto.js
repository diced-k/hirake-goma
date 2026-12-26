// At-rest encryption for the stored config (API key + lock secrets).
//
// AES-128-CTR for confidentiality + AES-CMAC tag for integrity/auth
// (encrypt-then-MAC), all on top of the shared aes.js primitives. The key is
// derived from the Pebble account token (always) plus an optional user PIN:
//
//   key = AES-CMAC(STATIC_KEY, utf8(accountToken + '|' + pin))
//
// - PIN off: the key depends only on the account token, so decryption is
//   transparent (no user action). A raw localStorage / backup dump only yields
//   ciphertext, since the account token is not stored in our localStorage.
// - PIN on: the key also depends on the PIN, which is never stored. The blob
//   cannot be decrypted without the PIN being entered.
//
// This is defense-in-depth: it does NOT protect against an attacker who can run
// code as the app on a compromised device (they can recompute the key). Only
// the PIN mode resists that, and only while the PIN is unknown to the attacker.

var aes = require('./aes');

// App-wide constant. Not a secret on its own; it just domain-separates the KDF.
var STATIC_KEY = aes.hexToBytes('7f3a9c1e5b8d4602af13e7c5d9024681');

function strToBytes(s) {
  var bytes = [];
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) {
      bytes.push(c);
    } else if (c < 0x800) {
      bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c < 0xd800 || c >= 0xe000) {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else {
      i++;
      var c2 = s.charCodeAt(i);
      var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
      bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
                 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
  }
  return bytes;
}

function bytesToStr(bytes) {
  var s = '';
  var i = 0;
  while (i < bytes.length) {
    var c = bytes[i++];
    if (c < 0x80) {
      s += String.fromCharCode(c);
    } else if (c < 0xe0) {
      s += String.fromCharCode(((c & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if (c < 0xf0) {
      s += String.fromCharCode(((c & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) |
                               (bytes[i++] & 0x3f));
    } else {
      var cp = ((c & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) |
               ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
      cp -= 0x10000;
      s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return s;
}

function randomBytes(n) {
  var b = new Array(n);
  var webCrypto = (typeof globalThis !== 'undefined') && globalThis.crypto;
  if (webCrypto && webCrypto.getRandomValues) {
    var random = webCrypto.getRandomValues(new Uint8Array(n));
    for (var j = 0; j < n; j++) { b[j] = random[j]; }
    return b;
  }
  for (var i = 0; i < n; i++) {
    b[i] = Math.floor(Math.random() * 256) & 0xff;
  }
  return b;
}

function ctrCrypt(keyBytes, nonce, dataBytes) {
  var w = aes.expandKey(keyBytes);
  var out = new Array(dataBytes.length);
  var counter = nonce.slice(0);
  for (var off = 0; off < dataBytes.length; off += 16) {
    var ks = aes.encryptBlock(counter, w);
    for (var j = 0; j < 16 && off + j < dataBytes.length; j++) {
      out[off + j] = dataBytes[off + j] ^ ks[j];
    }
    for (var k = 15; k >= 0; k--) {
      counter[k] = (counter[k] + 1) & 0xff;
      if (counter[k] !== 0) { break; }
    }
  }
  return out;
}

// key = AES-CMAC(STATIC_KEY, utf8(accountToken + '|' + pin)). Returns 16 bytes.
function deriveKey(accountToken, pin) {
  var material = strToBytes(String(accountToken || '') + '|' + String(pin || ''));
  return aes.aesCmac(STATIC_KEY, material);
}

// Returns a hex string: nonce(16) || ciphertext || tag(16).
function encryptJSON(obj, keyBytes) {
  var plain = strToBytes(JSON.stringify(obj));
  var nonce = randomBytes(16);
  var ct = ctrCrypt(keyBytes, nonce, plain);
  var tag = aes.aesCmac(keyBytes, nonce.concat(ct));
  return aes.bytesToHex(nonce.concat(ct).concat(tag));
}

// Returns the parsed object, or null if the tag fails (wrong key / tampering)
// or the blob is malformed.
function decryptJSON(hex, keyBytes) {
  try {
    var all = aes.hexToBytes(hex);
    if (all.length < 32) { return null; }
    var nonce = all.slice(0, 16);
    var tag = all.slice(all.length - 16);
    var ct = all.slice(16, all.length - 16);

    var expect = aes.aesCmac(keyBytes, nonce.concat(ct));
    var diff = 0;
    for (var i = 0; i < 16; i++) { diff |= (tag[i] ^ expect[i]); }
    if (diff !== 0) { return null; }

    return JSON.parse(bytesToStr(ctrCrypt(keyBytes, nonce, ct)));
  } catch (e) {
    return null;
  }
}

module.exports = {
  strToBytes: strToBytes,
  randomBytes: randomBytes,
  deriveKey: deriveKey,
  encryptJSON: encryptJSON,
  decryptJSON: decryptJSON
};
