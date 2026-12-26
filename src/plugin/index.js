// Pebble plugin: shares each lock's state with other watchfaces and apps, and
// lets them (and Index) lock a door. There is deliberately no unlock action.
//
// Runs on the phone in its own session, started afresh for every request. Its
// credentials come from pkjs; see ../pkjs/plugin-sync.js. This file is bundled
// with the modules it requires by tools/bundle_plugin.py.

var aes = require('../pkjs/aes');
var crypto = require('../pkjs/crypto');
var sesame = require('../pkjs/sesame');
var pluginSync = require('../pkjs/plugin-sync');

var CFG_KEY = 'cfg';
var PIN_FLAG_KEY = 'pin_required'; // written by pkjs/index.js
var SOURCE = 'home/device';

// Domain-separates instance ids from other uses of AES-CMAC.
var ID_KEY = aes.hexToBytes('3d1f0b7a52c84e96a1d07c35e8b9f264');

// After a lock command, how long to wait before each check that it worked.
var CONFIRM_DELAYS_MS = [2500, 2000, 2000];

function pluginError(code, message) {
  var e = new Error(message);
  e.code = code;
  return e;
}

function fail(respond, e) {
  if (e && e.name === 'NotAllowedError') {
    respond.error('PERMISSION_DENIED', 'Allow Hirake Goma to connect to app.candyhouse.co');
  } else {
    respond.error((e && e.code) || 'UNKNOWN', (e && e.message) || String(e));
  }
}

// Other apps see this instead of the SESAME device UUID.
function instanceIdOf(lock) {
  var mac = aes.aesCmac(ID_KEY, crypto.strToBytes(lock.uuid.toLowerCase()));
  return aes.bytesToHex(mac.slice(0, 8));
}

// The PIN guards every way of operating the locks, and nothing here can ask for
// it, so with a PIN set the plugin holds no credentials at all. pkjs erases them
// when the PIN is turned on; checking the flag too covers a sync that failed.
function pinRequired() {
  return localStorage.getItem(PIN_FLAG_KEY) === '1';
}

async function loadCfg() {
  var stored = await Pebble.secureStorage.getItem(CFG_KEY);
  // Checked after the read, so a PIN turned on meanwhile counts.
  if (pinRequired()) {
    await Pebble.secureStorage.removeItem(CFG_KEY);
    throw pluginError('AUTH_REQUIRED', 'Not available while Hirake Goma requires a PIN');
  }
  if (!stored) {
    throw pluginError('AUTH_REQUIRED', 'Set up Hirake Goma, then open it once on the watch');
  }
  return JSON.parse(stored);
}

async function request(cfg, lock, path, options) {
  options = options || {};
  options.headers = { 'x-api-key': cfg.apiKey };
  if (options.body) { options.headers['Content-Type'] = 'application/json'; }
  var res = await fetch(sesame.API_BASE + '/' + lock.uuid + path, options);
  if (!res.ok) { throw pluginError('UNKNOWN', 'SESAME API: HTTP ' + res.status); }
  return res;
}

async function getStatus(cfg, lock) {
  return (await request(cfg, lock, '')).json();
}

// --- Source ---------------------------------------------------------------

function percent(value) {
  var v = Math.max(0, Math.min(100, Math.round(value)));
  return { numericValue: { value: v, unit: '%', min: 0, max: 100 }, shortText: { text: v + '%' } };
}

function instanceOf(lock, status) {
  var properties = {
    name: { shortText: { text: lock.name } },
    type: { shortText: { text: 'Lock' } }
  };
  // Left out while moving or unknown, rather than guessing.
  var state = status ? sesame.stateOf(status) : 'unknown';
  if (state === 'locked' || state === 'unlocked') {
    var locked = state === 'locked';
    properties.locked = { boolean: { value: locked }, shortText: { text: locked ? 'Locked' : 'Open' } };
  }
  if (status && typeof status.batteryPercentage === 'number') {
    properties.battery = percent(status.batteryPercentage);
  }
  return { instanceId: instanceIdOf(lock), properties: properties };
}

