var Clay = require('@rebble/clay');
var clayConfig = require('./config');
var sesame = require('./sesame');
var crypto = require('./crypto');
var pluginSync = require('./plugin-sync');

var APP_UUID = require('../../package.json').pebble.uuid;

var MAX_LOCKS = 5;

// Commands sent watch -> phone (must match the #defines in hirake-goma.c).
var CMD_STATUS = 0;
var CMD_LOCK = 1;
var CMD_UNLOCK = 2;
var CMD_TOGGLE = 3;
var CMD_LIST = 4;

// Lock states sent phone -> watch.
var ST_UNKNOWN = 0;
var ST_LOCKED = 1;
var ST_UNLOCKED = 2;
var ST_MOVING = 3;

// Persistent keys: an encrypted+authenticated blob holding
// { apiKey, locks: [{name,uuid,secret}] }, and a non-sensitive flag recording
// whether a PIN is required (the PIN itself is never stored).
var STORE_KEY = 'cfg_enc';
var PIN_FLAG_KEY = 'pin_required';
// Non-sensitive display setting: padlock icons in the watch's lock list.
// Absent means on (the default).
var LIST_ICONS_KEY = 'list_icons';

// Runtime-only state; never persisted in plaintext.
var state = {
  accountToken: null,
  pin: '',        // empty unless PIN mode is active (Phase B)
  cfg: null       // decrypted config cache for this session
};

// --- Validation (runs inside the config page) -----------------------------

// Self-contained: Clay stringifies and injects this. API key + Lock 1 are
// always required; locks 2-5 are all-or-nothing.
function customClay() {
  var clayConfig = this;
  clayConfig.on(clayConfig.EVENTS.AFTER_BUILD, function () {
    var MAX_LOCKS = 5;

    function item(key) { return clayConfig.getItemByMessageKey(key); }
    function valueOf(it) { return it ? String(it.get() || '').trim() : ''; }
    function setRequired(it, req) {
      if (it) { it.$manipulatorTarget.set('@required', req ? 'required' : null); }
    }

    setRequired(item('apiKey'), true);
    ['name0', 'uuid0', 'secret0'].forEach(function (k) {
      setRequired(item(k), true);
    });

    function refreshSlot(i) {
      var keys = ['name' + i, 'uuid' + i, 'secret' + i];
      var anyFilled = keys.some(function (k) { return valueOf(item(k)) !== ''; });
      keys.forEach(function (k) { setRequired(item(k), anyFilled); });
    }

    for (var i = 1; i < MAX_LOCKS; i++) {
      (function (slot) {
        ['name' + slot, 'uuid' + slot, 'secret' + slot].forEach(function (k) {
          var it = item(k);
          if (it) { it.on('change', function () { refreshSlot(slot); }); }
        });
        refreshSlot(slot);
      })(i);
    }

    // The PIN field + its help text are only shown (and required) while the
    // "Require PIN" toggle is on. Visibility and required-ness are flipped
    // together so a hidden field is never also required (which would silently
    // block submit).
    function setVisible(it, vis) {
      if (it && it.$element) { it.$element.set('$display', vis ? '' : 'none'); }
    }
    function refreshPin() {
      var toggle = item('pinRequired');
      var on = !!(toggle && toggle.get());
      setVisible(item('pin'), on);
      setVisible(clayConfig.getItemById('pinHelp'), on);
      setRequired(item('pin'), on);
    }
    var pinToggle = item('pinRequired');
    if (pinToggle) { pinToggle.on('change', refreshPin); }
    refreshPin();

    // Explain an empty form when saved settings exist but can't be decrypted.
    var userData = (clayConfig.meta && clayConfig.meta.userData) || {};
    setVisible(clayConfig.getItemById('resetNotice'), !!userData.unreadable);

    // Make the SESAME Biz URL tappable where the Pebble app offers openUrl, which
    // opens the phone's browser and leaves this page (and its input) in place.
    var bizUrl = document.getElementById('bizUrl');
    var pebble = window.Pebble;
    if (bizUrl && pebble && typeof pebble.openUrl === 'function') {
      bizUrl.setAttribute('role', 'link');
      bizUrl.style.textDecoration = 'underline';
      bizUrl.style.color = '#ff8a50';
      bizUrl.style.cursor = 'pointer';
      bizUrl.addEventListener('click', function () {
        pebble.openUrl(bizUrl.textContent).catch(function () {});
      });
    }

    // Mask the API key and each secret (type=password) unless the "Show" toggle
    // next to that field is on.
    function bindMask(fieldKey, toggleKey) {
      var field = item(fieldKey);
      var toggle = item(toggleKey);
      if (!field || !toggle) { return; }
      function apply() {
        field.$manipulatorTarget.set('@type', toggle.get() ? 'text' : 'password');
      }
      toggle.on('change', apply);
      apply();
    }
    bindMask('apiKey', 'showApiKey');
    for (var s = 0; s < MAX_LOCKS; s++) { bindMask('secret' + s, 'showSecret' + s); }
  });
}

