import { MAX_PINGS_PER_MESSAGE } from './config.js';
import { getLocalDateTime } from './timezone.js';

/**
 * Splits an array into consecutive chunks of at most `size` items.
 */
export function chunkArray(items, size = MAX_PINGS_PER_MESSAGE) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Evaluates all active schedules against `now` and sends due pings grouped by guild channel
 * in batches of at most `maxPingsPerMessage` (default 3) mentions per message.
 */
export async function processDuePings({
  db,
  client,
  now = new Date(),
  pingMessage = 'Daily Wordle reminder!',
  maxPingsPerMessage = MAX_PINGS_PER_MESSAGE,
  logger = console,
}) {
  const rows = db.getAllActiveSchedules();
  if (rows.length === 0) {
    return { sentMessages: 0, pingedUsers: 0 };
  }

  // Group due rows by guild + channel, deduplicating per user within the same tick.
  const guildBatches = new Map();

  for (const row of rows) {
    let local;
    try {
      local = getLocalDateTime(now, row);
    } catch (err) {
      logger.error(`[scheduler] Failed timezone calc for user ${row.user_id} (${row.timezone_label}):`, err);
      continue;
    }

    if (row.time_hhmm !== local.localTime || row.last_sent_local_date === local.localDate) {
      continue;
    }

    const batchKey = `${row.guild_id}:${row.channel_id}`;
    let guildGroup = guildBatches.get(batchKey);
    if (!guildGroup) {
      guildGroup = {
        guildId: row.guild_id,
        channelId: row.channel_id,
        users: new Map(),
      };
      guildBatches.set(batchKey, guildGroup);
    }

    let userEntry = guildGroup.users.get(row.user_id);
    if (!userEntry) {
      userEntry = {
        userId: row.user_id,
        localDate: local.localDate,
        timeIds: [],
      };
      guildGroup.users.set(row.user_id, userEntry);
    }
    userEntry.timeIds.push(row.id);
  }

  let sentMessages = 0;
  let pingedUsers = 0;

  for (const group of guildBatches.values()) {
    let channel = client.channels.cache.get(group.channelId);
    if (!channel) {
      try {
        channel = await client.channels.fetch(group.channelId);
      } catch (err) {
        logger.error(
          `[scheduler] Unable to fetch channel ${group.channelId} for guild ${group.guildId}:`,
          err.message
        );
        continue;
      }
    }

    if (!channel || !channel.isTextBased?.()) {
      logger.warn(`[scheduler] Channel ${group.channelId} in guild ${group.guildId} is missing or not text-based.`);
      continue;
    }

    const dueUsers = Array.from(group.users.values());
    const chunks = chunkArray(dueUsers, maxPingsPerMessage);

    for (const chunk of chunks) {
      const userIds = chunk.map((entry) => entry.userId);
      const mentions = userIds.map((id) => `<@${id}>`).join(' ');
      const content = `${mentions} ${pingMessage}`.trim();

      try {
        await channel.send({
          content,
          allowedMentions: { users: userIds },
        });
      } catch (err) {
        logger.error(
          `[scheduler] Failed sending ping batch to channel ${group.channelId} (guild ${group.guildId}):`,
          err.message
        );
        continue;
      }

      // Group IDs by localDate before marking sent (handles users crossing UTC date lines in one batch).
      const idsByDate = new Map();
      for (const entry of chunk) {
        const list = idsByDate.get(entry.localDate) ?? [];
        list.push(...entry.timeIds);
        idsByDate.set(entry.localDate, list);
      }

      for (const [localDate, ids] of idsByDate.entries()) {
        db.markTimesSent(ids, localDate);
      }

      sentMessages += 1;
      pingedUsers += chunk.length;
    }
  }

  return { sentMessages, pingedUsers };
}

/**
 * Starts a minute-aligned scheduler loop with an immediate startup check.
 * Returns a `stop()` function for graceful shutdown.
 */
export function startScheduler({ db, client, pingMessage, logger = console }) {
  let stopped = false;
  let timer = null;
  let running = false;

  async function runTick() {
    if (stopped || running) {
      return;
    }
    running = true;
    try {
      await processDuePings({ db, client, now: new Date(), pingMessage, logger });
    } catch (err) {
      logger.error('[scheduler] Unexpected error during tick:', err);
    } finally {
      running = false;
    }
  }

  function scheduleNextTick() {
    if (stopped) {
      return;
    }
    const nowMs = Date.now();
    // Align to ~250ms past the start of the next UTC minute to prevent timer drift.
    const delayMs = 60_000 - (nowMs % 60_000) + 250;
    timer = setTimeout(async () => {
      await runTick();
      scheduleNextTick();
    }, delayMs);
  }

  // Run immediately on boot in case the bot started during a scheduled minute.
  void runTick();
  scheduleNextTick();

  return {
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
    triggerNow: runTick,
  };
}
