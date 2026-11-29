// Isolated GPS checks: no browser, real API, or database mutations.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ts = createRequire(import.meta.url)('typescript');
const root = path.resolve(import.meta.dirname, '..');
function load(relative, require = () => ({}), globals = {}) {
  const filename = path.join(root, relative);
  const js = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${js}\n})`, {
    Error,
    ...globals,
  })(require, mod, mod.exports);
  return mod.exports;
}
const timers = new Map();
let nextTimerId = 0;
const { watchLocation } = load('features/cleaner/hooks/locationWatch.ts', undefined, {
  setTimeout(callback) {
    timers.set(++nextTimerId, callback);
    return nextTimerId;
  },
  clearTimeout(id) {
    timers.delete(id);
  },
});
let time = 100_000;
const position = (latitude, longitude, timestamp = time, accuracy = 50) => ({
  coords: { latitude, longitude, accuracy },
  timestamp,
});

function watcher(send, canSend = () => true) {
  const attempts = [];
  const cleared = [];
  const errors = [];
  let notices = 0;
  const stop = watchLocation({
    geolocation: {
      watchPosition(ok, fail, options) {
        attempts.push({ ok, fail, options });
        return attempts.length;
      },
      clearWatch(id) {
        cleared.push(id);
      },
    },
    canSend,
    send,
    now: () => time,
    onError: (message, stopped) => errors.push([message, stopped]),
    onSent: () => notices++,
  });
  return { attempts, cleared, errors, stop, count: () => notices };
}

const sent = [];
let pending;
let allowed = true;
let rejectNext = false;
const normal = watcher(async (coordinates) => {
  sent.push(coordinates);
  if (rejectNext) throw Error('offline');
  if (pending) await pending;
}, () => allowed);
assert.equal(normal.attempts[0].options.enableHighAccuracy, false);
await normal.attempts[0].ok(position(1, 2));
assert.equal(sent[0].capturedAt, time);
assert.deepEqual(normal.cleared, [1]);
const precise = normal.attempts[1];
assert.equal(precise.options.enableHighAccuracy, true);
await precise.ok(position(3, 4));
assert.equal(sent.length, 1, 'successful fixes throttled across watcher changes');
assert.equal(timers.size, 1, 'fresh fix is kept until the upload interval');
await precise.ok(position(3, 4));
assert.equal(timers.size, 1, 'only the latest fix is queued');
time += 10000;
await precise.ok(position(3, 4));
assert.equal(sent.length, 2, 'a fresh reading replaces the queued one');
time += 10000;
await precise.ok(position(91, 4));
await precise.ok(position(3, 4, time - 30001));
assert.match(normal.errors.at(-1)[0], /sudah usang/);
allowed = false;
await precise.ok(position(3, 4));
assert.equal(sent.length, 2, 'foreground action reserves sender');
allowed = true;
rejectNext = true;
await precise.ok(position(3, 4));
assert.match(normal.errors.at(-1)[0], /belum terkirim.*offline/);
rejectNext = false;
let resolve;
pending = new Promise((done) => { resolve = done; });
const inFlight = precise.ok(position(5, 6));
await precise.ok(position(7, 8));
assert.equal(sent.length, 4, 'updates never overlap and failed uploads do not throttle');
precise.fail({ code: 3 });
assert.match(normal.errors.at(-1)[0], /akurasi standar/);
assert.deepEqual(normal.cleared, [1, 2]);
assert.equal(normal.attempts[2].options.enableHighAccuracy, false);
await precise.ok(position(7, 8));
assert.equal(sent.length, 4, 'callback from stopped watcher is ignored');
normal.stop();
resolve();
await inFlight;
assert.equal(normal.count(), 2, 'manual stop ignores late acknowledgement');
normal.stop();
assert.deepEqual(normal.cleared, [1, 2, 3]);
assert.equal(timers.size, 0, 'stop clears the pending upload');

const recovered = [];
let busy = true;
const blocked = watcher(async (fix) => recovered.push(fix), () => !busy);
const onlyFix = position(1, 2);
await blocked.attempts[0].ok(onlyFix);
assert.equal(recovered.length, 0);
busy = false;
await [...timers.values()][0]();
assert.equal(recovered[0].capturedAt, onlyFix.timestamp, 'the only usable fix survives a busy portal');
blocked.stop();

const timeout = watcher(async () => assert.fail('no fix should be sent'));
timeout.attempts[0].fail({ code: 3 });
assert.equal(timeout.attempts[1].options.enableHighAccuracy, true);
timeout.attempts[1].fail({ code: 3 });
assert.deepEqual(timeout.cleared, [1, 2]);
assert.match(timeout.errors.at(-1)[0], /Coba Lagi/);
assert.equal(timeout.errors.at(-1)[1], true);

const poorFix = watcher(async () => assert.fail('poor fix must not be sent'));
await poorFix.attempts[0].ok(position(1, 2, time, 1000));
assert.match(poorFix.errors.at(-1)[0], /belum cukup akurat/);
for (let index = 0; index < 3; index++) {
  await poorFix.attempts[1].ok(position(1, 2, time, 1000));
}
assert.equal(poorFix.errors.at(-1)[1], true);
assert.deepEqual(poorFix.cleared, [1, 2]);

const denied = watcher(async () => assert.fail('denied GPS should not send'));
denied.attempts[0].fail({ code: 1 });
assert.equal(denied.attempts.length, 1);
assert.deepEqual(denied.cleared, [1]);
assert.equal(denied.errors.at(-1)[1], true);
assert.match(denied.errors.at(-1)[0], /ditolak/);

// Minimal hook harness, same transpile/VM approach as existing checks.
const slots = [],
  effects = [];
let cursor = 0;
const hooks = {
  useState: (initial) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [
      slots[index],
      (value) => {
        slots[index] = typeof value === 'function' ? value(slots[index]) : value;
      },
    ];
  },
  useRef: (initial) => {
    const index = cursor++;
    return (slots[index] ??= { current: initial });
  },
  useEffect: (callback, deps) => {
    const index = cursor++;
    const previous = slots[index];
    if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
      effects.push(() => {
        previous?.cleanup?.();
        slots[index] = { deps, cleanup: callback() };
      });
    }
  },
};
let gps;
let stopped = 0;
let unique = 0;
let secure = false;
const posts = [];
const postResolvers = [];
const task = {
  stage: 'assigned',
  demo: false,
  orderStatus: 'Siap Berangkat',
  expiresAt: '2099-01-01',
  date: '2026-11-13',
  address: 'Test',
  customer: 'Test',
  staffName: 'Test',
  photos: [],
  orderId: '1',
};
const globals = {
  window: {
    get isSecureContext() {
      return secure;
    },
    parent: { postMessage: () => {} },
    location: { origin: 'https://example.test' },
  },
  navigator: { geolocation: {} },
  setInterval: () => 1,
  clearInterval: () => {},
  AbortController,
  AbortSignal,
  fetch: (_url, options) => {
    posts.push(JSON.parse(options.body));
    return new Promise((resolve) => postResolvers.push(resolve));
  },
};
const cleanerApi = load(
  'features/cleaner/api/cleanerClientApi.ts',
  undefined,
  globals,
);
const { useCleanerTask } = load(
  'features/cleaner/hooks/useCleanerTask.ts',
  (id) => {
    if (id === 'react') return hooks;
    if (id === './locationWatch')
      return {
        watchLocation: (options) => {
          gps = options;
          return () => stopped++;
        },
      };
    if (id === '../api/cleanerClientApi') return cleanerApi;
    if (id === '@/lib/cleaner/format')
      return { requestKey: () => `gps-key-${++unique}` };
    if (id === '@/lib/order-flow') return { orderTimeText: () => '09:00' };
    if (id === '@/lib/whatsapp') return { whatsappLink: () => null };
    return {};
  },
  globals,
);

function render() {
  cursor = 0;
  const panel = useCleanerTask({ initial: task, token: 'test' });
  while (effects.length) effects.shift()();
  return panel;
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const failRequest = () => postResolvers.shift()({
  ok: false,
  status: 503,
  json: async () => ({ message: 'offline' }),
});
async function depart(panel) {
  const pending = panel.perform('depart');
  await settle();
  assert.equal(posts.at(-1).kind, 'depart');
  postResolvers.shift()({
    ok: true,
    json: async () => ({ data: { ...task, stage: 'en_route' } }),
  });
  await pending;
  return render();
}

let panel = render();
assert.equal(panel.canShare, false, 'no real GPS before departure');
panel = await depart(panel);
assert.match(panel.gpsError, /HTTPS atau localhost/);
assert.equal(gps, undefined, 'HTTP LAN cannot start GPS');
for (const slot of slots) slot?.cleanup?.();
slots.length = 0;

secure = true;
panel = await depart(render());
assert.equal(panel.sharing, true, 'departure starts sharing from the new stage');
assert.ok(gps);

const timedOutWatcher = gps;
gps.onError('GPS kehabisan waktu. Pilih Coba Lagi.', true);
panel = render();
assert.equal(panel.sharing, false);
panel.retryLocation();
panel = render();
assert.equal(panel.sharing, true);
assert.notEqual(gps, timedOutWatcher);
assert.match(panel.gpsNotice, /Mencari lokasi/);

const confirmed = gps.send({ latitude: 1, longitude: 2, capturedAt: 500 });
postResolvers.shift()({
  ok: true,
  json: async () => ({ data: {
    ...task,
    stage: 'en_route',
    location: { latitude: 1, longitude: 2, updatedAt: '2026-11-29T01:43:00Z' },
  } }),
});
await confirmed;
panel = render();
assert.equal(panel.task.location.updatedAt, '2026-11-29T01:43:00Z');

const first = gps.send({ latitude: 1, longitude: 2, capturedAt: 1000 });
const firstKey = posts.at(-1).key;
assert.equal(posts.at(-1).capturedAt, 1000);
failRequest();
await assert.rejects(first, /offline/);

const second = gps.send({ latitude: 3, longitude: 4, capturedAt: 2000 });
assert.notEqual(posts.at(-1).key, firstKey, 'new fix gets a new key');
const arriving = panel.perform('arrive');
assert.ok(stopped, 'arrival clears watcher immediately');
assert.equal(posts.at(-1).kind, 'location', 'arrival waits for in-flight GPS');
assert.equal(gps.canSend(), false, 'arrival reserves the request slot');
failRequest();
await assert.rejects(second, /offline/);
await settle();
assert.equal(posts.at(-1).kind, 'arrive', 'GPS failure cannot swallow arrival');
failRequest();
await arriving;

panel = render();
panel.shareLocation();
panel = render();
assert.equal(panel.sharing, true);
panel.shareLocation();
render();
assert.ok(stopped >= 2, 'explicit stop cleans watcher');
console.log(
  'PASS: GPS fallback and timeout, secure origin, manual retry, saved location, and arrival while sending.',
);
