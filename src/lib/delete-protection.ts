import { Argument, Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { ApiClient } from './api-client.js';
import { ApiError } from './errors.js';
import { isJsonMode, jsonOutput } from './json-mode.js';
import { resolveResource, type ResolvableResource } from './resolve.js';

interface Protectable {
  name?: string | null;
  /** Absent on a server without delete protection. */
  delete_protection?: boolean;
}

/**
 * The output of a create that may have asked for protection. A server without the
 * feature drops the field and creates the resource anyway, so only its answer says
 * whether it is on. A warning, not a failure: the resource exists, and a retry
 * would create another.
 */
export function reportCreated(resource: Protectable, requested: boolean | undefined, succeed: () => void): void {
  const warnings = requested && resource.delete_protection !== true
    ? [`delete protection is NOT on for ${resource.name}: this server does not support it yet.`]
    : [];

  if (isJsonMode()) jsonOutput(resource, warnings);
  else succeed();

  for (const warning of warnings) console.error(chalk.yellow(`Warning: ${warning}`));
}

/** The `get` line, left out when the server does not say. */
export function deleteProtectionLines(resource: Protectable): Array<[string, string]> {
  return resource.delete_protection === undefined
    ? []
    : [['Delete Protection', resource.delete_protection ? 'on' : 'off']];
}

/** `<noun> delete-protection <name-or-id> on|off` */
export function createDeleteProtectionCommand(target: {
  noun: string;
  kind: string;
  listPath: string;
  description: string;
}): Command {
  return new Command('delete-protection')
    .description(target.description)
    .argument('<name-or-id>', `${target.noun} name or full ID`)
    .addArgument(new Argument('<state>', 'on or off').choices(['on', 'off']))
    .action(async (nameOrId: string, state: string) => {
      const enabled = state === 'on';
      const api = await ApiClient.create();
      // Exact: `off` removes a safeguard, so the beginning of another resource's id must not match.
      const resource = await resolveResource<ResolvableResource>(api, target.listPath, target.kind, nameOrId, { exact: true });
      const spinner = isJsonMode() ? null : ora(`Turning delete protection ${state}...`).start();

      try {
        await api.put(`${target.listPath}/${resource.id}/delete-protection`, { enabled });
      } catch (error) {
        spinner?.fail('Delete protection was not changed');
        if (error instanceof ApiError && error.statusCode === 404) {
          // Still there, so the endpoint is what is missing. One deleted since the listing throws here instead.
          await api.get(`${target.listPath}/${resource.id}`);
          throw new Error('This server does not support delete protection yet: nothing was changed.');
        }
        throw error;
      }

      if (isJsonMode()) {
        jsonOutput({ id: resource.id, delete_protection: enabled });
        return;
      }
      spinner!.succeed(`Delete protection is ${state} for ${chalk.bold(resource.name ?? resource.id)}`);
    });
}
