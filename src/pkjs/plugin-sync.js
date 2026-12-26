// Keeps the plugin's copy of the config in step with ours.
//
// A plugin can't call Pebble.getAccountToken, so it can't decrypt the config we
// store. It keeps its own copy in Pebble.secureStorage, which only it can read.
// To hand the config over, we leave it in the shared localStorage encrypted
// under a one-time key and pass that key as an action argument. The secrets
// never go in the arguments themselves: the Pebble app logs those.
//
// The encrypted config in localStorage stays the original; the plugin's copy is
// only ever overwritten or erased from here.

var aes = require('./aes');
var crypto = require('./crypto');

var HANDOFF_KEY = 'plugin_handoff';
// What the plugin was last given: a keyed fingerprint of the config, or
// 'cleared'. Only written on success, so a failed sync is retried next launch.
var SYNCED_KEY = 'plugin_synced';
var ACTION = 'sync_credentials';
var CLEARED = 'cleared';

var latest = 0;

// cfg: the config to hand over, or null to erase the plugin's copy.
// secretKey: 16 bytes known only to pkjs. Keys the stored fingerprint and the
// one-time key; neither reveals it.
function sync(appUuid, cfg, secretKey) {
  // Pebble app versions without plugins.
  if (typeof Pebble.invokeAction !== 'function') { return; }

  var mark = cfg
    ? aes.bytesToHex(aes.aesCmac(secretKey, crypto.strToBytes(JSON.stringify(cfg))))
    : CLEARED;
  if (localStorage.getItem(SYNCED_KEY) === mark) { return; }
  localStorage.removeItem(SYNCED_KEY);

  var id = ++latest;
  // Some phones' JavaScript has no secure random source, so don't rely on
  // randomBytes alone: without secretKey the result can't be predicted.
  var key = aes.aesCmac(secretKey, crypto.randomBytes(32));
  localStorage.setItem(HANDOFF_KEY, crypto.encryptJSON({ cfg: cfg }, key));

  function finish(result) {
    if (id !== latest) { return; } // a newer sync owns the handoff now
    localStorage.removeItem(HANDOFF_KEY);
    if (result && result.ok) {
      localStorage.setItem(SYNCED_KEY, mark);
    } else {
      console.log('Plugin sync failed: ' + ((result && result.code) || 'UNKNOWN'));
    }
  }

  try {
    Pebble.invokeAction({
      plugin: appUuid, action: ACTION, args: { key: aes.bytesToHex(key) }
    }).then(finish, finish);
  } catch (e) {
    finish(e);
  }
}

module.exports = {
  HANDOFF_KEY: HANDOFF_KEY,
  ACTION: ACTION,
  sync: sync
};
