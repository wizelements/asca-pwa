import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getInitialCalendarMonth, getNextKnownEvent } from '../lib/date.ts';

const today = new Date('2026-12-15T17:00:00Z');

test('starts in the current month when the calendar contains only past and undated events', () => {
  const events = [
    { title: 'Past ride', startDate: '2026-06-06' },
    { title: 'Undated ride', isTba: true },
  ];
  assert.equal(getNextKnownEvent(events, today), null);
  assert.equal(getInitialCalendarMonth(events, today).toISOString(), '2026-12-01T00:00:00.000Z');
});

test('finds the first upcoming date even when a later event has higher display priority', () => {
  const soon = { title: 'January meeting', startDate: '2027-01-06', sortOrder: 100 };
  const later = { title: 'February meeting', startDate: '2027-02-03', sortOrder: 1 };
  assert.equal(getNextKnownEvent([later, soon], today), soon);
  assert.equal(getInitialCalendarMonth([later, soon], today).toISOString(), '2027-01-01T00:00:00.000Z');
});

test('shows the current month for an event that started in an earlier month and is still running', () => {
  const event = { title: 'Holiday drive', startDate: '2026-11-25', endDate: '2026-12-20' };
  assert.equal(getNextKnownEvent([event], today), event);
  assert.equal(getInitialCalendarMonth([event], today).toISOString(), '2026-12-01T00:00:00.000Z');
});
