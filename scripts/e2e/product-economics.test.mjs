import test from 'node:test';
import assert from 'node:assert/strict';
import { economics, expense, fullUse } from '../../artifacts/astrobot/src/lib/product-economics.ts';

test('unknown costs and zero revenue never become a positive margin', () => {
  assert.equal(expense('  '), null);
  assert.equal(expense('-1'), null);
  assert.equal(expense('0,15'), 0.15);
  assert.equal(economics(349, 1, 15, null, 0), null);
  assert.equal(economics(0, 1, 15, 2, 4), null);
  assert.equal(economics(100, 0, 0, 0, 0).extraPerDay, null);
});

test('70% is not enough and a budget rounded up to the threshold is forbidden', () => {
  assert.equal(economics(100, 1, 1, 19, 10).passes, false);
  assert.equal(economics(100, 1, 1, 18.99, 10).passes, true);
  assert.equal(economics(100, 10, 1, 9, 10).extraPerDay, 0.99);
});

test('full pack scenario and free contacts: hypothetical costs, not invoices', () => {
  const max = fullUse(1799, 100, 1799 * 0.0427, 10);
  assert.ok(max.exclusiveLimit < 4.63 && max.exclusiveLimit > 4.62);
  const sales = 30 * 349;
  const result = economics(sales, 30000, sales * 0.0427, 300 * 10 + 30000 * 0.15, 0);
  assert.equal(result.passes, false);
  assert.equal(result.extraPerDay, 0);
});
