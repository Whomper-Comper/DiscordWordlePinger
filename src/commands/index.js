import * as channel from './channel.js';
import * as schedules from './schedules.js';
import * as setup from './setup.js';
import * as stop from './stop.js';

export const commands = [channel, setup, schedules, stop];

export const commandsByName = new Map(
  commands.map((cmd) => [cmd.data.name, cmd])
);
