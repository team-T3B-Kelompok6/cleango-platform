import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = fileURLToPath(new URL('../', import.meta.url));
let requested;
let unavailable = false;
const data = {
  items: [
    {
      assignmentId: '77',
      staffName: 'Cleaner sintetis',
      summary: 'Lantai selesai dibersihkan',
      completedAt: '2020-01-01T00:00:00Z',
      photos: [{ id: 'photo-77', type: 'image/jpeg' }],
    },
  ],
};
function load(file) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(root + file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const resolve = (id) => {
    if (id === 'next/image')
      return {
        default: ({ unoptimized, ...props }) =>
          React.createElement('img', props),
      };
    if (id === '@/lib/display') return { displayId: (id) => id };
    if (id === '@/lib/resources')
      return { rupiah: (value) => 'Rp ' + value.toLocaleString('id-ID') };
    if (id === '@/lib/order-flow')
      return {
        bookingStart: () => '08.00',
        workTimeRange: () => '08.00–10.00',
      };
    if (id === '@/components/ui')
      return {
        StatusBadge: () => null,
        UiIcon: () => null,
        IconButton: () => null,
      };
    if (id === '../data/promoEditor')
      return {
        promoDateLabel: (value) => value,
        promoServiceNames: () => 'Semua layanan',
      };
    if (id === '../data/orderConstants')
      return load('features/orders/data/orderConstants.ts');
    if (id === '@/lib/cleaner/service')
      return { adminTaskBoard: async () => ({ items: [], publicOrigin: '' }) };
    if (id.endsWith('orderWorkResultApi'))
      return {
        getOrderWorkResult: async (id) => {
          requested = id;
          if (unavailable) throw Error('PRIVATE SQL ERROR');
          return data;
        },
      };
    return require(id);
  };
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})', {
    filename: file,
  })(resolve, module, module.exports);
  return module.exports;
}
const { BookingPreview } = load(
  'features/orders/components/BookingPreview.tsx',
);
const record = {
  id: '9',
  customer: 'Pelanggan sintetis',
  service: 'Rumah',
  staff: [],
  price: 90000,
  servicePrice: 100000,
  discountAmount: 10000,
  status: 'Selesai',
  date: '2020-01-01',
  time: '08:00',
};
const booking = renderToStaticMarkup(
  React.createElement(BookingPreview, { resource: 'orders', record }),
);
assert.match(booking, /(?:Diskon|Potongan)/i);
assert.match(booking, /100\.000/);
assert.match(booking, /10\.000/);
assert.match(booking, /90\.000/);
const withPromo = renderToStaticMarkup(
  React.createElement(BookingPreview, {
    resource: 'orders',
    record: {
      ...record,
      promoId: 7,
      promoCode: 'SINTETIS10',
      platformFee: 5000,
      paymentMethod: 'cash',
      paymentStatus: 'paid',
    },
  }),
);
assert.match(withPromo, /Kode promo/);
assert.match(withPromo, /SINTETIS10/);
assert.match(withPromo, /Biaya platform/);
assert.match(withPromo, /5\.000/);
assert.match(withPromo, /Tunai/);
assert.match(withPromo, /Lunas/);
const noPromo = renderToStaticMarkup(
  React.createElement(BookingPreview, {
    resource: 'orders',
    record: {
      ...record,
      servicePrice: 75000,
      platformFee: 5000,
      discountAmount: 0,
      price: 80000,
      promoId: null,
      promoCode: null,
    },
  }),
);
assert.match(noPromo, /Tidak memakai promo/);
assert.match(noPromo, /Potongan promo/);
assert.match(noPromo, /Rp 0/);
assert.match(noPromo, /80\.000/);
const { PromoRecord } = load('features/promos/components/PromoRecord.tsx');
const promoProps = {
  promo: {
    name: 'Promo sintetis',
    code: 'SINTETIS',
    discountType: 'fixed',
    discountValue: 10000,
    maxDiscount: null,
    minPurchase: 0,
    startsOn: '2026-01-01',
    endsOn: '2026-12-31',
    usageLimit: null,
    perCustomerLimit: 1,
    usedCount: 0,
  },
  services: [],
  status: 'Aktif',
  pending: false,
  busy: false,
  onEdit() {},
  onDelete() {},
  onToggle() {},
};
assert.doesNotMatch(
  renderToStaticMarkup(React.createElement(PromoRecord, promoProps)),
  /Dipakai/,
);
assert.match(
  renderToStaticMarkup(
    React.createElement(PromoRecord, {
      ...promoProps,
      promo: { ...promoProps.promo, usageLimit: 3, usedCount: 2 },
    }),
  ),
  /Dipakai 2/,
);
assert.match(
  renderToStaticMarkup(
    React.createElement(PromoRecord, {
      ...promoProps,
      promo: { ...promoProps.promo, usageLimit: 0 },
    }),
  ),
  /Kuota 0/,
);
const { OrderWorkResult } = load(
  'features/orders/components/OrderWorkResult.tsx',
);
const html = renderToStaticMarkup(await OrderWorkResult({ orderId: '9' }));
assert.equal(requested, '9');
assert.match(html, /Lantai selesai dibersihkan/);
assert.match(html, /\/api\/orders\/9\/work-result\/photos\/photo-77/);
assert.doesNotMatch(html, /\/tugas\/|Bearer|linkToken/);
data.items = [];
assert.match(
  renderToStaticMarkup(await OrderWorkResult({ orderId: '9' })),
  /Belum ada hasil/,
);
unavailable = true;
const error = renderToStaticMarkup(await OrderWorkResult({ orderId: '9' }));
assert.match(error, /belum dapat dimuat/i);
assert.doesNotMatch(error, /PRIVATE SQL ERROR/);
console.log(
  'PASS order detail: booking discount snapshot, historical report/photo, empty and safe error states',
);
