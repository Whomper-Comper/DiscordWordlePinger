import {
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import {
  InputValidationError,
  getLocalDateTime,
  getTimezoneAutocompleteChoices,
  parseTimesList,
  parseTimezone,
} from '../timezone.js';

export const data = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Set your timezone and daily ping time(s) in 24-hour HH:MM format.')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option
      .setName('timezone')
      .setDescription('Your timezone (e.g. UTC+4, UTC-5:30, or America/New_York)')
      .setRequired(true)
      .setAutocomplete(true)
  )
  .addStringOption((option) =>
    option
      .setName('times')
      .setDescription('One or more 24h times in your timezone (e.g. 14:00, 18:00)')
      .setRequired(true)
  );

export async function autocomplete(interaction) {
  const focused = interaction.options.getFocused();
  await interaction.respond(getTimezoneAutocompleteChoices(focused));
}

export async function execute(interaction, { db }) {
  const guildChannel = db.getGuildChannel(interaction.guildId);
  if (!guildChannel) {
    await interaction.reply({
      content:
        'No ping channel has been configured for this server yet. Ask an admin with **Manage Server** to run `/channel` first.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const rawTimezone = interaction.options.getString('timezone', true);
  const rawTimes = interaction.options.getString('times', true);

  let tzSpec;
  let times;
  try {
    tzSpec = parseTimezone(rawTimezone);
    times = parseTimesList(rawTimes);
  } catch (err) {
    if (err instanceof InputValidationError) {
      await interaction.reply({
        content: err.message,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    throw err;
  }

  db.upsertUserSchedule(interaction.guildId, interaction.user.id, tzSpec, times);
  const { localDate, localTime } = getLocalDateTime(new Date(), tzSpec);
  const formattedTimes = times.map((t) => `\`${t}\``).join(', ');

  await interaction.reply({
    content: [
      `Saved your daily Wordle ping schedule!`,
      `• **Timezone:** \`${tzSpec.label}\` (current local time: \`${localDate} ${localTime}\`)`,
      `• **Daily Times:** ${formattedTimes}`,
      `• **Ping Channel:** <#${guildChannel.channel_id}>`,
    ].join('\n'),
    flags: MessageFlags.Ephemeral,
  });
}