var clay = new Clay(clayConfig, customClay, { autoHandleEvents: false });

// --- Storage --------------------------------------------------------------

function getAccountToken() {
  if (state.accountToken == null) {
    state.accountToken =
      (typeof Pebble !== 'undefined' && Pebble.getAccountToken)
        ? (Pebble.getAccountToken() || '')
        : '';
  }
  return state.accountToken;
}

function currentKey() {
  return crypto.deriveKey(getAccountToken(), state.pin);
}

// Migrate any legacy plaintext (old versions / the emulator injection tool)
// into the encrypted store, then scrub the plaintext.
function migratePlaintext() {
  var pa = localStorage.getItem('apiKey');
  var pl = localStorage.getItem('locks');
  if (pa == null && pl == null) { return null; }
  var cfg = { apiKey: pa || '', locks: [] };
  try { cfg.locks = JSON.parse(pl || '[]'); } catch (e) { cfg.locks = []; }
  return cfg;
}

function scrubPlaintext() {
  localStorage.removeItem('apiKey');
  localStorage.removeItem('locks');
  localStorage.removeItem('clay-settings');
}

// Returns the decrypted config, or null if absent / undecryptable (e.g. wrong
// PIN). Caches in state.cfg for the session.
function loadCfg() {
  if (state.cfg) { return state.cfg; }

  var legacy = migratePlaintext();
  if (legacy) {
    saveCfg(legacy); // encrypts + scrubs
    return state.cfg;
  }

  var blob = localStorage.getItem(STORE_KEY);
  if (!blob) { return null; }
  var cfg = crypto.decryptJSON(blob, currentKey());
  if (cfg) { state.cfg = cfg; }
  return cfg;
}

function saveCfg(cfg) {
  state.cfg = cfg;
  localStorage.setItem(STORE_KEY, crypto.encryptJSON(cfg, currentKey()));
  scrubPlaintext();
}

function getApiKey() {
  var cfg = loadCfg();
  return cfg ? cfg.apiKey : '';
}

function loadLocks() {
  var cfg = loadCfg();
  return cfg ? cfg.locks : [];
}

function listIconsFlag() {
  return localStorage.getItem(LIST_ICONS_KEY) !== '0';
}

function pinRequiredFlag() {
  return localStorage.getItem(PIN_FLAG_KEY) === '1';
}

// Locked = a PIN is required but we can't decrypt yet (no/incorrect session PIN).
function isLocked() {
  return pinRequiredFlag() && loadCfg() === null;
}

// Saved settings exist but can't be decrypted even though no PIN is required:
// the account token changed (different Pebble account, or the app was installed
// another way, e.g. sideloaded over the store version).
function isUnreadable() {
  return !pinRequiredFlag() && loadCfg() === null &&
         !!localStorage.getItem(STORE_KEY);
}

// Try to unlock with a PIN entered on the watch. Returns true on success.
function tryUnlock(pin) {
  state.pin = String(pin || '');
  state.cfg = null;
  if (loadCfg()) { return true; }
  state.pin = '';
  return false;
}

// Give the plugin the current config. It gets none (and drops what it had) while
// a PIN is required, or when we can't read the config ourselves.
function syncPlugin() {
  var cfg = pinRequiredFlag() ? null : loadCfg();
  if (cfg && (!cfg.apiKey || !cfg.locks.length)) { cfg = null; }
  pluginSync.sync(APP_UUID, cfg, currentKey());
}

// --- Watch messaging ------------------------------------------------------

function cfgForLock(lock) {
  return { apiKey: getApiKey(), deviceUUID: lock.uuid, secretKey: lock.secret };
}

