import { meteringCommands } from '../domain/metering';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...meteringCommands,
};
