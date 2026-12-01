import { MAX_TIMES_PER_USER } from './config.js';

export class InputValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputValidationError';
  }
}

const IANA_TIMEZONES = Intl.supportedValuesOf('timeZone');
const IANA_LOOKUP = new Map(
  IANA_TIMEZONES.map((tz) => [tz.toLowerCase(), tz])
);

const COMMON_UTC_OFFSETS = [
  'UTC-12', 'UTC-11', 'UTC-10', 'UTC-9:30', 'UTC-9', 'UTC-8', 'UTC-7',
  'UTC-6', 'UTC-5', 'UTC-4', 'UTC-3:30', 'UTC-3', 'UTC-2', 'UTC-1',
  'UTC',
  'UTC+1', 'UTC+2', 'UTC+3', 'UTC+3:30', 'UTC+4', 'UTC+4:30',
  'UTC+5', 'UTC+5:30', 'UTC+5:45', 'UTC+6', 'UTC+6:30', 'UTC+7',
  'UTC+8', 'UTC+8:45', 'UTC+9', 'UTC+9:30', 'UTC+10', 'UTC+10:30',
  'UTC+11', 'UTC+12', 'UTC+12:45', 'UTC+13', 'UTC+14',
];

const POPULAR_IANA_ZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'Australia/Sydney',
];

const dtfCache = new Map();

function pad2(value) {
  return String(value).padStart(2, '0');
}

function getIanaFormatter(timeZone) {
  let formatter = dtfCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    dtfCache.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Formats a signed minute offset as a canonical UTC offset label (e.g., `UTC+4`, `UTC-5:30`, `UTC`).
 */
export function formatUtcOffsetLabel(offsetMinutes) {
  if (offsetMinutes === 0) {
    return 'UTC';
  }
  const sign = offsetMinutes > 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return minutes === 0 ? `UTC${sign}${hours}` : `UTC${sign}${hours}:${pad2(minutes)}`;
}

/**
 * Parses a fixed UTC offset (e.g. `UTC+4`, `utc-5:30`, `GMT+2`, `+4`, `UTC`)
 * or an IANA timezone name (e.g. `America/New_York`).
 */
export function parseTimezone(rawInput) {
  const input = String(rawInput ?? '').trim();
  if (!input) {
    throw new InputValidationError('Timezone cannot be empty. Try `UTC+4`, `UTC-5`, or `America/New_York`.');
  }

  const upper = input.toUpperCase();
  if (upper === 'UTC' || upper === 'GMT' || upper === 'Z') {
    return {
      type: 'offset',
      label: 'UTC',
      offsetMinutes: 0,
    };
  }

  const offsetMatch = /^(?:(?:UTC|GMT)\s*)?([+-])\s*(\d{1,2})(?::(\d{2}))?$/i.exec(input);
  if (offsetMatch) {
    const sign = offsetMatch[1] === '-' ? -1 : 1;
    const hours = Number.parseInt(offsetMatch[2], 10);
    const minutes = offsetMatch[3] ? Number.parseInt(offsetMatch[3], 10) : 0;

    if (minutes > 59) {
      throw new InputValidationError(`Invalid minute value in timezone "${input}". Minutes must be between 00 and 59.`);
    }

    const totalMinutes = sign * (hours * 60 + minutes);
    if (totalMinutes < -12 * 60 || totalMinutes > 14 * 60) {
      throw new InputValidationError(`Timezone offset "${input}" is out of range. Valid range is UTC-12:00 to UTC+14:00.`);
    }

    return {
      type: 'offset',
      label: formatUtcOffsetLabel(totalMinutes),
      offsetMinutes: totalMinutes,
    };
  }

  const normalizedIanaKey = input.replace(/\s+/g, '_').toLowerCase();
  const canonicalIana = IANA_LOOKUP.get(normalizedIanaKey);
  if (canonicalIana) {
    return {
      type: 'iana',
      label: canonicalIana,
      offsetMinutes: null,
    };
  }

  throw new InputValidationError(
    `Unknown timezone "${input}". Use a UTC offset like \`UTC+4\`, \`UTC-5:30\`, or an IANA timezone like \`America/New_York\`.`
  );
}

/**
 * Parses one or more 24-hour `HH:MM` times separated by commas, spaces, or semicolons.
 * Returns a deduplicated, chronologically sorted array of `HH:MM` strings.
 */
export function parseTimesList(rawInput) {
  const input = String(rawInput ?? '').trim();
  if (!input) {
    throw new InputValidationError('Please provide at least one time in 24-hour `HH:MM` format (e.g. `14:00, 18:00`).');
  }

  const tokens = input.split(/[\s,;]+/).filter(Boolean);
  if (tokens.length === 0) {
    throw new InputValidationError('Please provide at least one time in 24-hour `HH:MM` format.');
  }

  const uniqueTimes = new Set();
  for (const token of tokens) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(token);
    if (!match) {
      throw new InputValidationError(
        `Invalid time "${token}". Use 24-hour \`HH:MM\` format, e.g. \`14:00\` or \`09:30, 18:00\`.`
      );
    }

    const hour = Number.parseInt(match[1], 10);
    const minute = Number.parseInt(match[2], 10);

    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      throw new InputValidationError(
        `Invalid time "${token}". Hours must be 00-23 and minutes must be 00-59.`
      );
    }

    uniqueTimes.add(`${pad2(hour)}:${pad2(minute)}`);
  }

  if (uniqueTimes.size > MAX_TIMES_PER_USER) {
    throw new InputValidationError(`You can schedule at most ${MAX_TIMES_PER_USER} ping times per day.`);
  }

  return Array.from(uniqueTimes).sort();
}

