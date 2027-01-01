import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { ApiClient } from '../lib/api-client.js';
import { fetchAllPages } from '../lib/paginate.js';
import { resolveResource } from '../lib/resolve.js';
import { formatTable, statusColor, formatDate, printDetails } from '../lib/output.js';
import { isJsonMode, jsonOutput } from '../lib/json-mode.js';
import { confirmDestruction } from '../lib/interactive.js';
import { MissingFlagsError, ResourceNotFoundError, UsageError } from '../lib/errors.js';
import type { PrivateNetwork, PrivateNetworkAttachment, VpsInstance } from '../types/api.js';

const BASE = '/api/v1/private-networks';

const NOT_ENABLED = '\nAnswers 404 when private networks are not enabled for your account.';

const resolveNetwork = (api: ApiClient, nameOrId: string, exact = true): Promise<PrivateNetwork> =>
  resolveResource<PrivateNetwork>(api, BASE, 'private network', nameOrId, { exact });

const readNetwork = async (api: ApiClient, id: string): Promise<PrivateNetwork> =>
  (await api.get<{ data: PrivateNetwork }>(`${BASE}/${id}`)).data;

/**
 * The attachment a VPS name, VPS ID or attachment ID means. Read from the
 * network, not the VPS list: a deleted VPS still holds its attachment.
 */
function findAttachment(network: PrivateNetwork, ref: string): PrivateNetworkAttachment {
  const matches = (network.attachments ?? []).filter(
    a => a.id === ref || a.vps_instance_id === ref || a.vps_instance?.name === ref,
  );

  if (matches.length === 0) {
    throw new ResourceNotFoundError(`'${ref}' is not attached to network ${network.name}.`);
  }
  if (matches.length > 1) {
    const list = matches.map(a => `  ${a.id}  ${a.private_ip}${a.vps_instance?.deleted ? '  (deleted VPS)' : ''}`).join('\n');
    throw new UsageError(`Several attachments match '${ref}':\n${list}\nUse the attachment ID.`);
  }

  return matches[0]!;
}

const lsCommand = new Command('ls')
  .description('List private networks')
  .addHelpText('after', NOT_ENABLED)
  .action(async () => {
    const api = await ApiClient.create();
    const { items, total, truncated } = await fetchAllPages<PrivateNetwork>(api, BASE);

    if (isJsonMode()) {
      jsonOutput(items);
      return;
    }

    if (items.length === 0) {
      console.log('No private networks found.');
      return;
    }

    console.log(formatTable(
      ['ID', 'NAME', 'IP RANGE', 'STATUS', 'VPS', 'CREATED'],
      items.map(n => [
        n.id,
        n.name,
        n.ip_range,
        statusColor(n.status),
        n.attachments_count ?? '-',
        n.created_at ? formatDate(n.created_at) : '-',
      ]),
    ));

    if (truncated) {
      console.log(chalk.dim(`Showing ${items.length} of ${total}. Refine with the web console for the full list.`));
    }
  });

const getCommand = new Command('get')
  .alias('show')
  .description('Show a private network and the VPS instances on it')
  .argument('<name-or-id>', 'Network name or ID')
  .action(async (nameOrId: string) => {
    const api = await ApiClient.create();
    const network = await readNetwork(api, (await resolveNetwork(api, nameOrId, false)).id);

    if (isJsonMode()) {
      jsonOutput(network);
      return;
    }

    printDetails([
      ['ID', network.id],
      ['Name', network.name],
      ['Description', network.description ?? '-'],
      ['IP range', network.ip_range],
      ['Status', statusColor(network.status)],
      ['Error', network.error_message ?? '-'],
      ['Cluster nodes', String(network.cluster_nodes_count ?? 0)],
      ['Created', network.created_at ? formatDate(network.created_at) : '-'],
    ]);

    if (network.attachments?.length) {
      console.log('');
      console.log(formatTable(
        ['ATTACHMENT', 'VPS', 'PRIVATE IP', 'STATUS'],
        network.attachments.map(a => [
          a.id,
          `${a.vps_instance?.name ?? a.vps_instance_id}${a.vps_instance?.deleted ? ' (deleted)' : ''}`,
          a.private_ip,
          statusColor(a.status),
        ]),
      ));
    }
  });