function sendToWatch(dict) {
  Pebble.sendAppMessage(dict, function () {}, function (e) {
    console.log('Failed to send to watch: ' + JSON.stringify(e));
  });
}

function sendError(msg) {
  sendToWatch({ ErrorMsg: msg });
}

// The watch keeps at most 31 UTF-8 bytes of each name (NAME_LEN - 1 in
// hirake-goma.c). Cut names to that here, on a character boundary, so five long
// names still fit the watch's 256-byte inbox together with the other values.
var NAME_MAX_BYTES = 31;

function truncateUtf8(str, maxBytes) {
  var out = '';
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    var ch = str.charAt(i);
    var len;
    if (c < 0x80) { len = 1; }
    else if (c < 0x800) { len = 2; }
    else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
      ch = str.substr(i, 2); len = 4; i++; // surrogate pair
    } else { len = 3; }
    if (bytes + len > maxBytes) { break; }
    out += ch;
    bytes += len;
  }
  return out;
}

function sendLockList() {
  var locks = loadLocks();
  var names = locks.map(function (l, i) {
    return truncateUtf8(String(l.name || ('Lock ' + (i + 1))).replace(/\n/g, ' '), NAME_MAX_BYTES);
  });
  sendToWatch({ LockCount: locks.length, LockNames: names.join('\n'),
                ListIcons: listIconsFlag() ? 1 : 0 });
}

function statusFromResponse(resp) {
  switch (sesame.stateOf(resp)) {
    case 'unlocked': return ST_UNLOCKED;
    case 'locked': return ST_LOCKED;
    case 'moving': return ST_MOVING;
    default: return ST_UNKNOWN;
  }
}

// Fetch every lock's status in parallel and push them to the watch as one
// message, so the lock list can show each lock's state.
// Bumped on every settings save. A status fetch started under an older
// configuration is dropped, since its row indexes may point at other locks now.
var cfgGen = 0;

function refreshAllStatuses() {
  var locks = loadLocks();
  if (!locks.length || !getApiKey()) { return; }
  var gen = cfgGen;

  var statuses = [];
  var batteries = [];
  var remaining = locks.length;
  locks.forEach(function (lock, i) {
    statuses[i] = ST_UNKNOWN;
    batteries[i] = 255; // 255 = unknown
    sesame.getStatus(cfgForLock(lock), function (resp) {
      statuses[i] = statusFromResponse(resp);
      if (typeof resp.batteryPercentage === 'number') {
        batteries[i] = Math.max(0, Math.min(100, resp.batteryPercentage));
      }
      if (--remaining === 0 && gen === cfgGen) {
        sendToWatch({ LockStatuses: statuses, LockBatteries: batteries });
      }
    }, function () {
      if (--remaining === 0 && gen === cfgGen) {
        sendToWatch({ LockStatuses: statuses, LockBatteries: batteries });
      }
    });
  });
}

function refreshStatus(index) {
  var lock = loadLocks()[index];
  if (!lock) { sendError('No such lock'); return; }
  if (!getApiKey()) { sendError('No API key'); return; }
  var cfg = cfgForLock(lock);
  // Settings may be saved while this is in flight; answer only if this row
  // still holds the same lock.
  function sameLock() {
    var now = loadLocks()[index];
    return !!now && now.uuid === lock.uuid;
  }

  sesame.getStatus(cfg, function (resp) {
    if (!sameLock()) { return; }
    var dict = { Status: statusFromResponse(resp), Index: index };
    if (typeof resp.batteryPercentage === 'number') {
      dict.Battery = resp.batteryPercentage;
    }
    sendToWatch(dict);
  }, function (err) {
    if (!sameLock()) { return; }
    // The error may come from credentials the user has since replaced: ask
    // again with the current ones rather than show it.
    var now = cfgForLock(loadLocks()[index]);
    if (now.apiKey !== cfg.apiKey || now.secretKey !== cfg.secretKey) {
      refreshStatus(index);
      return;
    }
    sendError(err);
  });
}

