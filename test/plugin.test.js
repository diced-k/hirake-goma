// Runs the bundled plugin and the pkjs side of the credential sync against
// fakes of the Pebble app's APIs. `npm test` builds the bundle first.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'src/plugin/plugin.gen.js'), 'utf8');
const manifest = require('../package.json').pebble;

const CFG = {
  apiKey: 'test-api-key',
  locks: [
    { name: 'Front Door', uuid: '11111111-1111-1111-1111-111111111111', secret: '00112233445566778899aabbccddeeff' },
    { name: 'Back Door', uuid: '22222222-2222-2222-2222-222222222222', secret: 'ffeeddccbbaa99887766554433221100' }
  ]
};

class Store extends Map {
  getItem(k) { return this.has(k) ? this.get(k) : null; }
  setItem(k, v) { this.set(k, String(v)); }
  removeItem(k) { this.delete(k); }
}

function phone() {
  const p = {
    local: new Store(), secure: new Store(), requests: [], calls: [],
    respondTo: () => ({ status: 200, body: { CHSesame2Status: 'locked', batteryPercentage: 87 } })
  };
  // A fresh context per request, as on the phone.
  p.dispatch = (kind, request) => new Promise((resolve) => {
    const handlers = {};
    vm.runInNewContext(script, {
      console, localStorage: p.local, Promise,
      setTimeout: (fn) => setImmediate(fn),
      fetch: async (url, options) => {
        p.requests.push({ url, ...options });
        const r = p.respondTo(url, options);
        if (r instanceof Error) { throw r; }
        return { ok: r.status < 300, status: r.status, json: async () => r.body };
      },
      Pebble: {
        registerSourceHandler: (fn) => { handlers.source = fn; },
        registerActionHandler: (fn) => { handlers.action = fn; },
        secureStorage: {
          getItem: async (k) => p.secure.getItem(k),
          setItem: async (k, v) => p.secure.setItem(k, v),
          removeItem: async (k) => p.secure.removeItem(k)
        }
      }
    });
    handlers[kind](request, {
      data: resolve,
      ok: (r) => resolve({ ok: true, ...r }),
      error: (code, message) => resolve({ ok: false, code, message })
    });
  });
  p.read = (extra) => p.dispatch('source', { category: 'home', item: 'device', ...extra });
  p.act = (action, args) => p.dispatch('action', { action, args });

  // plugin-sync.js as pkjs runs it.
  p.sync = async (cfg, invoke) => {
    global.localStorage = p.local;
    global.Pebble = { invokeAction: (r) => { p.calls.push(r); return (invoke || ((q) => p.act(q.action, q.args)))(r); } };
    require('../src/pkjs/plugin-sync').sync(manifest.uuid, cfg, new Array(16).fill(7));
    await new Promise((r) => setTimeout(r, 20));
  };
  return p;
}

async function configured() {
  const p = phone();
  await p.sync(CFG);
  return p;
}

test('sync hands the config over without leaving or exposing secrets', async () => {
  const p = await configured();
  assert.deepEqual(JSON.parse(p.secure.getItem('cfg')), CFG);
  assert.equal(p.local.getItem('plugin_handoff'), null);
  const visible = JSON.stringify([...p.local]) + JSON.stringify(p.calls);
  for (const secret of [CFG.apiKey, ...CFG.locks.flatMap((l) => [l.uuid, l.secret])]) {
    assert.ok(!visible.includes(secret));
  }
});

test('sync runs only when the config changed, and retries after a failure', async () => {
  const p = phone();
  await p.sync(CFG, () => Promise.reject(new Error('unavailable')));
  assert.equal(p.local.size, 0);
  await p.sync(CFG);
  await p.sync(CFG);
  assert.equal(p.calls.length, 2);
  await p.sync({ ...CFG, apiKey: 'changed' });
  assert.equal(JSON.parse(p.secure.getItem('cfg')).apiKey, 'changed');
});

test('sync does nothing on Pebble app versions without plugins', () => {
  global.localStorage = new Store();
  global.Pebble = {};
  require('../src/pkjs/plugin-sync').sync(manifest.uuid, CFG, new Array(16).fill(7));
  assert.equal(global.localStorage.size, 0);
});

test('syncing null erases the plugin copy', async () => {
  const p = await configured();
  await p.sync(null);
  assert.equal(p.secure.size, 0);
  assert.equal((await p.read()).code, 'AUTH_REQUIRED');
});

test('another caller cannot replace or erase the credentials', async () => {
  const p = await configured();
  assert.equal((await p.act('sync_credentials', { key: '00'.repeat(16) })).code, 'INVALID_ARGS');
  assert.equal((await p.act('sync_credentials', {})).code, 'INVALID_ARGS');
  assert.equal(p.secure.size, 1);
});

test('the PIN flag alone disables the plugin and erases its copy', async () => {
  for (const use of [(p) => p.read(), (p) => p.act('lock', { name: 'Front Door' })]) {
    const p = await configured();
    p.local.setItem('pin_required', '1');
    assert.equal((await use(p)).code, 'AUTH_REQUIRED');
    assert.equal(p.secure.size, 0);
    assert.equal(p.requests.length, 0);
  }
});

test('a sync that races with turning the PIN on stores nothing', async () => {
  const p = phone();
  p.local.setItem('pin_required', '1');
  await p.sync(CFG);
  assert.equal(p.secure.size, 0);
});

