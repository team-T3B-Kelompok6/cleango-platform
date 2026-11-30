import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = ts.transpileModule(
  fs.readFileSync(
    new URL('../features/orders/api/orderWorkResultApi.ts', import.meta.url),
    'utf8',
  ),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
let token;
let calls = [];
let response = () =>
  new Response(new Uint8Array([1, 2, 3]), {
    headers: { 'Content-Type': 'image/jpeg' },
  });
const context = vm.createContext({
  process: { env: { API_URL: 'http://127.0.0.1:9999/api' } },
  AbortSignal,
  Uint8Array,
  Response,
  fetch: async (url, options) => {
    calls.push({ url, options });
    return response();
  },
});
const module = { exports: {} };
const resolve = (id) => {
  if (id === 'server-only') return {};
  if (id === '@/lib/api')
    return { ApiError, readSessionToken: async () => token };
  throw Error('Unexpected import: ' + id);
};
vm.runInContext(
  '(function(require,module,exports){' + source + '\n})',
  context,
)(resolve, module, module.exports);
const { getOrderWorkPhoto } = module.exports;
await assert.rejects(
  getOrderWorkPhoto('../9', 'photo-1'),
  (error) => error.status === 404,
);
await assert.rejects(
  getOrderWorkPhoto('9', '../../secret'),
  (error) => error.status === 404,
);
await assert.rejects(
  getOrderWorkPhoto('9', 'photo-1'),
  (error) => error.status === 401,
);
assert.equal(calls.length, 0);
token = 'synthetic-session-only';
const image = await getOrderWorkPhoto('9', 'photo-1');
assert.equal(
  calls[0].url,
  'http://127.0.0.1:9999/api/orders/9/work-result/photos/photo-1',
);
assert.equal(
  calls[0].options.headers.Authorization,
  'Bearer synthetic-session-only',
);
assert.equal(calls[0].options.cache, 'no-store');
assert.deepEqual([...image.bytes], [1, 2, 3]);
assert.equal(image.type, 'image/jpeg');
response = () => new Response('private internal text', { status: 403 });
await assert.rejects(
  getOrderWorkPhoto('9', 'photo-1'),
  (error) => error.status === 403 && !error.message.includes('private'),
);
response = () =>
  new Response('not an image', { headers: { 'Content-Type': 'text/html' } });
await assert.rejects(
  getOrderWorkPhoto('9', 'photo-1'),
  (error) => error.status === 502,
);
console.log(
  'PASS private photo transport: invalid IDs/no session never fetch, cookie credential forwarding, bytes, denied and invalid image response',
);
