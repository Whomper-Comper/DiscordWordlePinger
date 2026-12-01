import {
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import { InputValidationError, parseTimesList } from '../timezone.js';

export const data = new SlashCommandBuilder()
  .setName('stop')
  .setDescription('Stop all your daily pings or remove specific ping time(s).')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option
      .setName('times')
      .setDescription('Optional specific time(s) to remove (e.g. 18:00). Omit to stop all.')
      .setRequired(false)
  );

export async function execute(interaction, { db }) {
  const rawTimes = interaction.options.getString('times');

  if (!rawTimes) {
    const result = db.clearUserSchedule(interaction.guildId, interaction.user.id);
    if (!result.hadSchedule) {
      await interaction.reply({
        content: 'You do not have any active daily pings to stop.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.reply({
      content: `Stopped all your daily pings (removed: ${result.removedTimes.map((t) => `\`${t}\``).join(', ')}).`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  let timesToRemove;
  try {
    timesToRemove = parseTimesList(rawTimes);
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

  const result = db.removeUserTimes(interaction.guildId, interaction.user.id, timesToRemove);
  if (!result.hadSchedule) {
    await interaction.reply({
      content: 'You do not have any active daily pings configured.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (result.removedTimes.length === 0) {
    await interaction.reply({
      content: `None of those times were in your schedule. Current times: ${result.remainingTimes.map((t) => `\`${t}\``).join(', ')}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const removedText = result.removedTimes.map((t) => `\`${t}\``).join(', ');
  const remainingText =
    result.remainingTimes.length > 0
      ? `Remaining daily times: ${result.remainingTimes.map((t) => `\`${t}\``).join(', ')}.`
      : 'You now have no remaining daily pings scheduled.';

  await interaction.reply({
    content: `Removed ${removedText}. ${remainingText}`,
    flags: MessageFlags.Ephemeral,
  });
}