test('a PIN turned on during a storage call still counts', async () => {
  const p = phone();
  const during = (method) => {
    const original = p.secure[method].bind(p.secure);
    p.secure[method] = (...args) => {
      const result = original(...args);
      p.local.setItem('pin_required', '1');
      return result;
    };
    return () => { delete p.secure[method]; p.local.removeItem('pin_required'); };
  };
  let restore = during('setItem');
  await p.sync(CFG);
  assert.equal(p.secure.size, 0);
  restore();

  const q = await configured();
  p.secure = q.secure;
  restore = during('getItem');
  assert.equal((await p.act('lock', { name: 'Front Door' })).code, 'AUTH_REQUIRED');
  assert.equal(p.requests.length, 0);
  assert.equal(p.secure.size, 0);
  restore();
});

test('the one-time key does not depend on the random source alone', async () => {
  const sync = require('../src/pkjs/plugin-sync').sync;
  const crypto = require('../src/pkjs/crypto');
  const original = crypto.randomBytes;
  const keys = [];
  crypto.randomBytes = (n) => new Array(n).fill(1);
  try {
    for (const secret of [7, 8]) {
      global.localStorage = new Store();
      global.Pebble = { invokeAction: (r) => { keys.push(r.args.key); return Promise.resolve({ ok: true }); } };
      sync(manifest.uuid, CFG, new Array(16).fill(secret));
    }
  } finally { crypto.randomBytes = original; }
  assert.match(keys[0], /^[0-9a-f]{32}$/);
  assert.notEqual(keys[0], keys[1]);
});

test('source reports each lock, with only declared shapes and no device UUID', async () => {
  const p = await configured();
  p.respondTo = (url) => ({ status: 200, body: {
    CHSesame2Status: url.includes('1111') ? 'locked' : 'unlocked', batteryPercentage: 87.4 } });
  const { instances } = await p.read();
  assert.deepEqual(Array.from(instances).map((i) => [i.properties.name.shortText.text, i.properties.locked.boolean.value]),
    [['Front Door', true], ['Back Door', false]]);
  assert.equal(instances[0].properties.battery.numericValue.value, 87);
  assert.notEqual(instances[0].instanceId, instances[1].instanceId);
  assert.ok(!JSON.stringify(instances).includes('11111111'));
  const declared = manifest.plugin.sources[0].properties;
  for (const i of instances) {
    for (const [name, shapes] of Object.entries(i.properties)) {
      for (const shape of Object.keys(shapes)) { assert.ok(declared[name].includes(shape), `${name}.${shape}`); }
    }
  }
  assert.equal((await p.read({ limit: 1 })).instances.length, 1);
});

test('state is left out while moving or when one lock fails', async () => {
  const p = await configured();
  p.respondTo = (url) => url.includes('1111')
    ? { status: 200, body: { CHSesame2Status: 'moved' } } : { status: 500 };
  const { instances } = await p.read();
  assert.equal(instances.length, 2);
  assert.ok(instances.every((i) => !('locked' in i.properties)));
});

test('source reports an error when every lock fails', async () => {
  const p = await configured();
  p.respondTo = () => ({ status: 403 });
  assert.match((await p.read()).message, /HTTP 403/);
  const blocked = new Error('blocked');
  blocked.name = 'NotAllowedError';
  p.respondTo = () => blocked;
  assert.equal((await p.read()).code, 'PERMISSION_DENIED');
});

test('lock sends only the lock command to the chosen lock', async () => {
  const p = await configured();
  const { instances } = await p.read();
  for (const args of [{ name: 'back' }, { instanceId: instances[1].instanceId }]) {
    p.requests.length = 0;
    const r = await p.act('lock', args);
    assert.equal(r.text, 'Back Door is locked.');
    assert.deepEqual([...r.refreshed], ['home/device']);
    const posts = p.requests.filter((q) => q.method === 'POST');
    assert.equal(posts.length, 1);
    assert.ok(posts[0].url.endsWith(CFG.locks[1].uuid + '/cmd'));
    assert.equal(posts[0].headers['x-api-key'], CFG.apiKey);
    const body = JSON.parse(posts[0].body);
    assert.equal(body.cmd, 82);
    assert.match(body.sign, /^[0-9a-f]{32}$/);
  }
});

test('lock does not guess, and does not claim an unconfirmed lock', async () => {
  const p = await configured();
  for (const args of [{}, { name: 'door' }, { name: 'garage' }, { instanceId: 'nope' }]) {
    assert.equal((await p.act('lock', args)).code, 'INVALID_ARGS');
  }
  assert.equal(p.requests.length, 0);
  p.respondTo = () => ({ status: 200, body: { CHSesame2Status: 'unlocked' } });
  assert.match((await p.act('lock', { name: 'Front Door' })).text, /could not confirm/);
});

test('there is no way to unlock', async () => {
  const p = await configured();
  for (const action of ['unlock', 'toggle']) {
    assert.equal((await p.act(action, { name: 'Front Door' })).code, 'INVALID_REQUEST');
  }
  assert.equal(p.requests.length, 0);
  assert.deepEqual(manifest.plugin.actions.map((a) => a.name), ['lock', 'sync_credentials']);
});
