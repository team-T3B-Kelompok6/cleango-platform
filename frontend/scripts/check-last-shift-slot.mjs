import assert from 'node:assert/strict';
import { assignmentIssue, scheduleCovers } from '../lib/staff-schedules.ts';

const staff = { name: 'Petugas Uji', status: 'Tersedia' };
const order = { id: 'target', date: '2026-12-01', time: '16.00–18.00 WIB', staff: [] };
const shift = { date: order.date, time: '08.00–16.00 WIB', staff: staff.name, status: 'Terjadwal' };
const assigned = { ...order, staff: [staff.name] };

assert.equal(assignmentIssue(staff, order, [shift], []), '');
assert.equal(scheduleCovers(shift, { ...assigned, time: '16:01' }), false);
assert.equal(scheduleCovers(shift, { ...assigned, date: '2026-12-02' }), false);
assert.ok(assignmentIssue(staff, order, [shift], [
  { ...assigned, id: 'busy', time: '15.30–16.30 WIB' },
]));

console.log('Last-shift manual assignment checks passed.');
