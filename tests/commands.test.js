import test from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { createDatabase } from '../src/db.js';
import * as channelCmd from '../src/commands/channel.js';
import * as setupCmd from '../src/commands/setup.js';
import * as schedulesCmd from '../src/commands/schedules.js';
import * as stopCmd from '../src/commands/stop.js';

function createMockInteraction({
  guildId = 'guild-1',
  userId = 'user-1',
  hasManageGuild = false,
  strings = {},
  channelOption = null,
} = {}) {
  const replies = [];
  return {
    replies,
    guildId,
    user: { id: userId },
    memberPermissions: {
      has: (perm) => perm === PermissionFlagsBits.ManageGuild ? hasManageGuild : false,
    },
    guild: {
      members: {
        me: { id: 'bot-1' },
      },
    },
    options: {
      getString: (name) => strings[name] ?? null,
      getChannel: () => channelOption,
    },
    async reply(payload) {
      replies.push(payload);
      return payload;
    },
  };
}

test('/setup requires /channel to be configured first', async () => {
  const db = createDatabase(':memory:');
  try {
    const interaction = createMockInteraction({
      strings: { timezone: 'UTC+4', times: '14:00, 18:00' },
    });

    await setupCmd.execute(interaction, { db });
    assert.equal(interaction.replies.length, 1);
    assert.equal(interaction.replies[0].flags, MessageFlags.Ephemeral);
    assert.match(interaction.replies[0].content, /\/channel/);
  } finally {
    db.close();
  }
});

test('/channel enforces Manage Server permission and saves channel', async () => {
  const db = createDatabase(':memory:');
  try {
    const targetChannel = {
      id: 'chan-99',
      isThread: () => false,
      permissionsFor: () => ({ has: () => true }),
    };

    const nonAdmin = createMockInteraction({
      hasManageGuild: false,
      channelOption: targetChannel,
    });
    await channelCmd.execute(nonAdmin, { db });
    assert.match(nonAdmin.replies[0].content, /Manage Server/);
    assert.equal(db.getGuildChannel('guild-1'), null);

    const admin = createMockInteraction({
      hasManageGuild: true,
      channelOption: targetChannel,
    });
    await channelCmd.execute(admin, { db });
    assert.match(admin.replies[0].content, /<#chan-99>/);
    assert.equal(db.getGuildChannel('guild-1').channel_id, 'chan-99');
  } finally {
    db.close();
  }
});

test('/setup, /schedules, and /stop full command flow works end-to-end', async () => {
  const db = createDatabase(':memory:');
  try {
    db.setGuildChannel('guild-1', 'chan-1', 'admin-1');

    const setupInteraction = createMockInteraction({
      strings: { timezone: 'utc+4', times: '18:00, 14:00' },
    });
    await setupCmd.execute(setupInteraction, { db });
    assert.match(setupInteraction.replies[0].content, /UTC\+4/);
    assert.match(setupInteraction.replies[0].content, /`14:00`, `18:00`/);

    const schedulesInteraction = createMockInteraction();
    await schedulesCmd.execute(schedulesInteraction, { db });
    assert.match(schedulesInteraction.replies[0].content, /`UTC\+4`/);
    assert.match(schedulesInteraction.replies[0].content, /`14:00`/);
    assert.match(schedulesInteraction.replies[0].content, /`18:00`/);

    const stopPartial = createMockInteraction({ strings: { times: '14:00' } });
    await stopCmd.execute(stopPartial, { db });
    assert.match(stopPartial.replies[0].content, /Removed `14:00`/);
    assert.match(stopPartial.replies[0].content, /Remaining daily times: `18:00`/);

    const stopAll = createMockInteraction();
    await stopCmd.execute(stopAll, { db });
    assert.match(stopAll.replies[0].content, /Stopped all your daily pings/);
    assert.equal(db.getUserSchedule('guild-1', 'user-1'), null);
  } finally {
    db.close();
  }
});
