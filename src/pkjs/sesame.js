// SESAME (Candy House) Web API client for PebbleKit JS.
//
// The control endpoint requires a per-request signature computed as
// AES-CMAC(secretKey, message) where `message` is bytes [1..3] of the current
// Unix timestamp encoded little-endian (i.e. the timestamp with its lowest
// byte dropped). The crypto primitives live in aes.js.

var aes = require('./aes');

var API_BASE = 'https://app.candyhouse.co/api/sesame2';

// SESAME command codes.
var CMD = { LOCK: 82, UNLOCK: 83, TOGGLE: 88 };

function generateSign(secretKeyHex) {
  var ts = Math.floor(Date.now() / 1000);
  // 4-byte little-endian timestamp, drop the lowest byte -> 3-byte message.
  var message = [(ts >> 8) & 0xff, (ts >> 16) & 0xff, (ts >> 24) & 0xff];
  return aes.bytesToHex(aes.aesCmac(aes.hexToBytes(secretKeyHex), message));
}

// The signed JSON body of a control request.
function commandBody(cfg, cmd) {
  return JSON.stringify({
    cmd: cmd,
    history: cfg.historyName || 'UGViYmxl', // base64("Pebble")
    sign: generateSign(cfg.secretKey)
  });
}

// 'locked', 'unlocked', 'moving' or 'unknown', from a status response.
function stateOf(resp) {
  var s = (resp && resp.CHSesame2Status) ? resp.CHSesame2Status : '';
  if (s.indexOf('unlocked') === 0) { return 'unlocked'; }
  if (s.indexOf('locked') === 0) { return 'locked'; }
  if (s.indexOf('mov') === 0) { return 'moving'; }
  return 'unknown';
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
  var body = commandBody(cfg, cmd);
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
  API_BASE: API_BASE,
  commandBody: commandBody,
  stateOf: stateOf,
  CMD: CMD,
  getStatus: getStatus,
  sendCommand: sendCommand,
  generateSign: generateSign
};
