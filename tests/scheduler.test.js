import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../src/db.js';
import { processDuePings } from '../src/scheduler.js';
import { parseTimezone } from '../src/timezone.js';

function createMockClient() {
  const sentMessages = [];
  const channel = {
    isTextBased: () => true,
    async send(payload) {
      sentMessages.push(payload);
      return payload;
    },
  };

  return {
    sentMessages,
    client: {
      channels: {
        cache: new Map([['chan-1', channel]]),
        async fetch(id) {
          if (id === 'chan-1') return channel;
          throw new Error('Unknown channel');
        },
      },
    },
  };
}

test('pings UTC+4 user at 14:00 and 18:00 UTC+4 and prevents duplicate pings on same day', async () => {
  const db = createDatabase(':memory:');
  const { client, sentMessages } = createMockClient();

  try {
    db.setGuildChannel('guild-1', 'chan-1', 'admin-1');
    db.upsertUserSchedule('guild-1', 'user-1', parseTimezone('UTC+4'), ['14:00', '18:00']);

    // 10:00 UTC == 14:00 UTC+4
    const at1400Local = new Date('2026-12-01T10:00:15.000Z');
    const first = await processDuePings({ db, client, now: at1400Local });
    assert.deepEqual(first, { sentMessages: 1, pingedUsers: 1 });
    assert.equal(sentMessages.length, 1);
    assert.match(sentMessages[0].content, /^<@user-1>/);
    assert.deepEqual(sentMessages[0].allowedMentions, { users: ['user-1'] });

    // Re-running within the same minute (e.g. bot restarted 20s later) must NOT double-ping
    const at1400Retry = new Date('2026-12-01T10:00:45.000Z');
    const dup = await processDuePings({ db, client, now: at1400Retry });
    assert.deepEqual(dup, { sentMessages: 0, pingedUsers: 0 });

    // 14:00 UTC == 18:00 UTC+4
    const at1800Local = new Date('2026-12-01T14:00:05.000Z');
    const second = await processDuePings({ db, client, now: at1800Local });
    assert.deepEqual(second, { sentMessages: 1, pingedUsers: 1 });
    assert.equal(sentMessages.length, 2);

    // Next day 10:00 UTC == 14:00 UTC+4 fires again forever
    const nextDay = new Date('2026-12-02T10:00:00.000Z');
    const third = await processDuePings({ db, client, now: nextDay });
    assert.deepEqual(third, { sentMessages: 1, pingedUsers: 1 });
    assert.equal(sentMessages.length, 3);
  } finally {
    db.close();
  }
});

test('batches overlapping pings into at most 3 user mentions per message', async () => {
  const db = createDatabase(':memory:');
  const { client, sentMessages } = createMockClient();

  try {
    db.setGuildChannel('guild-1', 'chan-1', 'admin-1');

    // 7 users overlapping at 10:00 UTC (some in UTC+4 at 14:00, some in UTC at 10:00)
    for (let i = 1; i <= 4; i++) {
      db.upsertUserSchedule('guild-1', `u${i}`, parseTimezone('UTC+4'), ['14:00']);
    }
    for (let i = 5; i <= 7; i++) {
      db.upsertUserSchedule('guild-1', `u${i}`, parseTimezone('UTC'), ['10:00']);
    }

    const res = await processDuePings({
      db,
      client,
      now: new Date('2026-12-01T10:00:00.000Z'),
    });

    assert.deepEqual(res, { sentMessages: 3, pingedUsers: 7 });
    assert.equal(sentMessages.length, 3);
    assert.deepEqual(sentMessages[0].allowedMentions.users, ['u1', 'u2', 'u3']);
    assert.deepEqual(sentMessages[1].allowedMentions.users, ['u4', 'u5', 'u6']);
    assert.deepEqual(sentMessages[2].allowedMentions.users, ['u7']);
  } finally {
    db.close();
  }
});

test('skips guilds without a configured channel cleanly', async () => {
  const db = createDatabase(':memory:');
  const { client, sentMessages } = createMockClient();

  try {
    db.upsertUserSchedule('guild-no-chan', 'u1', parseTimezone('UTC+4'), ['14:00']);
    const res = await processDuePings({
      db,
      client,
      now: new Date('2026-12-01T10:00:00.000Z'),
    });
    assert.deepEqual(res, { sentMessages: 0, pingedUsers: 0 });
    assert.equal(sentMessages.length, 0);
  } finally {
    db.close();
  }
});