const createCommand = new Command('create')
  .description('Create a private network')
  .option('--name <name>', 'Network name (lowercase letters, digits, hyphens)')
  .option('--ip-range <cidr>', 'Private IPv4 range from /16 to /24, such as 10.0.0.0/24')
  .option('--description <text>', 'Optional description')
  .addHelpText('after', NOT_ENABLED)
  .action(async (opts: { name?: string; ipRange?: string; description?: string }) => {
    const missing = [...(opts.name ? [] : ['--name']), ...(opts.ipRange ? [] : ['--ip-range'])];
    if (missing.length > 0) throw new MissingFlagsError(missing, { promptable: false });

    const body: Record<string, unknown> = { name: opts.name, ip_range: opts.ipRange };
    if (opts.description !== undefined) body.description = opts.description;

    const api = await ApiClient.create();
    const spinner = isJsonMode() ? null : ora('Creating private network...').start();
    const { data } = await api.post<{ data: PrivateNetwork }>(BASE, body);

    if (isJsonMode()) {
      jsonOutput(data);
      return;
    }
    spinner!.succeed(`Creating private network ${chalk.bold(data.name)} (${data.id})`);
    console.log(chalk.dim(`A VPS can be attached once it is active: danube networks get ${data.name}`));
  });

const rmCommand = new Command('rm')
  .alias('delete')
  .description('Delete a private network (detach every VPS first)')
  .argument('<name-or-id>', 'Exact network name or ID')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .action(async (nameOrId: string, opts: { force?: boolean; yes?: boolean }) => {
    const api = await ApiClient.create();
    const network = await resolveNetwork(api, nameOrId);

    const proceed = await confirmDestruction(
      `deletion of private network ${network.name}`,
      `Delete private network ${network.name} (${network.id})? This cannot be undone.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Deleting private network...').start();
    await api.delete(`${BASE}/${network.id}`);

    if (isJsonMode()) {
      jsonOutput({ status: 'deleting', id: network.id });
      return;
    }
    spinner!.succeed('Private network deletion initiated');
  });

const attachCommand = new Command('attach')
  .description('Attach a VPS to a private network')
  .argument('<network>', 'Exact network name or ID')
  .argument('<vps>', 'Exact VPS name or ID')
  .option('--ip <address>', "Private IP to ask for (default: the next free one)")
  .action(async (networkRef: string, vpsRef: string, opts: { ip?: string }) => {
    const api = await ApiClient.create();
    const network = await resolveNetwork(api, networkRef);
    const vps = await resolveResource<VpsInstance>(api, '/api/v1/vps', 'VPS', vpsRef, { exact: true });

    const body: Record<string, unknown> = { vps_instance_id: vps.id };
    if (opts.ip !== undefined) body.requested_ip = opts.ip;

    const spinner = isJsonMode() ? null : ora('Attaching VPS...').start();
    const { data } = await api.post<{ data: PrivateNetworkAttachment }>(`${BASE}/${network.id}/attachments`, body);

    if (isJsonMode()) {
      jsonOutput(data);
      return;
    }
    spinner!.succeed(`Attaching ${vps.name} to ${chalk.bold(network.name)} as ${data.private_ip}`);
    console.log(chalk.dim('If the attachment stays pending-reboot, stop and start the VPS.'));
  });

const detachCommand = new Command('detach')
  .description('Detach a VPS from a private network')
  .argument('<network>', 'Exact network name or ID')
  .argument('<vps>', 'VPS name or ID, or the attachment ID')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .action(async (networkRef: string, ref: string, opts: { force?: boolean; yes?: boolean }) => {
    const api = await ApiClient.create();
    const network = await readNetwork(api, (await resolveNetwork(api, networkRef)).id);
    const attachment = findAttachment(network, ref);
    const vps = attachment.vps_instance?.name ?? attachment.vps_instance_id;

    const proceed = await confirmDestruction(
      `detaching ${vps} from network ${network.name}`,
      `Detach ${vps} from ${network.name}? It loses the private IP ${attachment.private_ip}.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Detaching VPS...').start();
    await api.delete(`${BASE}/${network.id}/attachments/${attachment.id}`);

    if (isJsonMode()) {
      jsonOutput({ status: 'detaching', id: attachment.id });
      return;
    }
    spinner!.succeed('Detaching initiated');
  });

const retryCommand = new Command('retry')
  .description('Retry an attachment that is still waiting (the VPS must be running)')
  .argument('<network>', 'Exact network name or ID')
  .argument('<vps>', 'VPS name or ID, or the attachment ID')
  .action(async (networkRef: string, ref: string) => {
    const api = await ApiClient.create();
    const network = await readNetwork(api, (await resolveNetwork(api, networkRef)).id);
    const attachment = findAttachment(network, ref);
    const spinner = isJsonMode() ? null : ora('Retrying attachment...').start();
    const { data } = await api.post<{ data: PrivateNetworkAttachment }>(
      `${BASE}/${network.id}/attachments/${attachment.id}/retry`,
    );

    if (isJsonMode()) {
      jsonOutput(data);
      return;
    }
    spinner!.succeed('Retry initiated');
  });

export const networksCommand = new Command('networks')
  .alias('private-networks')
  .description('Manage private networks')
  .addCommand(lsCommand)
  .addCommand(getCommand)
  .addCommand(createCommand)
  .addCommand(rmCommand)
  .addCommand(attachCommand)
  .addCommand(detachCommand)
  .addCommand(retryCommand);
