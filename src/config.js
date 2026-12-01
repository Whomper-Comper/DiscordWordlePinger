import 'dotenv/config';

export const MAX_PINGS_PER_MESSAGE = 3;
export const MAX_TIMES_PER_USER = 24;

/**
 * Loads runtime configuration from environment variables.
 * `clientId` is optional for bot startup because `ClientReady` discovers `readyClient.application.id`.
 */
export function loadConfig({ requireDiscord = false, requireClientId = false } = {}) {
  const discordToken =
    process.env.DISCORD_TOKEN?.trim() ||
    process.env.BOT_TOKEN?.trim() ||
    process.env.TOKEN?.trim() ||
    '';
  const clientId =
    process.env.CLIENT_ID?.trim() ||
    process.env.APPLICATION_ID?.trim() ||
    '';
  const guildId = process.env.GUILD_ID?.trim() || '';
  const autoDeployCommands = (process.env.AUTO_DEPLOY_COMMANDS ?? 'true').toLowerCase() !== 'false';
  const dbPath = process.env.DB_PATH?.trim() || './data/wordle-pinger.db';
  const pingMessage = process.env.PING_MESSAGE?.trim() || 'Daily Wordle reminder!';

  if (requireDiscord && !discordToken) {
    throw new Error('Missing DISCORD_TOKEN environment variable.');
  }
  if (requireClientId && !clientId) {
    throw new Error('Missing CLIENT_ID environment variable.');
  }

  return {
    discordToken,
    clientId,
    guildId,
    autoDeployCommands,
    dbPath,
    pingMessage,
  };
}