function handleCommand(cmd, index) {
  // While locked, prompt for the PIN instead of acting.
  if (isLocked()) { sendToWatch({ PinRequired: 1 }); return; }

  if (cmd === CMD_LIST) { sendLockList(); refreshAllStatuses(); return; }

  var lock = loadLocks()[index];
  if (!lock) { sendError('No such lock'); return; }
  if (!getApiKey()) { sendError('No API key'); return; }

  if (cmd === CMD_STATUS) { refreshStatus(index); return; }

  var sesameCmd;
  if (cmd === CMD_LOCK) { sesameCmd = sesame.CMD.LOCK; }
  else if (cmd === CMD_UNLOCK) { sesameCmd = sesame.CMD.UNLOCK; }
  else { sesameCmd = sesame.CMD.TOGGLE; }

  sesame.sendCommand(cfgForLock(lock), sesameCmd, function () {
    setTimeout(function () { refreshStatus(index); }, 2500);
  }, function (err) {
    sendError(err);
  });
}

// --- Events ---------------------------------------------------------------

Pebble.addEventListener('ready', function () {
  getAccountToken();
  console.log('hirake-goma pkjs ready');
  loadCfg();       // triggers migration if needed
  if (isLocked()) {
    sendToWatch({ PinRequired: 1 });
  } else {
    sendLockList();
    refreshAllStatuses();
  }
  syncPlugin();
});

Pebble.addEventListener('appmessage', function (e) {
  var payload = e.payload || {};

  if (typeof payload.Pin !== 'undefined') {
    if (tryUnlock(payload.Pin)) {
      sendToWatch({ PinResult: 1 });
      sendLockList();
      refreshAllStatuses();
    } else {
      sendToWatch({ PinResult: 0 });
    }
    return;
  }

  if (typeof payload.Command !== 'undefined') {
    var index = (typeof payload.Index !== 'undefined') ? payload.Index : 0;
    handleCommand(payload.Command, index);
  }
});

Pebble.addEventListener('showConfiguration', function () {
  // Prefill the form by briefly exposing the decrypted values to Clay's URL
  // generator, then immediately removing them so nothing is persisted.
  var s = { pinRequired: pinRequiredFlag(), listIcons: listIconsFlag() }; // PIN itself is never prefilled
  var cfg = loadCfg();
  if (cfg) {
    s.apiKey = cfg.apiKey;
    for (var i = 0; i < MAX_LOCKS; i++) {
      var l = cfg.locks[i];
      s['name' + i] = l ? l.name : '';
      s['uuid' + i] = l ? l.uuid : '';
      s['secret' + i] = l ? l.secret : '';
    }
  }
  clay.meta.userData = { unreadable: isUnreadable() };
  localStorage.setItem('clay-settings', JSON.stringify(s));
  var url = clay.generateUrl();
  localStorage.removeItem('clay-settings');
  Pebble.openURL(url);
});

// Persist settings ourselves (autoHandleEvents:false). Parse the response
// directly instead of clay.getSettings(), which would write plaintext to
// localStorage('clay-settings').
Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) { return; }

  // e.response is URL-encoded on some platforms (e.g. the emulator) and plain
  // JSON on others; decode unless it already looks like JSON (matches Clay).
  var resp = e.response;
  resp = resp.match(/^\{/) ? resp : decodeURIComponent(resp);

  var raw;
  try { raw = JSON.parse(resp); } catch (err) { return; }

  function val(key) {
    var v = raw[key];
    if (v && typeof v === 'object') { v = v.value; }
    return (v == null) ? '' : String(v).trim();
  }
  function boolVal(key) {
    var v = raw[key];
    if (v && typeof v === 'object') { v = v.value; }
    return v === true || v === 1 || v === '1' || v === 'true';
  }

  var cfg = { apiKey: val('apiKey'), locks: [] };
  for (var i = 0; i < MAX_LOCKS; i++) {
    var uuid = val('uuid' + i);
    var secret = val('secret' + i);
    if (uuid && secret) {
      cfg.locks.push({ name: val('name' + i) || ('Lock ' + (i + 1)),
                       uuid: uuid, secret: secret });
    }
  }

  // Apply the PIN choice before encrypting (saveCfg uses state.pin).
  var pinOn = boolVal('pinRequired');
  state.pin = pinOn ? val('pin') : '';
  saveCfg(cfg);
  localStorage.setItem(PIN_FLAG_KEY, pinOn ? '1' : '0');
  localStorage.setItem(LIST_ICONS_KEY, boolVal('listIcons') ? '1' : '0');
  cfgGen++;
  syncPlugin();

  sendLockList();
  refreshAllStatuses(); // the list may have changed; fetch fresh states for it
});
