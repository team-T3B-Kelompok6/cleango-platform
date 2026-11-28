import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(relative, imports = {}, browser) {
  const source = ts.transpileModule(
    fs.readFileSync(new URL(relative, import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const module = { exports: {} };
  vm.runInThisContext(
    '(function(module,exports,require,window){' + source + '\n})',
  )(
    module,
    module.exports,
    (name) => {
      if (!(name in imports)) throw Error('Unexpected dependency: ' + name);
      return imports[name];
    },
    browser,
  );
  return module.exports;
}
const data = load('../features/auth/data/resetPassword.ts');
const token = 'a'.repeat(43);
assert.equal(data.tokenFromHash('#token=' + token), token);
for (const hash of [
  '',
  '#token=123456',
  '#token=' + token + '&token=' + token,
  '#token=bad',
])
  assert.equal(data.tokenFromHash(hash), null);
assert.equal(
  data.validateResetPassword(token, 'Password123', 'Password123'),
  null,
);
assert.equal(
  data.validateResetPassword(token, 'short', 'short'),
  data.RESET_COPY.length,
);
assert.equal(
  data.validateResetPassword(token, 'a'.repeat(33), 'a'.repeat(33)),
  data.RESET_COPY.length,
);
assert.equal(
  data.validateResetPassword(token, 'Password123', 'Different123'),
  data.RESET_COPY.mismatch,
);
const calls = [];
class ApiError extends Error {
  constructor(status) {
    super('sanitized');
    this.status = status;
  }
}
let status = 200;
const route = load('../app/api/auth/reset-password-link/route.ts', {
  '@/features/auth/data/resetPassword': data,
  '@/lib/api': {
    ApiError,
    post: async (...args) => {
      calls.push(args);
      if (status !== 200) throw new ApiError(status);
      return {};
    },
  },
});
const send = (body) =>
  route.POST(
    new Request('http://localhost/api/auth/reset-password-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
for (const body of [
  '{bad',
  null,
  [],
  {
    token: '123456',
    newPassword: 'Password123',
    confirmPassword: 'Password123',
  },
])
  assert.equal((await send(body)).status, 400);
assert.equal(calls.length, 0);
assert.equal((await send('x'.repeat(4097))).status, 413);
assert.equal(
  (
    await route.POST(
      new Request('http://localhost/api/auth/reset-password-link', {
        method: 'POST',
        body: 'test',
      }),
    )
  ).status,
  415,
);
const valid = {
  token,
  newPassword: 'Password123',
  confirmPassword: 'Password123',
};
const success = await send(valid);
assert.equal(success.status, 200);
assert.equal(success.headers.get('Cache-Control'), 'private, no-store');
assert.equal(success.headers.get('Referrer-Policy'), 'no-referrer');
assert.deepEqual(calls[0], [
  '/customer/auth/reset-password-link',
  valid,
  { anonymous: true },
]);
assert.ok(!JSON.stringify(await success.json()).includes(token));
status = 400;
assert.equal((await send(valid)).status, 400);
status = 429;
assert.equal((await send(valid)).status, 429);
status = 500;
assert.equal((await send(valid)).status, 503);
console.log(
  'PASS fragment-only token parsing, validation, body limits, anonymous transport, safe errors and no token response',
);

// Execute the real hook with controlled hooks/browser/network boundaries.
// This tests races without a real password change or adding a DOM dependency.
const slots = [],
  effects = [],
  listeners = new Map(),
  requests = [];
let cursor = 0,
  initialEffect = true,
  updates = 0;
const react = {
  useState(initial) {
    const key = cursor++;
    if (!(key in slots)) slots[key] = initial;
    return [
      slots[key],
      (value) => {
        updates++;
        slots[key] = typeof value === 'function' ? value(slots[key]) : value;
      },
    ];
  },
  useRef(initial) {
    const key = cursor++;
    return (slots[key] ??= { current: initial });
  },
  useEffect(effect) {
    if (initialEffect) effects.push(effect);
  },
};
const history = [];
const browser = {
  location: { hash: '#token=' + token, pathname: '/reset-password' },
  history: { state: {}, replaceState: (...args) => history.push(args) },
  setTimeout: () => 1,
  clearTimeout: () => {},
  addEventListener: (name, fn) => listeners.set(name, fn),
  removeEventListener: (name) => listeners.delete(name),
};
const hook = load(
  '../features/auth/hooks/useResetPassword.ts',
  {
    react,
    '../data/resetPassword': data,
    '../api/resetPasswordApi': {
      resetCustomerPassword: (token, _password, _confirm, signal) =>
        new Promise((resolve, reject) =>
          requests.push({ token, signal, resolve, reject }),
        ),
    },
  },
  browser,
);
const render = () => {
  cursor = 0;
  return hook.useResetPassword();
};
render();
const cleanup = effects[0]();
initialEffect = false;
let state = render();
assert.equal(state.valid, true);
state.setPassword('Password123');
state.setConfirm('Password123');
state = render();
const first = state.submit();
await state.submit();
assert.equal(requests.length, 1);
browser.location.hash = '#token=' + 'b'.repeat(43);
listeners.get('hashchange')();
state = render();
assert.equal(requests[0].signal.aborted, true);
assert.equal(state.password, '');
assert.equal(state.success, false);
state.setPassword('Different123');
state.setConfirm('Different123');
state = render();
const second = state.submit();
requests[0].resolve();
await first;
state = render();
assert.equal(state.success, false);
assert.equal(state.pending, true);
requests[1].resolve();
await second;
state = render();
assert.equal(state.success, true);
assert.equal(state.valid, false);
assert.equal(state.password, '');
assert.equal(history.at(-1)[2], '/reset-password');
browser.location.hash = '#token=' + 'c'.repeat(43);
listeners.get('hashchange')();
state = render();
assert.equal(state.success, false);
state.setPassword('Password123');
state.setConfirm('Password123');
state = render();
const third = state.submit();
cleanup();
const afterUnmount = updates;
requests[2].resolve();
await third;
assert.equal(updates, afterUnmount);
console.log(
  'PASS duplicate-submit lock, token-switch cancellation, stale response isolation, success cleanup and unmount safety',
);