Pebble.registerSourceHandler(async function (req, respond) {
  try {
    if (req.category + '/' + req.item !== SOURCE) {
      throw pluginError('PLUGIN_UNAVAILABLE', 'No such source');
    }
    var cfg = await loadCfg();
    var locks = req.limit ? cfg.locks.slice(0, req.limit) : cfg.locks;
    var firstError = null;
    var statuses = await Promise.all(locks.map(function (lock) {
      return getStatus(cfg, lock).catch(function (e) {
        firstError = firstError || e;
        return null;
      });
    }));
    // One unreachable lock shouldn't hide the others.
    if (firstError && statuses.every(function (s) { return s === null; })) { throw firstError; }
    respond.data({
      instances: locks.map(function (lock, i) { return instanceOf(lock, statuses[i]); })
    });
  } catch (e) {
    fail(respond, e);
  }
});

// --- Actions --------------------------------------------------------------

// Never guesses between several locks.
function findLock(locks, args) {
  var matches = locks;
  if (args.instanceId) {
    matches = locks.filter(function (l) { return instanceIdOf(l) === args.instanceId; });
  } else if (args.name) {
    var wanted = String(args.name).trim().toLowerCase();
    var names = locks.map(function (l) { return l.name.toLowerCase(); });
    matches = locks.filter(function (l, i) { return names[i] === wanted; });
    if (!matches.length) {
      matches = locks.filter(function (l, i) { return names[i].indexOf(wanted) !== -1; });
    }
  }
  if (matches.length === 1) { return matches[0]; }
  throw pluginError('INVALID_ARGS', (matches.length ? 'Which lock? ' : 'No such lock. Available: ') +
    locks.map(function (l) { return l.name; }).join(', '));
}

function wait(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function lockDoor(args) {
  var cfg = await loadCfg();
  var lock = findLock(cfg.locks, args);
  await request(cfg, lock, '/cmd', {
    method: 'POST',
    body: sesame.commandBody({ secretKey: lock.secret }, sesame.CMD.LOCK)
  });
  for (var i = 0; i < CONFIRM_DELAYS_MS.length; i++) {
    await wait(CONFIRM_DELAYS_MS[i]);
    // The command was accepted, so a failed check isn't a failed action.
    var status = await getStatus(cfg, lock).catch(function () { return null; });
    if (status && sesame.stateOf(status) === 'locked') { return lock.name + ' is locked.'; }
  }
  return 'Asked ' + lock.name + ' to lock, but could not confirm that it did.';
}

async function syncCredentials(args) {
  var blob = localStorage.getItem(pluginSync.HANDOFF_KEY);
  var handoff = blob && crypto.decryptJSON(blob, aes.hexToBytes(String(args.key || '')));
  if (!handoff) { throw pluginError('INVALID_ARGS', 'Nothing to sync'); }
  if (handoff.cfg && !pinRequired()) {
    await Pebble.secureStorage.setItem(CFG_KEY, JSON.stringify(handoff.cfg));
  }
  // Checked again after the write, in case a PIN was turned on meanwhile.
  if (!handoff.cfg || pinRequired()) {
    await Pebble.secureStorage.removeItem(CFG_KEY);
  }
  localStorage.removeItem(pluginSync.HANDOFF_KEY);
  return 'Synced.';
}

Pebble.registerActionHandler(async function (req, respond) {
  try {
    var args = req.args || {};
    var text;
    if (req.action === 'lock') { text = await lockDoor(args); }
    else if (req.action === pluginSync.ACTION) { text = await syncCredentials(args); }
    else { throw pluginError('INVALID_REQUEST', 'Unknown action'); }
    respond.ok({ text: text, refreshed: [SOURCE] });
  } catch (e) {
    fail(respond, e);
  }
});
