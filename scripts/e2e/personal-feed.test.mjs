import test from 'node:test';
import assert from 'node:assert/strict';
import { monthStats, matchingDates, readDays, writeDay } from '../../artifacts/astrobot/src/lib/personal-feed.ts';
import { sampleWeek, sampleToday } from '../../artifacts/astrobot/src/components/feed/sample-week.ts';

test('week, calendar and search keep the private response for an unchosen mood out of search', () => {
  const days = sampleWeek();
  assert.equal(matchingDates(days, '', '').length, 7);
  assert.deepEqual(matchingDates(days, 'ПОДРУГЕ', ''), ['2026-12-27']);
  assert.deepEqual(matchingDates(days, 'нет нового', '2026-12-30'), ['2026-12-30']);
  assert.deepEqual(matchingDates(days, 'дедлайн', ''), []);
  assert.deepEqual(matchingDates(days, '', sampleToday), [sampleToday]);
});

test('monthly coverage excludes empty days and distinguishes diary from chat', () => {
  const days = sampleWeek();
  assert.deepEqual(monthStats(days, '2026-12'), { days: 31, marked: 2, energy: 1, rest: 1, chat: 3 });
  assert.equal(monthStats(days, '2028-02').days, 29);
  assert.equal(monthStats(days, '2027-12').marked, 0);
});

test('editions remain after deleting a mark and do not mix profiles', () => {
  const storage = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v),
  } });
  const day = sampleWeek()[sampleToday];
  writeDay('profile-A', sampleToday, { edition: day.edition });
  writeDay('profile-A', sampleToday, { mark: { mood: 'energy' } });
  assert.equal(readDays('profile-A')[sampleToday].mark.mood, 'energy');
  assert.deepEqual(readDays('profile-B'), {});
  writeDay('profile-A', sampleToday, { mark: undefined });
  assert.equal(readDays('profile-A')[sampleToday].edition.text, day.edition.text);
  assert.equal(readDays('profile-A')[sampleToday].mark, undefined);
});
