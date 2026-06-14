// SESAME (Candy House) Web API client for PebbleKit JS.
//
// The control endpoint requires a per-request signature computed as
// AES-CMAC(secretKey, message) where `message` is bytes [1..3] of the current
// Unix timestamp encoded little-endian (i.e. the timestamp with its lowest
// byte dropped). pkjs has no Node crypto / SubtleCrypto, so AES-128 + CMAC are
// implemented here in pure JS (encryption only, which is all CMAC needs).

var API_BASE = 'https://app.candyhouse.co/api/sesame2';

// SESAME command codes.
var CMD = { LOCK: 82, UNLOCK: 83, TOGGLE: 88 };

// --- AES-128 (encrypt only) ----------------------------------------------

var SBOX = [
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
];

var RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];

function xtime(a) {
  a <<= 1;
  if (a & 0x100) { a ^= 0x11b; }
  return a & 0xff;
}

function expandKey(key) {
  var w = key.slice(0); // 16 bytes
  for (var i = 16; i < 176; i += 4) {
    var t = w.slice(i - 4, i);
    if (i % 16 === 0) {
      var tmp = t[0]; t[0] = t[1]; t[1] = t[2]; t[2] = t[3]; t[3] = tmp;
      t[0] = SBOX[t[0]]; t[1] = SBOX[t[1]]; t[2] = SBOX[t[2]]; t[3] = SBOX[t[3]];
      t[0] ^= RCON[(i / 16) - 1];
    }
    w[i]     = w[i - 16] ^ t[0];
    w[i + 1] = w[i - 15] ^ t[1];
    w[i + 2] = w[i - 14] ^ t[2];
    w[i + 3] = w[i - 13] ^ t[3];
  }
  return w;
}

function addRoundKey(s, w, off) {
  for (var i = 0; i < 16; i++) { s[i] ^= w[off + i]; }
}

function subBytes(s) {
  for (var i = 0; i < 16; i++) { s[i] = SBOX[s[i]]; }
}

function shiftRows(s) {
  var t = s.slice(0);
  for (var r = 0; r < 4; r++) {
    for (var c = 0; c < 4; c++) {
      s[r + 4 * c] = t[r + 4 * ((c + r) % 4)];
    }
  }
}

function mixColumns(s) {
  for (var c = 0; c < 4; c++) {
    var i = 4 * c;
    var a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
    s[i]     = xtime(a0) ^ (xtime(a1) ^ a1) ^ a2 ^ a3;
    s[i + 1] = a0 ^ xtime(a1) ^ (xtime(a2) ^ a2) ^ a3;
    s[i + 2] = a0 ^ a1 ^ xtime(a2) ^ (xtime(a3) ^ a3);
    s[i + 3] = (xtime(a0) ^ a0) ^ a1 ^ a2 ^ xtime(a3);
  }
}

function encryptBlock(input, w) {
  var s = input.slice(0, 16);
  addRoundKey(s, w, 0);
  for (var round = 1; round < 10; round++) {
    subBytes(s); shiftRows(s); mixColumns(s); addRoundKey(s, w, round * 16);
  }
  subBytes(s); shiftRows(s); addRoundKey(s, w, 160);
  return s;
}

// --- AES-CMAC -------------------------------------------------------------

function xorBlock(a, b) {
  var r = new Array(16);
  for (var i = 0; i < 16; i++) { r[i] = (a[i] ^ b[i]) & 0xff; }
  return r;
}

function leftShift(b) {
  var r = new Array(16);
  var carry = 0;
  for (var i = 15; i >= 0; i--) {
    r[i] = ((b[i] << 1) | carry) & 0xff;
    carry = (b[i] & 0x80) ? 1 : 0;
  }
  return r;
}

function generateSubkeys(key) {
  var w = expandKey(key);
  var zero = [];
  for (var i = 0; i < 16; i++) { zero.push(0); }
  var L = encryptBlock(zero, w);

  var k1 = leftShift(L);
  if (L[0] & 0x80) { k1[15] ^= 0x87; }
  var k2 = leftShift(k1);
  if (k1[0] & 0x80) { k2[15] ^= 0x87; }
  return { w: w, k1: k1, k2: k2 };
}

function aesCmac(key, message) {
  var sub = generateSubkeys(key);
  var w = sub.w;

  var complete = (message.length > 0) && (message.length % 16 === 0);
  var n = Math.max(1, Math.ceil(message.length / 16));

  var last;
  if (complete) {
    last = xorBlock(message.slice((n - 1) * 16, n * 16), sub.k1);
  } else {
    var rem = message.slice((n - 1) * 16);
    var padded = rem.slice(0);
    padded.push(0x80);
    while (padded.length < 16) { padded.push(0x00); }
    last = xorBlock(padded, sub.k2);
  }

  var x = [];
  for (var z = 0; z < 16; z++) { x.push(0); }
  for (var i = 0; i < n - 1; i++) {
    x = encryptBlock(xorBlock(x, message.slice(i * 16, (i + 1) * 16)), w);
  }
  return encryptBlock(xorBlock(x, last), w);
}

// --- helpers --------------------------------------------------------------

function hexToBytes(hex) {
  var bytes = [];
  for (var i = 0; i < hex.length; i += 2) {
    bytes.push(parseInt(hex.substr(i, 2), 16));
  }
  return bytes;
}

function bytesToHex(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var h = (bytes[i] & 0xff).toString(16);
    if (h.length < 2) { h = '0' + h; }
    out += h;
  }
  return out;
}

function generateSign(secretKeyHex) {
  var ts = Math.floor(Date.now() / 1000);
  // 4-byte little-endian timestamp, drop the lowest byte -> 3-byte message.
  var message = [(ts >> 8) & 0xff, (ts >> 16) & 0xff, (ts >> 24) & 0xff];
  return bytesToHex(aesCmac(hexToBytes(secretKeyHex), message));
}

// --- API ------------------------------------------------------------------

// cfg: { apiKey, deviceUUID, secretKey, historyName(base64) }
function getStatus(cfg, onSuccess, onError) {
  var req = new XMLHttpRequest();
  req.open('GET', API_BASE + '/' + cfg.deviceUUID, true);
  req.setRequestHeader('x-api-key', cfg.apiKey);
  req.onload = function () {
    if (req.status >= 200 && req.status < 300) {
      try {
        onSuccess(JSON.parse(req.responseText));
      } catch (e) {
        onError('Bad response');
      }
    } else {
      onError('HTTP ' + req.status);
    }
  };
  req.onerror = function () { onError('Network'); };
  req.send();
}

function sendCommand(cfg, cmd, onSuccess, onError) {
  var body = JSON.stringify({
    cmd: cmd,
    history: cfg.historyName || 'UGViYmxl', // base64("Pebble")
    sign: generateSign(cfg.secretKey)
  });
  var req = new XMLHttpRequest();
  req.open('POST', API_BASE + '/' + cfg.deviceUUID + '/cmd', true);
  req.setRequestHeader('x-api-key', cfg.apiKey);
  req.setRequestHeader('Content-Type', 'application/json');
  req.onload = function () {
    if (req.status >= 200 && req.status < 300) {
      onSuccess();
    } else {
      onError('HTTP ' + req.status);
    }
  };
  req.onerror = function () { onError('Network'); };
  req.send(body);
}

module.exports = {
  CMD: CMD,
  getStatus: getStatus,
  sendCommand: sendCommand,
  // exported for unit testing
  aesCmac: aesCmac,
  generateSign: generateSign,
  hexToBytes: hexToBytes,
  bytesToHex: bytesToHex
};
