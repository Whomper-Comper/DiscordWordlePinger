import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

function loadDatabaseSync() {
  try {
    const mod = require('node:sqlite');
    return mod.DatabaseSync ?? null;
  } catch {
    return null;
  }
}

/**
 * Creates a persistent SQLite database using `node:sqlite`, or falls back to
 * an atomic JSON file store on Node versions where `node:sqlite` is unavailable (<22.13).
 */
export function createDatabase(dbPath, { forceJson = false, logger = console } = {}) {
  const DatabaseSync = forceJson ? null : loadDatabaseSync();
  if (DatabaseSync) {
    return createSqliteDatabase(dbPath, DatabaseSync);
  }

  const jsonPath =
    dbPath === ':memory:'
      ? ':memory:'
      : dbPath.endsWith('.json')
        ? dbPath
        : `${dbPath}.json`;

  if (!forceJson) {
    logger.warn(
      `[db] Built-in node:sqlite unavailable on Node ${process.version}; using atomic JSON persistence at ${jsonPath}.`
    );
  }

  return createJsonDatabase(jsonPath);
}

function createSqliteDatabase(dbPath, DatabaseSync) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS guild_settings (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_schedules (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      timezone_type TEXT NOT NULL CHECK (timezone_type IN ('offset', 'iana')),
      timezone_label TEXT NOT NULL,
      offset_minutes INTEGER,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (guild_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS user_ping_times (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      time_hhmm TEXT NOT NULL,
      last_sent_local_date TEXT,
      UNIQUE (guild_id, user_id, time_hhmm),
      FOREIGN KEY (guild_id, user_id)
        REFERENCES user_schedules(guild_id, user_id)
        ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_ping_times_guild_user
      ON user_ping_times (guild_id, user_id);
  `);

  const stmts = {
    upsertGuildChannel: db.prepare(`
      INSERT INTO guild_settings (guild_id, channel_id, updated_by, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (guild_id) DO UPDATE SET
        channel_id = excluded.channel_id,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `),
    getGuildChannel: db.prepare(`
      SELECT guild_id, channel_id, updated_by, updated_at
      FROM guild_settings
      WHERE guild_id = ?
    `),
    getUserScheduleHeader: db.prepare(`
      SELECT guild_id, user_id, timezone_type, timezone_label, offset_minutes, updated_at
      FROM user_schedules
      WHERE guild_id = ? AND user_id = ?
    `),
    getUserTimes: db.prepare(`
      SELECT id, time_hhmm, last_sent_local_date
      FROM user_ping_times
      WHERE guild_id = ? AND user_id = ?
      ORDER BY time_hhmm ASC
    `),
    upsertUserScheduleHeader: db.prepare(`
      INSERT INTO user_schedules (guild_id, user_id, timezone_type, timezone_label, offset_minutes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (guild_id, user_id) DO UPDATE SET
        timezone_type = excluded.timezone_type,
        timezone_label = excluded.timezone_label,
        offset_minutes = excluded.offset_minutes,
        updated_at = excluded.updated_at
    `),
    deleteUserTimes: db.prepare(`
      DELETE FROM user_ping_times
      WHERE guild_id = ? AND user_id = ?
    `),
    deleteSingleUserTime: db.prepare(`
      DELETE FROM user_ping_times
      WHERE guild_id = ? AND user_id = ? AND time_hhmm = ?
    `),
    insertUserTime: db.prepare(`
      INSERT INTO user_ping_times (guild_id, user_id, time_hhmm, last_sent_local_date)
      VALUES (?, ?, ?, ?)
    `),
    deleteUserScheduleHeader: db.prepare(`
      DELETE FROM user_schedules
      WHERE guild_id = ? AND user_id = ?
    `),
    getGuildScheduleHeaders: db.prepare(`
      SELECT guild_id, user_id, timezone_type, timezone_label, offset_minutes, updated_at
      FROM user_schedules
      WHERE guild_id = ?
      ORDER BY user_id ASC
    `),
    getAllActiveSchedules: db.prepare(`
      SELECT
        t.id,
        t.guild_id,
        t.user_id,
        t.time_hhmm,
        t.last_sent_local_date,
        s.timezone_type,
        s.timezone_label,
        s.offset_minutes,
        g.channel_id
      FROM user_ping_times t
      INNER JOIN user_schedules s
        ON s.guild_id = t.guild_id AND s.user_id = t.user_id
      INNER JOIN guild_settings g
        ON g.guild_id = t.guild_id
      ORDER BY t.guild_id ASC, t.user_id ASC, t.time_hhmm ASC
    `),
    markTimeSent: db.prepare(`
      UPDATE user_ping_times
      SET last_sent_local_date = ?
      WHERE id = ?
    `),
  };

  function runInTransaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  return {
    backend: 'sqlite',

    setGuildChannel(guildId, channelId, updatedBy) {
      const nowIso = new Date().toISOString();
      stmts.upsertGuildChannel.run(guildId, channelId, updatedBy, nowIso);
      return stmts.getGuildChannel.get(guildId);
    },

    getGuildChannel(guildId) {
      return stmts.getGuildChannel.get(guildId) ?? null;
    },

    upsertUserSchedule(guildId, userId, tzSpec, times) {
      const nowIso = new Date().toISOString();
      return runInTransaction(() => {
        const existingHeader = stmts.getUserScheduleHeader.get(guildId, userId);
        const existingTimes = stmts.getUserTimes.all(guildId, userId);
        const sameTimezone =
          existingHeader && existingHeader.timezone_label === tzSpec.label;

        const preservedSentMap = new Map();
        if (sameTimezone) {
          for (const row of existingTimes) {
            preservedSentMap.set(row.time_hhmm, row.last_sent_local_date);
          }
        }

        stmts.upsertUserScheduleHeader.run(
          guildId,
          userId,
          tzSpec.type,
          tzSpec.label,
          tzSpec.offsetMinutes,
          nowIso
        );

        stmts.deleteUserTimes.run(guildId, userId);
        for (const timeHhmm of times) {
          const lastSent = preservedSentMap.get(timeHhmm) ?? null;
          stmts.insertUserTime.run(guildId, userId, timeHhmm, lastSent);
        }

        const header = stmts.getUserScheduleHeader.get(guildId, userId);
        const savedTimes = stmts.getUserTimes.all(guildId, userId);
        return { ...header, times: savedTimes };
      });
    },

    getUserSchedule(guildId, userId) {
      const header = stmts.getUserScheduleHeader.get(guildId, userId);
      if (!header) {
        return null;
      }
      const times = stmts.getUserTimes.all(guildId, userId);
      return { ...header, times };
    },

    getGuildSchedules(guildId) {
      const headers = stmts.getGuildScheduleHeaders.all(guildId);
      return headers.map((header) => ({
        ...header,
        times: stmts.getUserTimes.all(guildId, header.user_id),
      }));
    },

    removeUserTimes(guildId, userId, timesToRemove) {
      return runInTransaction(() => {
        const existing = stmts.getUserTimes.all(guildId, userId);
        if (existing.length === 0) {
          return { hadSchedule: false, removedTimes: [], remainingTimes: [] };
        }

        const existingSet = new Set(existing.map((row) => row.time_hhmm));
        const removedTimes = [];
        for (const time of timesToRemove) {
          if (existingSet.has(time)) {
            stmts.deleteSingleUserTime.run(guildId, userId, time);
            removedTimes.push(time);
          }
        }

        const remainingRows = stmts.getUserTimes.all(guildId, userId);
        if (remainingRows.length === 0) {
          stmts.deleteUserScheduleHeader.run(guildId, userId);
        }

        return {
          hadSchedule: true,
          removedTimes,
          remainingTimes: remainingRows.map((row) => row.time_hhmm),
        };
      });
    },

    clearUserSchedule(guildId, userId) {
      return runInTransaction(() => {
        const existing = stmts.getUserTimes.all(guildId, userId);
        const result = stmts.deleteUserScheduleHeader.run(guildId, userId);
        return {
          hadSchedule: result.changes > 0,
          removedTimes: existing.map((row) => row.time_hhmm),
        };
      });
    },

    getAllActiveSchedules() {
      return stmts.getAllActiveSchedules.all();
    },

    markTimesSent(ids, localDate) {
      if (!ids || ids.length === 0) {
        return;
      }
      runInTransaction(() => {
        for (const id of ids) {
          stmts.markTimeSent.run(localDate, id);
        }
      });
    },

    close() {
      db.close();
    },
  };
}

function createJsonDatabase(jsonPath) {
  const isMemory = jsonPath === ':memory:';
  let state = {
    nextId: 1,
    guildSettings: {},
    userSchedules: {},
  };

  if (!isMemory) {
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    if (fs.existsSync(jsonPath)) {
      const raw = fs.readFileSync(jsonPath, 'utf8');
      if (raw.trim()) {
        const parsed = JSON.parse(raw);
        state = {
          nextId: parsed.nextId ?? 1,
          guildSettings: parsed.guildSettings ?? {},
          userSchedules: parsed.userSchedules ?? {},
        };
      }
    }
  }

  function persist() {
    if (isMemory) {
      return;
    }
    const tmpPath = `${jsonPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpPath, jsonPath);
  }

  function scheduleKey(guildId, userId) {
    return `${guildId}:${userId}`;
  }

  function cloneSchedule(entry) {
    return {
      ...entry,
      times: entry.times.map((t) => ({ ...t })),
    };
  }

  return {
    backend: 'json',

    setGuildChannel(guildId, channelId, updatedBy) {
      const record = {
        guild_id: guildId,
        channel_id: channelId,
        updated_by: updatedBy,
        updated_at: new Date().toISOString(),
      };
      state.guildSettings[guildId] = record;
      persist();
      return { ...record };
    },

    getGuildChannel(guildId) {
      const record = state.guildSettings[guildId];
      return record ? { ...record } : null;
    },

    upsertUserSchedule(guildId, userId, tzSpec, times) {
      const key = scheduleKey(guildId, userId);
      const existing = state.userSchedules[key];
      const sameTimezone = existing && existing.timezone_label === tzSpec.label;

      const preservedSentMap = new Map();
      if (sameTimezone) {
        for (const t of existing.times) {
          preservedSentMap.set(t.time_hhmm, t.last_sent_local_date);
        }
      }

      const nextEntry = {
        guild_id: guildId,
        user_id: userId,
        timezone_type: tzSpec.type,
        timezone_label: tzSpec.label,
        offset_minutes: tzSpec.offsetMinutes,
        updated_at: new Date().toISOString(),
        times: times.map((timeHhmm) => ({
          id: state.nextId++,
          time_hhmm: timeHhmm,
          last_sent_local_date: preservedSentMap.get(timeHhmm) ?? null,
        })),
      };

      state.userSchedules[key] = nextEntry;
      persist();
      return cloneSchedule(nextEntry);
    },

    getUserSchedule(guildId, userId) {
      const entry = state.userSchedules[scheduleKey(guildId, userId)];
      return entry ? cloneSchedule(entry) : null;
    },

    getGuildSchedules(guildId) {
      return Object.values(state.userSchedules)
        .filter((entry) => entry.guild_id === guildId)
        .sort((a, b) => a.user_id.localeCompare(b.user_id))
        .map(cloneSchedule);
    },

    removeUserTimes(guildId, userId, timesToRemove) {
      const key = scheduleKey(guildId, userId);
      const entry = state.userSchedules[key];
      if (!entry || entry.times.length === 0) {
        return { hadSchedule: false, removedTimes: [], remainingTimes: [] };
      }

      const removeSet = new Set(timesToRemove);
      const removedTimes = [];
      const keptTimes = [];
      for (const t of entry.times) {
        if (removeSet.has(t.time_hhmm)) {
          removedTimes.push(t.time_hhmm);
        } else {
          keptTimes.push(t);
        }
      }

      if (keptTimes.length === 0) {
        delete state.userSchedules[key];
      } else {
        entry.times = keptTimes;
      }

      persist();
      return {
        hadSchedule: true,
        removedTimes,
        remainingTimes: keptTimes.map((t) => t.time_hhmm),
      };
    },

    clearUserSchedule(guildId, userId) {
      const key = scheduleKey(guildId, userId);
      const entry = state.userSchedules[key];
      if (!entry) {
        return { hadSchedule: false, removedTimes: [] };
      }

      const removedTimes = entry.times.map((t) => t.time_hhmm);
      delete state.userSchedules[key];
      persist();
      return { hadSchedule: true, removedTimes };
    },

    getAllActiveSchedules() {
      const rows = [];
      for (const entry of Object.values(state.userSchedules)) {
        const guildSetting = state.guildSettings[entry.guild_id];
        if (!guildSetting) {
          continue;
        }
        for (const t of entry.times) {
          rows.push({
            id: t.id,
            guild_id: entry.guild_id,
            user_id: entry.user_id,
            time_hhmm: t.time_hhmm,
            last_sent_local_date: t.last_sent_local_date,
            timezone_type: entry.timezone_type,
            timezone_label: entry.timezone_label,
            offset_minutes: entry.offset_minutes,
            channel_id: guildSetting.channel_id,
          });
        }
      }
      return rows.sort((a, b) =>
        a.guild_id.localeCompare(b.guild_id) ||
        a.user_id.localeCompare(b.user_id) ||
        a.time_hhmm.localeCompare(b.time_hhmm)
      );
    },

    markTimesSent(ids, localDate) {
      if (!ids || ids.length === 0) {
        return;
      }
      const idSet = new Set(ids);
      for (const entry of Object.values(state.userSchedules)) {
        for (const t of entry.times) {
          if (idSet.has(t.id)) {
            t.last_sent_local_date = localDate;
          }
        }
      }
      persist();
    },

    close() {},
  };
}
