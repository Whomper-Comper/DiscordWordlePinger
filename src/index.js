import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { commandsByName } from './commands/index.js';
import { deployCommands } from './deploy-commands.js';
import { startScheduler } from './scheduler.js';

async function main() {
  const config = loadConfig({ requireDiscord: true });
  const db = createDatabase(config.dbPath);

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  let scheduler = null;

  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isAutocomplete()) {
      const command = commandsByName.get(interaction.commandName);
      if (!command?.autocomplete) {
        return;
      }
      try {
        await command.autocomplete(interaction);
      } catch (err) {
        console.error(`[autocomplete] Error in /${interaction.commandName}:`, err);
      }
      return;
    }

    if (!interaction.isChatInputCommand()) {
      return;
    }

    const command = commandsByName.get(interaction.commandName);
    if (!command) {
      return;
    }

    try {
      await command.execute(interaction, { db, config });
    } catch (err) {
      console.error(`[command] Error in /${interaction.commandName}:`, err);
      const replyPayload = {
        content: 'Something went wrong while running that command.',
        flags: MessageFlags.Ephemeral,
      };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(replyPayload).catch(() => {});
      } else {
        await interaction.reply(replyPayload).catch(() => {});
      }
    }
  });

  client.once(Events.ClientReady, async (readyClient) => {
    const appId = readyClient.application?.id || readyClient.user.id;
    console.log(
      `[bot] Logged in as ${readyClient.user.tag} (app ${appId}) across ${readyClient.guilds.cache.size} guild(s) [db=${db.backend}].`
    );

    if (config.clientId && config.clientId !== appId) {
      console.warn(
        `[startup] Warning: CLIENT_ID (${config.clientId}) does not match logged-in Application ID (${appId}); using ${appId}.`
      );
    }

    if (config.autoDeployCommands) {
      try {
        const result = await deployCommands({
          ...config,
          clientId: appId,
        });
        console.log(
          `[startup] Synced ${result.count} slash command(s) (${result.scope}: ${result.target}).`
        );
        if (result.scope === 'global') {
          console.log(
            '[startup] Tip: Global commands can take a few minutes to appear (press Ctrl+R in Discord, or set GUILD_ID in .env for instant sync).'
          );
        }
      } catch (err) {
        console.error('[startup] Failed to sync slash commands:', err);
      }
    }

    console.log(
      `[startup] Invite URL: https://discord.com/oauth2/authorize?client_id=${appId}&permissions=274877908992&scope=bot%20applications.commands`
    );

    scheduler = startScheduler({
      db,
      client: readyClient,
      pingMessage: config.pingMessage,
    });
  });

  const shutdown = (signal) => {
    console.log(`[bot] Received ${signal}, shutting down...`);
    scheduler?.stop();
    client.destroy();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  await client.login(config.discordToken);
}

main().catch((err) => {
  console.error('[fatal] Bot failed to start:', err);
  process.exit(1);
});
