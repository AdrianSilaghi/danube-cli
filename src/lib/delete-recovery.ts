import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { ApiClient } from './api-client.js';
import { ApiError } from './errors.js';
import { isJsonMode, jsonOutput } from './json-mode.js';
import { formatDate, statusColor } from './output.js';
import { getProjectOverride } from './project-context.js';
import { resolveResource, type ResolvableResource } from './resolve.js';

interface Recoverable {
  status: string;
  /** Set while a delete waits to be erased. Absent on a server without the recovery window. */
  delete_after?: string | null;
}

/** What `DELETE` answers; `scheduled` means nothing is erased before `delete_after`. */
export interface DeleteResponse {
  message: string;
  status?: string;
  delete_after?: string;
}

/** The status of `ls` and `get`: a deleted resource is not shown as the stopped or running one it was. */
export function statusText(resource: Recoverable): string {
  if (!resource.delete_after) return statusColor(resource.status);

  return chalk.yellow(new Date(resource.delete_after).getTime() > Date.now()
    ? `deleted, will be erased ${formatDate(resource.delete_after)}`
    : `deleted, being erased (${resource.status})`);
}

export function deletePath(listPath: string, id: string, permanent: boolean | undefined): string {
  return `${listPath}/${id}${permanent ? '?permanent=true' : ''}`;
}

/** A command to type next, with this run's `--project` so that it finds the same resource. */
function nextCommand(args: string): string {
  const project = getProjectOverride();
  return `danube ${project === null ? '' : `--project ${project} `}${args}`;
}

/** The output of an `rm` the server held instead of carrying out. */
export function reportScheduled(
  response: DeleteResponse,
  target: { command: string; id: string; name: string },
  succeed: (message: string) => void,
): void {
  if (isJsonMode()) {
    jsonOutput({ status: 'scheduled', id: target.id, delete_after: response.delete_after });
    return;
  }
  const until = formatDate(response.delete_after!);
  succeed(`Deleted ${chalk.bold(target.name)}. It is erased on ${until}, and you are not charged for the wait unless you restore it.`);
  console.log(`Restore it until then with: ${nextCommand(`${target.command} restore ${target.id}`)}`);
}

/** `<noun> restore <name-or-id>` */
export function createRestoreCommand(target: { noun: string; kind: string; listPath: string }): Command {
  return new Command('restore')
    .description(`Take back a ${target.noun} delete that is still waiting to be erased (not a backup restore)`)
    .argument('<name-or-id>', `Exact ${target.noun} name or full ID`)
    .action(async (nameOrId: string) => {
      const api = await ApiClient.create();
      const resource = await resolveResource<ResolvableResource & { delete_after?: string | null }>(api, target.listPath, target.kind, nameOrId, { exact: true });
      const spinner = isJsonMode() ? null : ora('Restoring...').start();

      let response: { message: string; status: string; restored?: boolean };
      try {
        response = await api.post<typeof response>(`${target.listPath}/${resource.id}/restore-deleted`);
      } catch (error) {
        spinner?.fail('Nothing was restored');
        if (error instanceof ApiError && error.statusCode === 404) {
          // Still there, so the endpoint is what is missing. One erased since the listing throws here instead.
          await api.get(`${target.listPath}/${resource.id}`);
          throw new Error('This server does not support restoring a deleted resource: nothing was changed.');
        }
        throw error;
      }

      // A resource that was not deleted answers 200 too. An older server does not say which it was, and its
      // message claims "restored", so the listing has to do: it may be behind a delete made just before.
      const nothing = (response.restored ?? Boolean(resource.delete_after))
        ? null
        : `${resource.name ?? resource.id} was not deleted, so there was nothing to take back. `
          + `To bring back data from a snapshot: ${nextCommand(`${target.kind.toLowerCase()} snapshots restore <snapshot-id>`)}`;

      if (isJsonMode()) {
        jsonOutput({ id: resource.id, status: response.status }, nothing ? [nothing] : []);
        return;
      }
      if (nothing) spinner!.info(nothing);
      else spinner!.succeed(response.message);
    });
}
