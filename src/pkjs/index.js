var Clay = require('pebble-clay');
var clayConfig = require('./config');
var sesame = require('./sesame');

// Runs inside the config page (this === ClayConfig). Must be self-contained:
// Clay stringifies it and injects it into the page, so it can't reference any
// variables from this module. Enforces required fields the HTML5 `pattern`
// attributes can't: the API key and Lock 1 are mandatory, and each other lock
// slot is all-or-nothing (fill one field -> all three become required).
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
  });
}

// autoHandleEvents:false so Clay doesn't auto-send settings (incl. secrets) to
// the watch on webviewclosed; we handle persistence ourselves below.
var clay = new Clay(clayConfig, customClay, { autoHandleEvents: false });

Pebble.addEventListener('showConfiguration', function () {
  Pebble.openURL(clay.generateUrl());
});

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

function getApiKey() {
  return localStorage.getItem('apiKey') || '';
}

// Returns the configured locks as [{ name, uuid, secret }, ...].
function loadLocks() {
  try {
    return JSON.parse(localStorage.getItem('locks') || '[]');
  } catch (e) {
    return [];
  }
}

// Build the per-request config object the sesame client expects.
function cfgForLock(lock) {
  return {
    apiKey: getApiKey(),
    deviceUUID: lock.uuid,
    secretKey: lock.secret
  };
}

function sendToWatch(dict) {
  Pebble.sendAppMessage(dict, function () {}, function (e) {
    console.log('Failed to send to watch: ' + JSON.stringify(e));
  });
}

function sendError(msg) {
  sendToWatch({ ErrorMsg: msg });
}

function sendLockList() {
  var locks = loadLocks();
  var names = locks.map(function (l, i) {
    return l.name || ('Lock ' + (i + 1));
  });
  sendToWatch({
    LockCount: locks.length,
    LockNames: names.join('\n')
  });
}

function statusFromResponse(resp) {
  // SESAME returns CHSesame2Status: "locked" | "unlocked" | "moved" ...
  var s = (resp && resp.CHSesame2Status) ? resp.CHSesame2Status : '';
  if (s.indexOf('unlocked') === 0) { return ST_UNLOCKED; }
  if (s.indexOf('locked') === 0) { return ST_LOCKED; }
  if (s.indexOf('mov') === 0) { return ST_MOVING; }
  return ST_UNKNOWN;
}

function refreshStatus(index) {
  var locks = loadLocks();
  var lock = locks[index];
  if (!lock) { sendError('No such lock'); return; }
  if (!getApiKey()) { sendError('No API key'); return; }

  sesame.getStatus(cfgForLock(lock), function (resp) {
    var dict = { Status: statusFromResponse(resp), Index: index };
    if (typeof resp.batteryPercentage === 'number') {
      dict.Battery = resp.batteryPercentage;
    }
    sendToWatch(dict);
  }, function (err) {
    sendError(err);
  });
}

function handleCommand(cmd, index) {
  if (cmd === CMD_LIST) {
    sendLockList();
    return;
  }

  var locks = loadLocks();
  var lock = locks[index];
  if (!lock) { sendError('No such lock'); return; }
  if (!getApiKey()) { sendError('No API key'); return; }

  if (cmd === CMD_STATUS) {
    refreshStatus(index);
    return;
  }

  var sesameCmd;
  if (cmd === CMD_LOCK) { sesameCmd = sesame.CMD.LOCK; }
  else if (cmd === CMD_UNLOCK) { sesameCmd = sesame.CMD.UNLOCK; }
  else { sesameCmd = sesame.CMD.TOGGLE; }

  sesame.sendCommand(cfgForLock(lock), sesameCmd, function () {
    // The command is async on the lock; poll status shortly after.
    setTimeout(function () { refreshStatus(index); }, 2500);
  }, function (err) {
    sendError(err);
  });
}

Pebble.addEventListener('ready', function () {
  console.log('hirake-goma pkjs ready');
  sendLockList();
});

Pebble.addEventListener('appmessage', function (e) {
  var payload = e.payload || {};
  if (typeof payload.Command !== 'undefined') {
    var index = (typeof payload.Index !== 'undefined') ? payload.Index : 0;
    handleCommand(payload.Command, index);
  }
});

// Persist Clay settings locally without forwarding secrets to the watch.
Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) { return; }
  var dict = clay.getSettings(e.response, false);

  function val(key) {
    return (dict[key] && dict[key].value != null)
      ? String(dict[key].value).trim()
      : '';
  }

  localStorage.setItem('apiKey', val('apiKey'));

  var locks = [];
  for (var i = 0; i < MAX_LOCKS; i++) {
    var uuid = val('uuid' + i);
    var secret = val('secret' + i);
    if (uuid && secret) {
      locks.push({
        name: val('name' + i) || ('Lock ' + (i + 1)),
        uuid: uuid,
        secret: secret
      });
    }
  }
  localStorage.setItem('locks', JSON.stringify(locks));

  // Push the updated list to the watch right away.
  sendLockList();
});
