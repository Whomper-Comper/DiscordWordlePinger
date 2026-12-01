import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InputValidationError,
  getLocalDateTime,
  getTimezoneAutocompleteChoices,
  parseTimesList,
  parseTimezone,
} from '../src/timezone.js';

test('parseTimezone parses UTC offsets accurately', () => {
  assert.deepEqual(parseTimezone('utc+4'), {
    type: 'offset',
    label: 'UTC+4',
    offsetMinutes: 240,
  });

  assert.deepEqual(parseTimezone('UTC-05:30'), {
    type: 'offset',
    label: 'UTC-5:30',
    offsetMinutes: -330,
  });

  assert.deepEqual(parseTimezone('GMT+2'), {
    type: 'offset',
    label: 'UTC+2',
    offsetMinutes: 120,
  });

  assert.deepEqual(parseTimezone('UTC'), {
    type: 'offset',
    label: 'UTC',
    offsetMinutes: 0,
  });

  assert.deepEqual(parseTimezone('+0'), {
    type: 'offset',
    label: 'UTC',
    offsetMinutes: 0,
  });
});

test('parseTimezone parses IANA timezones case-insensitively', () => {
  assert.deepEqual(parseTimezone('america/new_york'), {
    type: 'iana',
    label: 'America/New_York',
    offsetMinutes: null,
  });

  assert.deepEqual(parseTimezone('Europe/London'), {
    type: 'iana',
    label: 'Europe/London',
    offsetMinutes: null,
  });
});

test('parseTimezone rejects invalid or out-of-range timezones', () => {
  assert.throws(() => parseTimezone(''), InputValidationError);
  assert.throws(() => parseTimezone('UTC+15'), InputValidationError);
  assert.throws(() => parseTimezone('UTC-13'), InputValidationError);
  assert.throws(() => parseTimezone('UTC+4:65'), InputValidationError);
  assert.throws(() => parseTimezone('Mars/Olympus'), InputValidationError);
});

test('parseTimesList normalizes, deduplicates, and sorts times', () => {
  assert.deepEqual(parseTimesList('18:00, 14:00'), ['14:00', '18:00']);
  assert.deepEqual(parseTimesList('9:05; 18:00 9:05'), ['09:05', '18:00']);
  assert.deepEqual(parseTimesList('0:00 23:59'), ['00:00', '23:59']);
});

test('parseTimesList rejects invalid formats and out-of-range times', () => {
  assert.throws(() => parseTimesList(''), InputValidationError);
  assert.throws(() => parseTimesList('24:00'), InputValidationError);
  assert.throws(() => parseTimesList('12:60'), InputValidationError);
  assert.throws(() => parseTimesList('14'), InputValidationError);
  assert.throws(() => parseTimesList('noon'), InputValidationError);
});

test('getLocalDateTime handles UTC+4 midnight rollover and IANA zones', () => {
  // 2026-12-01 20:30 UTC is 2026-12-02 00:30 in UTC+4
  const utcDate = new Date('2026-12-01T20:30:00.000Z');
  const utcPlus4 = parseTimezone('UTC+4');
  assert.deepEqual(getLocalDateTime(utcDate, utcPlus4), {
    localDate: '2026-12-02',
    localTime: '00:30',
  });

  // 2026-07-15 18:00 UTC is 14:00 in America/New_York (EDT, UTC-4)
  const summerUtc = new Date('2026-07-15T18:00:00.000Z');
  const ny = parseTimezone('America/New_York');
  assert.deepEqual(getLocalDateTime(summerUtc, ny), {
    localDate: '2026-07-15',
    localTime: '14:00',
  });
});

test('getTimezoneAutocompleteChoices caps at 25 and filters by query', () => {
  const defaults = getTimezoneAutocompleteChoices('');
  assert.equal(defaults.length, 25);

  const plusFour = getTimezoneAutocompleteChoices('UTC+4');
  assert.ok(plusFour.some((c) => c.value === 'UTC+4'));
  assert.ok(plusFour.length <= 25);
});
