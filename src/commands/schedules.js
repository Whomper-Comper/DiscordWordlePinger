import {
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import { getLocalDateTime } from '../timezone.js';

export const data = new SlashCommandBuilder()
  .setName('schedules')
  .setDescription('View your active daily ping schedule (or server schedule overview).')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option
      .setName('scope')
      .setDescription('Show your own schedule or the server summary')
      .setRequired(false)
      .addChoices(
        { name: 'My schedule', value: 'me' },
        { name: 'Server summary', value: 'server' }
      )
  );

export async function execute(interaction, { db }) {
  const scope = interaction.options.getString('scope') ?? 'me';
  const guildChannel = db.getGuildChannel(interaction.guildId);
  const channelText = guildChannel ? `<#${guildChannel.channel_id}>` : '*Not configured (run `/channel`)*';

  if (scope === 'server') {
    const schedules = db.getGuildSchedules(interaction.guildId);
    if (schedules.length === 0) {
      await interaction.reply({
        content: `• **Ping Channel:** ${channelText}\nNo users have scheduled daily pings in this server yet.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const lines = schedules.slice(0, 25).map((entry) => {
      const times = entry.times.map((t) => `\`${t.time_hhmm}\``).join(', ');
      return `• <@${entry.user_id}> — \`${entry.timezone_label}\`: ${times}`;
    });
    const extra = schedules.length > 25 ? `\n*...and ${schedules.length - 25} more user(s).*` : '';

    await interaction.reply({
      content: [
        `**Server Ping Schedule Summary (${schedules.length} user${schedules.length === 1 ? '' : 's'})**`,
        `• **Ping Channel:** ${channelText}`,
        ...lines,
      ].join('\n') + extra,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { users: [] },
    });
    return;
  }

  const schedule = db.getUserSchedule(interaction.guildId, interaction.user.id);
  if (!schedule || schedule.times.length === 0) {
    await interaction.reply({
      content: `You do not have any daily pings scheduled yet. Use \`/setup\` to configure your timezone and times.\n• **Server Ping Channel:** ${channelText}`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const { localDate, localTime } = getLocalDateTime(new Date(), schedule);
  const timeLines = schedule.times.map((t) => {
    const sentToday = t.last_sent_local_date === localDate ? ' *(pinged today)*' : '';
    return `• \`${t.time_hhmm}\`${sentToday}`;
  });

  await interaction.reply({
    content: [
      `**Your Daily Ping Schedule**`,
      `• **Timezone:** \`${schedule.timezone_label}\` (current local time: \`${localDate} ${localTime}\`)`,
      `• **Ping Channel:** ${channelText}`,
      `**Times:**`,
      ...timeLines,
    ].join('\n'),
    flags: MessageFlags.Ephemeral,
  });
}
