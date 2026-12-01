import { pathToFileURL } from 'node:url';
import { REST, Routes } from 'discord.js';
import { loadConfig } from './config.js';
import { commands } from './commands/index.js';

/**
 * Registers slash commands either to a specific guild (if `GUILD_ID` is set) or globally.
 */
export async function deployCommands(config = loadConfig({ requireDiscord: true, requireClientId: true })) {
  if (!config.clientId) {
    throw new Error('Missing CLIENT_ID for REST command deployment.');
  }

  const rest = new REST().setToken(config.discordToken);
  const body = commands.map((cmd) => cmd.data.toJSON());

  if (config.guildId) {
    await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body });
    return { scope: 'guild', target: config.guildId, count: body.length };
  }

  await rest.put(Routes.applicationCommands(config.clientId), { body });
  return { scope: 'global', target: 'all guilds', count: body.length };
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  deployCommands()
    .then((res) => {
      console.log(`Registered ${res.count} slash command(s) (${res.scope}: ${res.target}).`);
    })
    .catch((err) => {
      console.error('Failed to register slash commands:', err);
      process.exitCode = 1;
    });
}
