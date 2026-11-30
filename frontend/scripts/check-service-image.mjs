import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const module = { exports: {} };
const code = ts.transpileModule(
  readFileSync(new URL('../lib/service-media.ts', import.meta.url), 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
vm.runInThisContext('(function(require,module,exports){' + code + '\n})')(
  () => ({}),
  module,
  module.exports,
);
const serviceMediaUrl = module.exports.serviceMediaUrl;
const origin = 'http://127.0.0.1:3101';
assert.equal(
  serviceMediaUrl('/uploads/service.png', origin),
  'http://127.0.0.1:3101/uploads/service.png',
);
assert.equal(
  serviceMediaUrl('https://cdn.example.com/a.png', origin),
  'https://cdn.example.com/a.png',
);
assert.equal(
  serviceMediaUrl('/uploads/service.png', ''),
  '/uploads/service.png',
);
assert.equal(
  serviceMediaUrl('/assets/images/x.png', origin),
  '/assets/images/x.png',
);
assert.equal(serviceMediaUrl('', origin), '');

const previousApiUrl = process.env.NEXT_PUBLIC_API_URL;
try {
  process.env.NEXT_PUBLIC_API_URL = 'https://cleango.my.id/backend/api';
  assert.equal(
    serviceMediaUrl('/uploads/service.png', 'http://backend:3101'),
    'https://cleango.my.id/uploads/service.png',
  );
} finally {
  if (previousApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
  else process.env.NEXT_PUBLIC_API_URL = previousApiUrl;
}


const sourceFiles = [
  'components/ResourceFormServer.tsx',
  'features/services/components/ServiceCard.tsx',
  'features/services/components/ServicePreview.tsx',
];
for (const file of sourceFiles) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.ok(
    source.includes('serviceMediaUrl'),
    file + ' must transform service image URLs',
  );
}
console.log(
  'PASS service image preview: Express upload paths resolve to backend origin',
);
