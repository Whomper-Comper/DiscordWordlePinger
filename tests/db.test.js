import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabase } from '../src/db.js';
import { parseTimezone } from '../src/timezone.js';

function createTempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wordle-pinger-db-'));
  return { dir, dbPath: path.join(dir, 'test.db') };
}

for (const forceJson of [false, true]) {
  const label = forceJson ? 'json-fallback' : 'sqlite';

  test(`[${label}] database persists guild channels and user schedules across restart (reopen)`, () => {
    const { dir, dbPath } = createTempDbPath();
    try {
      const db1 = createDatabase(dbPath, { forceJson });
      db1.setGuildChannel('guild-1', 'chan-1', 'admin-1');
      db1.upsertUserSchedule('guild-1', 'user-1', parseTimezone('UTC+4'), ['14:00', '18:00']);
      const firstSchedule = db1.getUserSchedule('guild-1', 'user-1');
      db1.markTimesSent([firstSchedule.times[0].id], '2026-12-01');
      db1.close();

      const db2 = createDatabase(dbPath, { forceJson });
      const channel = db2.getGuildChannel('guild-1');
      assert.equal(channel.channel_id, 'chan-1');

      const loaded = db2.getUserSchedule('guild-1', 'user-1');
      assert.equal(loaded.timezone_label, 'UTC+4');
      assert.equal(loaded.offset_minutes, 240);
      assert.deepEqual(
        loaded.times.map((t) => ({ time: t.time_hhmm, sent: t.last_sent_local_date })),
        [
          { time: '14:00', sent: '2026-12-01' },
          { time: '18:00', sent: null },
        ]
      );
      db2.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`[${label}] upsertUserSchedule preserves last_sent_local_date when timezone stays same, resets on TZ change`, () => {
    const db = createDatabase(':memory:', { forceJson });
    try {
      db.setGuildChannel('g1', 'c1', 'admin');
      const s1 = db.upsertUserSchedule('g1', 'u1', parseTimezone('UTC+4'), ['14:00']);
      db.markTimesSent([s1.times[0].id], '2026-12-01');

      const s2 = db.upsertUserSchedule('g1', 'u1', parseTimezone('UTC+4'), ['14:00', '18:00']);
      assert.equal(s2.times[0].last_sent_local_date, '2026-12-01');
      assert.equal(s2.times[1].last_sent_local_date, null);

      const s3 = db.upsertUserSchedule('g1', 'u1', parseTimezone('UTC+2'), ['14:00', '18:00']);
      assert.equal(s3.times[0].last_sent_local_date, null);
      assert.equal(s3.times[1].last_sent_local_date, null);
    } finally {
      db.close();
    }
  });

  test(`[${label}] removeUserTimes removes individual times and cleans up header when empty`, () => {
    const db = createDatabase(':memory:', { forceJson });
    try {
      db.setGuildChannel('g1', 'c1', 'admin');
      db.upsertUserSchedule('g1', 'u1', parseTimezone('UTC+4'), ['14:00', '18:00']);

      const partial = db.removeUserTimes('g1', 'u1', ['18:00', '22:00']);
      assert.equal(partial.hadSchedule, true);
      assert.deepEqual(partial.removedTimes, ['18:00']);
      assert.deepEqual(partial.remainingTimes, ['14:00']);

      const finalRemoval = db.removeUserTimes('g1', 'u1', ['14:00']);
      assert.deepEqual(finalRemoval.removedTimes, ['14:00']);
      assert.deepEqual(finalRemoval.remainingTimes, []);
      assert.equal(db.getUserSchedule('g1', 'u1'), null);
    } finally {
      db.close();
    }
  });
}