/**
 * Computes `{ localDate: 'YYYY-MM-DD', localTime: 'HH:MM' }` for a given Date and timezone spec.
 * Accepts either DB row shape (`timezone_type`, `timezone_label`, `offset_minutes`)
 * or parser output shape (`type`, `label`, `offsetMinutes`).
 */
export function getLocalDateTime(date, tzSpec) {
  const type = tzSpec.timezone_type ?? tzSpec.type;
  const label = tzSpec.timezone_label ?? tzSpec.label;
  const offsetMinutes = tzSpec.offset_minutes ?? tzSpec.offsetMinutes;

  if (type === 'offset') {
    const shifted = new Date(date.getTime() + offsetMinutes * 60_000);
    const year = shifted.getUTCFullYear();
    const month = pad2(shifted.getUTCMonth() + 1);
    const day = pad2(shifted.getUTCDate());
    const hour = pad2(shifted.getUTCHours());
    const minute = pad2(shifted.getUTCMinutes());
    return {
      localDate: `${year}-${month}-${day}`,
      localTime: `${hour}:${minute}`,
    };
  }

  const formatter = getIanaFormatter(label);
  const parts = formatter.formatToParts(date);
  const partMap = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      partMap[part.type] = part.value;
    }
  }

  const hour = partMap.hour === '24' ? '00' : partMap.hour;
  return {
    localDate: `${partMap.year}-${partMap.month}-${partMap.day}`,
    localTime: `${hour}:${partMap.minute}`,
  };
}

/**
 * Returns up to 25 Discord slash-command autocomplete choices matching `query`.
 */
export function getTimezoneAutocompleteChoices(query = '') {
  const needle = String(query).trim().toLowerCase();

  if (!needle) {
    const defaults = [
      'UTC', 'UTC+1', 'UTC+2', 'UTC+3', 'UTC+4', 'UTC+5:30', 'UTC+8', 'UTC+9',
      'UTC-8', 'UTC-7', 'UTC-6', 'UTC-5', 'UTC-4', 'UTC-3',
      ...POPULAR_IANA_ZONES,
    ].slice(0, 25);

    return defaults.map((tz) => ({ name: tz, value: tz }));
  }

  const matches = [];
  for (const offset of COMMON_UTC_OFFSETS) {
    if (offset.toLowerCase().includes(needle)) {
      matches.push(offset);
    }
  }
  for (const iana of IANA_TIMEZONES) {
    if (iana.toLowerCase().includes(needle)) {
      matches.push(iana);
    }
    if (matches.length >= 25) {
      break;
    }
  }

  return matches.slice(0, 25).map((tz) => ({ name: tz, value: tz }));
}
