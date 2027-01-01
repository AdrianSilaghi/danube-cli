import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { ApiClient } from '../lib/api-client.js';
import { fetchAllPages } from '../lib/paginate.js';
import { resolveResource } from '../lib/resolve.js';
import { formatTable, statusColor, formatDate, printDetails, formatMoney } from '../lib/output.js';
import { isJsonMode, jsonOutput } from '../lib/json-mode.js';
import { confirmDestruction } from '../lib/interactive.js';
import { positiveInteger } from '../lib/parse-integer.js';
import { MissingFlagsError } from '../lib/errors.js';
import type { VpsInstance, VpsVolume } from '../types/api.js';

const VPS_BASE = '/api/v1/vps';

const resolveVps = (api: ApiClient, nameOrId: string): Promise<VpsInstance> =>
  resolveResource<VpsInstance>(api, VPS_BASE, 'VPS', nameOrId, { exact: true });

/** The project's volumes, or one VPS's. A name is unique per VPS only, hence `--vps`. */
async function volumeListPath(api: ApiClient, vps: string | undefined): Promise<string> {
  return vps === undefined ? '/api/v1/volumes' : `${VPS_BASE}/${(await resolveVps(api, vps)).id}/volumes`;
}

async function resolveVolume(api: ApiClient, nameOrId: string, vps: string | undefined, exact = true): Promise<VpsVolume> {
  return resolveResource<VpsVolume>(api, await volumeListPath(api, vps), 'volume', nameOrId, { exact });
}

const volumePath = (volume: VpsVolume): string => `${VPS_BASE}/${volume.vps_instance_id}/volumes/${volume.id}`;

const price = (volume: VpsVolume): string => `${formatMoney((volume.monthly_cost_cents / 100).toFixed(2), volume.currency)}/mo`;

const lsCommand = new Command('ls')
  .description('List block volumes')
  .option('--vps <name-or-id>', 'Only the volumes of one VPS')
  .action(async (opts: { vps?: string }) => {
    const api = await ApiClient.create();
    const { items, total, truncated } = await fetchAllPages<VpsVolume>(api, await volumeListPath(api, opts.vps));

    if (isJsonMode()) {
      jsonOutput(items);
      return;
    }

    if (items.length === 0) {
      console.log('No volumes found.');
      return;
    }

    console.log(formatTable(
      ['ID', 'NAME', 'VPS', 'SIZE', 'STATUS', 'COST/MO', 'CREATED'],
      items.map(v => [
        v.id,
        v.name,
        v.vps_instance?.name ?? opts.vps ?? v.vps_instance_id,
        `${v.size_gb}GB`,
        statusColor(v.status),
        price(v),
        v.created_at ? formatDate(v.created_at) : '-',
      ]),
    ));

    if (truncated) {
      console.log(chalk.dim(`Showing ${items.length} of ${total}. Refine with the web console for the full list.`));
    }
  });

const getCommand = new Command('get')
  .alias('show')
  .description('Show a volume')
  .argument('<name-or-id>', 'Volume name or ID')
  .option('--vps <name-or-id>', 'The VPS the volume belongs to, when the name is used on several')
  .action(async (nameOrId: string, opts: { vps?: string }) => {
    const api = await ApiClient.create();
    const volume = await resolveVolume(api, nameOrId, opts.vps, false);

    if (isJsonMode()) {
      jsonOutput(volume);
      return;
    }

    printDetails([
      ['ID', volume.id],
      ['Name', volume.name],
      ['VPS', volume.vps_instance?.name ?? opts.vps ?? volume.vps_instance_id],
      ['Size', `${volume.size_gb} GB`],
      ['Status', statusColor(volume.status)],
      ['Failure', volume.failure_reason ?? '-'],
      ['Cost', price(volume)],
      ['Created', volume.created_at ? formatDate(volume.created_at) : '-'],
    ]);
  });

const createCommand = new Command('create')
  .description('Create a volume and attach it to a VPS')
  .argument('<vps-name-or-id>', 'Exact VPS name or ID')
  .option('--name <name>', 'Volume name (lowercase letters, digits, hyphens)')
  .option('--size <gb>', 'Size in GB (10 to 500)')
  .action(async (vps: string, opts: { name?: string; size?: string }) => {
    const missing = (['name', 'size'] as const).filter(k => !opts[k]).map(k => `--${k}`);
    if (missing.length > 0) throw new MissingFlagsError(missing, { promptable: false });

    const body = { name: opts.name, size_gb: positiveInteger('--size', opts.size!) };

    const api = await ApiClient.create();
    const instance = await resolveVps(api, vps);
    const spinner = isJsonMode() ? null : ora('Creating volume...').start();
    const { volume } = await api.post<{ volume: VpsVolume }>(`${VPS_BASE}/${instance.id}/volumes`, body);

    if (isJsonMode()) {
      jsonOutput(volume);
      return;
    }
    spinner!.succeed(`Creating volume ${chalk.bold(volume.name)} (${volume.id}) on ${instance.name}`);
    console.log(chalk.dim(`Follow it with: danube volumes get ${volume.id}`));
  });

const updateCommand = new Command('update')
  .alias('resize')
  .description('Make a volume larger (a volume cannot shrink)')
  .argument('<name-or-id>', 'Exact volume name or ID')
  .option('--size <gb>', 'New size in GB')
  .option('--vps <name-or-id>', 'The VPS the volume belongs to, when the name is used on several')
  .action(async (nameOrId: string, opts: { size?: string; vps?: string }) => {
    if (!opts.size) throw new MissingFlagsError(['--size'], { promptable: false });
    const body = { size_gb: positiveInteger('--size', opts.size) };

    const api = await ApiClient.create();
    const found = await resolveVolume(api, nameOrId, opts.vps);
    const spinner = isJsonMode() ? null : ora('Resizing volume...').start();
    const { volume } = await api.put<{ volume: VpsVolume }>(volumePath(found), body);

    if (isJsonMode()) {
      jsonOutput(volume);
      return;
    }
    spinner!.succeed(`Resizing volume ${chalk.bold(volume.name)} to ${body.size_gb} GB`);
  });

const rmCommand = new Command('rm')
  .alias('delete')
  .description('Delete a volume and all its data (a volume cannot be detached and kept)')
  .argument('<name-or-id>', 'Exact volume name or ID')
  .option('--vps <name-or-id>', 'The VPS the volume belongs to, when the name is used on several')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .action(async (nameOrId: string, opts: { vps?: string; force?: boolean; yes?: boolean }) => {
    const api = await ApiClient.create();
    const volume = await resolveVolume(api, nameOrId, opts.vps);

    const proceed = await confirmDestruction(
      `deletion of volume ${volume.name}`,
      `Delete volume ${volume.name} (${volume.id}) and all data on it? This cannot be undone.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Deleting volume...').start();
    await api.delete(volumePath(volume));

    if (isJsonMode()) {
      jsonOutput({ status: 'deleting', id: volume.id });
      return;
    }
    spinner!.succeed('Volume deletion initiated');
  });

export const volumesCommand = new Command('volumes')
  .alias('volume')
  .description('Manage the block volumes of VPS instances')
  .addCommand(lsCommand)
  .addCommand(getCommand)
  .addCommand(createCommand)
  .addCommand(updateCommand)
  .addCommand(rmCommand);
