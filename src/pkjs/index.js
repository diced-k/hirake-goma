var Clay = require('pebble-clay');
var clayConfig = require('./config');
var sesame = require('./sesame');

var clay = new Clay(clayConfig);

// Commands sent watch -> phone (must match the #defines in hirake-goma.c).
var CMD_STATUS = 0;
var CMD_LOCK = 1;
var CMD_UNLOCK = 2;
var CMD_TOGGLE = 3;

// Lock states sent phone -> watch.
var ST_UNKNOWN = 0;
var ST_LOCKED = 1;
var ST_UNLOCKED = 2;
var ST_MOVING = 3;

function loadConfig() {
  return {
    apiKey: localStorage.getItem('apiKey') || '',
    deviceUUID: localStorage.getItem('deviceUUID') || '',
    secretKey: localStorage.getItem('secretKey') || ''
  };
}

function isConfigured(cfg) {
  return cfg.apiKey && cfg.deviceUUID && cfg.secretKey;
}

function statusFromResponse(resp) {
  // SESAME returns CHSesame2Status: "locked" | "unlocked" | "moved" ...
  var s = (resp && resp.CHSesame2Status) ? resp.CHSesame2Status : '';
  if (s.indexOf('unlocked') === 0) { return ST_UNLOCKED; }
  if (s.indexOf('locked') === 0) { return ST_LOCKED; }
  if (s.indexOf('mov') === 0) { return ST_MOVING; }
  return ST_UNKNOWN;
}

function sendToWatch(dict) {
  Pebble.sendAppMessage(dict, function () {}, function (e) {
    console.log('Failed to send to watch: ' + JSON.stringify(e));
  });
}

function sendError(msg) {
  sendToWatch({ ErrorMsg: msg });
}

function refreshStatus(cfg) {
  sesame.getStatus(cfg, function (resp) {
    var dict = { Status: statusFromResponse(resp) };
    if (typeof resp.batteryPercentage === 'number') {
      dict.Battery = resp.batteryPercentage;
    }
    sendToWatch(dict);
  }, function (err) {
    sendError(err);
  });
}

function handleCommand(cmd) {
  var cfg = loadConfig();
  if (!isConfigured(cfg)) {
    sendError('Not configured');
    return;
  }

  if (cmd === CMD_STATUS) {
    refreshStatus(cfg);
    return;
  }

  var sesameCmd;
  if (cmd === CMD_LOCK) { sesameCmd = sesame.CMD.LOCK; }
  else if (cmd === CMD_UNLOCK) { sesameCmd = sesame.CMD.UNLOCK; }
  else { sesameCmd = sesame.CMD.TOGGLE; }

  sesame.sendCommand(cfg, sesameCmd, function () {
    // The command is async on the lock; poll status shortly after.
    setTimeout(function () { refreshStatus(cfg); }, 2500);
  }, function (err) {
    sendError(err);
  });
}

Pebble.addEventListener('ready', function () {
  console.log('hirake-goma pkjs ready');
});

Pebble.addEventListener('appmessage', function (e) {
  var payload = e.payload || {};
  if (typeof payload.Command !== 'undefined') {
    handleCommand(payload.Command);
  }
});

// Persist Clay settings locally without forwarding secrets to the watch.
Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) { return; }
  var dict = clay.getSettings(e.response, false);
  if (dict.apiKey) { localStorage.setItem('apiKey', dict.apiKey.value); }
  if (dict.deviceUUID) { localStorage.setItem('deviceUUID', dict.deviceUUID.value); }
  if (dict.secretKey) { localStorage.setItem('secretKey', dict.secretKey.value); }
});
