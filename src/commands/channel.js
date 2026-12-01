import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

export const data = new SlashCommandBuilder()
  .setName('channel')
  .setDescription('Set the channel where daily Wordle pings are sent (Manage Server only).')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((option) =>
    option
      .setName('target')
      .setDescription('Text channel where the bot will send daily pings')
      .setRequired(true)
      .addChannelTypes(
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
        ChannelType.PublicThread,
        ChannelType.PrivateThread
      )
  );

export async function execute(interaction, { db }) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({
      content: 'You need the **Manage Server** permission to configure the ping channel.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const target = interaction.options.getChannel('target', true);
  const botMember = interaction.guild?.members?.me;
  if (botMember) {
    const perms = target.permissionsFor(botMember);
    const sendPerm = target.isThread?.()
      ? PermissionFlagsBits.SendMessagesInThreads
      : PermissionFlagsBits.SendMessages;

    if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms?.has(sendPerm)) {
      await interaction.reply({
        content: `I don't have permission to view and send messages in <#${target.id}>. Please grant **View Channel** and **Send Messages** there first.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  }

  db.setGuildChannel(interaction.guildId, target.id, interaction.user.id);

  await interaction.reply({
    content: `Daily Wordle pings for this server will now be sent in <#${target.id}>.`,
    flags: MessageFlags.Ephemeral,
  });
}
