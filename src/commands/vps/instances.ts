import { Command } from 'commander';
import { randomBytes } from 'node:crypto';
import chalk from 'chalk';
import ora from 'ora';
import { input, select, password as passwordPrompt } from '@inquirer/prompts';
import { ApiClient } from '../../lib/api-client.js';
import { fetchAllPages } from '../../lib/paginate.js';
import { resolveResource } from '../../lib/resolve.js';
import { formatTable, formatDate, printDetails, formatMonthlyCost, formatMoney } from '../../lib/output.js';
import { isJsonMode, jsonOutput } from '../../lib/json-mode.js';
import { canPrompt, promptOr, confirmDestruction } from '../../lib/interactive.js';
import { ApiError, MissingFlagsError } from '../../lib/errors.js';
import { deleteProtectionLines, reportCreated } from '../../lib/delete-protection.js';
import { deletePath, reportScheduled, statusText, type DeleteResponse } from '../../lib/delete-recovery.js';
import { resolveAlias } from '../../lib/flag-alias.js';
import type {
  VpsInstance,
  VpsConnectionInfo,
  VpsImage,
  VpsImageGroup,
  VpsPlanInfo,
  PlansResponse,
  SshKey,
} from '../../types/api.js';

function generatePassword(length = 24): string {
  const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*';
  const bytes = randomBytes(length);
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

/**
 * One of the account's SSH keys, chosen from a list: the default key first and
 * already selected. Null when the account has no key, so the caller can offer a
 * password instead.
 *
 * Creating a VPS needs no SSH key ability, so a token that cannot list keys
 * (without `ssh-key:read`, a 403) is asked for the key's ID, as before the list
 * existed. Any other refusal falls back the same way: the list is a convenience.
 */
async function chooseSshKey(api: ApiClient): Promise<string | null> {
  let keys: SshKey[];
  try {
    ({ items: keys } = await fetchAllPages<SshKey>(api, '/api/v1/ssh-keys'));
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;

    console.error(chalk.dim(error.statusCode === 403
      ? 'This token cannot list your SSH keys (it lacks ssh-key:read), so type the key\'s ID.'
      : `Could not list your SSH keys (HTTP ${error.statusCode}), so type the key's ID.`));

    return input({
      message: 'SSH key ID:',
      validate: (v: string) => v.trim().length > 0 || 'SSH key ID is required',
    });
  }

  if (keys.length === 0) return null;

  const ordered = [...keys].sort((a, b) => Number(b.is_default) - Number(a.is_default));

  return select({
    message: 'SSH key:',
    choices: ordered.map(k => ({
      name: `${k.name}${k.is_default ? ' (default)' : ''}  ${chalk.dim(k.fingerprint)}`,
      value: String(k.id),
    })),
    default: String(ordered[0]!.id),
  });
}

/** A root password: generated and shown once, or typed. */
async function choosePassword(): Promise<string> {
  const passwordChoice = await select({
    message: 'Password:',
    choices: [
      { name: 'Generate a secure password', value: 'generate' },
      { name: 'Enter manually', value: 'manual' },
    ],
  });

  if (passwordChoice === 'manual') {
    return passwordPrompt({
      message: 'Root password (min 12 characters):',
      mask: '*',
      validate: (v: string) => v.length >= 12 || 'Password must be at least 12 characters',
    });
  }

  const pass = generatePassword();
  if (!isJsonMode()) {
    console.log('');
    console.log(`  Generated password: ${chalk.bold.yellow(pass)}`);
    console.log(chalk.yellow('  Save this password now — it will not be shown again.'));
    console.log('');
  }
  return pass;
}

export const lsCommand = new Command('ls')
  .description('List all VPS instances')
  .action(async () => {
    const api = await ApiClient.create();
    const { items, total, truncated } = await fetchAllPages<VpsInstance>(api, '/api/v1/vps');

    if (isJsonMode()) {
      jsonOutput(items);
      return;
    }

    if (items.length === 0) {
      console.log('No VPS instances found.');
      return;
    }

    const rows = items.map(v => [
      v.id,
      v.name,
      statusText(v),
      v.public_ip || '-',
      v.resource_profile,
      `${v.cpu_cores} ${v.cpu_allocation_type}${v.cpu_platform ? ` ${v.cpu_platform}` : ''}`,
      `${v.memory_size_gb}GB`,
      `${v.storage_size_gb}GB`,
      `${formatMonthlyCost(v)}/mo`,
      formatDate(v.created_at),
    ]);

    console.log(formatTable(
      ['ID', 'NAME', 'STATUS', 'IP', 'PLAN', 'CPU', 'RAM', 'DISK', 'COST/MO', 'CREATED'],
      rows,
    ));

    if (truncated) {
      console.log(chalk.dim(`Showing ${items.length} of ${total}. Refine with the web console for the full list.`));
    }
  });

export const createCommand = new Command('create')
  .description('Create a new VPS instance')
  .option('--name <name>', 'Instance name (lowercase, alphanumeric, hyphens)')
  .option('--image <image>', 'OS image ID (e.g. ubuntu-24.04)')
  // Canonical names match the API fields an agent reads in the reference docs;
  // the shorter aliases below stay for humans. Both are accepted, and only the
  // canonical field is ever sent.
  .option('--resource-profile <slug>', 'Resource profile slug (canonical)')
  .option('--plan <plan>', 'Alias for --resource-profile')
  .option('--cpu-allocation-type <type>', 'CPU allocation: shared or dedicated (canonical)')
  .option('--cpu-type <type>', 'Alias for --cpu-allocation-type')
  .option('--cpu-platform <platform>', 'Processor platform: amd or intel (required; canonical)')
  .option('--processor <platform>', 'Alias for --cpu-platform')
  .option('--network-stack <stack>', 'Network stack: dual_stack, ipv4_only, ipv6_only (canonical)')
  .option('--network <stack>', 'Alias for --network-stack')
  .option('--ssh-key-id <id>', 'SSH key ID for authentication')
  .option('--password <password>', 'Root password (min 12 chars)')
  .option('--datacenter <dc>', 'Datacenter region', 'fsn1')
  .option('--delete-protection', 'Refuse deletion, reinstall and restore until turned off')
  .action(async (rawOpts: {
    name?: string; image?: string; plan?: string; resourceProfile?: string;
    cpuType?: string; cpuAllocationType?: string; cpuPlatform?: string; processor?: string; network?: string; networkStack?: string;
    sshKeyId?: string; password?: string; datacenter: string; deleteProtection?: boolean;
  }) => {
    const opts = {
      ...rawOpts,
      plan: resolveAlias('resource-profile', [
        ['--resource-profile', rawOpts.resourceProfile],
        ['--plan', rawOpts.plan],
      ]),
      cpuType: resolveAlias('cpu-allocation-type', [
        ['--cpu-allocation-type', rawOpts.cpuAllocationType],
        ['--cpu-type', rawOpts.cpuType],
      ]),
      cpuPlatform: resolveAlias('cpu-platform', [
        ['--cpu-platform', rawOpts.cpuPlatform],
        ['--processor', rawOpts.processor],
      ]),
      network: resolveAlias('network-stack', [
        ['--network-stack', rawOpts.networkStack],
        ['--network', rawOpts.network],
      ]),
    };
    let sshKeyId = opts.sshKeyId;
    let pass = opts.password;
    let authMethod: string;

    const api = await ApiClient.create();

    const name = await promptOr('--name', opts.name, () => input({
      message: 'Instance name:',
      validate: (v: string) => /^[a-z0-9-]+$/.test(v.trim()) || 'Lowercase letters, numbers, and hyphens only',
    }));

    const image = await promptOr('--image', opts.image, async () => {
      const groupsRes = await api.get<{ groups: VpsImageGroup[] }>('/api/v1/vps/images/grouped');
      const imageChoices = groupsRes.groups.flatMap(g =>
        g.images.map(img => ({
          name: `${img.label} (${img.default_user})`,
          value: img.id,
        })),
      );
      return select({ message: 'Operating system:', choices: imageChoices });
    });

    const plan = await promptOr('--plan', opts.plan, async () => {
      const plansRes = await api.get<PlansResponse<VpsPlanInfo>>('/api/v1/vps/plans');
      if (plansRes.plans.length === 0) {
        throw new Error('No VPS plans are currently available from the API. Try again later or contact support.');
      }
      return select({
        message: 'Plan:',
        choices: plansRes.plans.map((p) => ({
          name: `${p.display_name} — ${p.cpu_cores} vCPU, ${p.memory_gb}GB RAM, ${p.storage_gb}GB — ${formatMoney(p.monthly_cost.toFixed(2), p.currency)}/mo (${p.type})`,
          value: p.slug,
        })),
      });
    });

    const cpuType = opts.cpuType || (plan.endsWith('_shared') ? 'shared' : 'dedicated');

    // The platform is a promise, not a preference: the API refuses a create
    // without it (422), so the CLI asks rather than guessing.
    const cpuPlatform = await promptOr('--cpu-platform', opts.cpuPlatform, () => select({
      message: 'Processor:',
      choices: [
        { name: 'AMD EPYC / Ryzen (Zen 4)', value: 'amd' },
        { name: 'Intel Xeon (Granite Rapids) \u2014 newest platform: Gen5 NVMe, 10G uplink', value: 'intel' },
      ],
    }));
    if (cpuPlatform !== 'amd' && cpuPlatform !== 'intel') {
      throw new Error(`--cpu-platform must be "amd" or "intel" (got "${cpuPlatform}")`);
    }

    if (!sshKeyId && !pass) {
      if (!canPrompt()) throw new MissingFlagsError(['--ssh-key-id or --password']);

      authMethod = await select({
        message: 'Authentication method:',
        choices: [
          { name: 'SSH Key', value: 'ssh_key' },
          { name: 'Password', value: 'password' },
        ],
      });

      if (authMethod === 'ssh_key') {
        const chosen = await chooseSshKey(api);

        if (chosen === null) {
          // Nothing to choose from: offer a password rather than end a run the user has answered so far.
          console.error(chalk.yellow('Your account has no SSH keys yet, so this VPS gets a root password. Add a key in the console (Security, SSH keys) to use one next time.'));
          authMethod = 'password';
        } else {
          sshKeyId = chosen;
        }
      }

      if (authMethod === 'password') {
        pass = await choosePassword();
      }
    } else {
      authMethod = sshKeyId ? 'ssh_key' : 'password';
    }

    const body: Record<string, unknown> = {
      name: name.trim(),
      image,
      resource_profile: plan,
      cpu_allocation_type: cpuType,
      cpu_platform: cpuPlatform,
      network_stack: opts.network || 'dual_stack',
      datacenter: opts.datacenter,
      auth_method: authMethod!,
    };

    if (sshKeyId) body.ssh_key_id = sshKeyId;
    if (opts.deleteProtection) body.delete_protection = true;
    if (pass) {
      body.password = pass;
      body.password_confirmation = pass;
    }

    const spinner = isJsonMode() ? null : ora('Creating VPS instance...').start();
    const res = await api.post<{ message: string; instance: VpsInstance }>('/api/v1/vps', body);

    reportCreated(res.instance, opts.deleteProtection, () => spinner!.succeed(`Created VPS ${chalk.bold(res.instance.name)} (${res.instance.id})`));
  });

export const getCommand = new Command('get')
  .description('Show VPS instance details')
  .argument('<name-or-id>', 'VPS name or ID')
  .action(async (nameOrId: string) => {
    const api = await ApiClient.create();
    const instance = await resolveResource<VpsInstance>(api, '/api/v1/vps', 'VPS', nameOrId);
    const res = await api.get<{ instance: VpsInstance; connection_info: VpsConnectionInfo; monthly_cost: number }>(
      `/api/v1/vps/${instance.id}`,
    );

    if (isJsonMode()) {
      jsonOutput({ ...res.instance, monthly_cost: res.monthly_cost, connection_info: res.connection_info });
      return;
    }

    const v = res.instance;
    const sshCmd = v.public_ip ? `ssh root@${v.public_ip}` : '-';

    const lines: Array<[string, string]> = [
      ['ID', v.id],
      ['Name', v.name],
      ['Status', statusText(v)],
      ['Plan', v.resource_profile],
      ['CPU', `${v.cpu_cores} cores (${v.cpu_allocation_type})`],
      ['Processor', v.cpu_platform ?? '-'],
      ['Memory', `${v.memory_size_gb} GB`],
      ['Storage', `${v.storage_size_gb} GB`],
      ['Image', v.image],
      ['Datacenter', v.datacenter],
      ['IPv4', v.public_ip || '-'],
      ['IPv6', v.ipv6_address || '-'],
      ['Private IP', res.connection_info.private_ip ?? '-'],
      ['Internal DNS', res.connection_info.internal_fqdn ?? '-'],
      ['SSH', sshCmd],
      ['VNC', v.vnc_access_url || '-'],
      ['Cost', `${formatMonthlyCost({ ...v, monthly_cost: res.monthly_cost ?? v.monthly_cost })}/mo`],
      ...deleteProtectionLines(v),
      ['Created', formatDate(v.created_at)],
      ['Deployed', v.deployed_at ? formatDate(v.deployed_at) : '-'],
    ];

    printDetails(lines);
  });

export const updateCommand = new Command('update')
  .description('Update VPS instance (must be stopped)')
  .argument('<name-or-id>', 'Exact VPS name or ID')
  .option('--plan <plan>', 'Resource profile')
  .option('--cpu-type <type>', 'CPU allocation: shared or dedicated')
  .option('--cpu-cores <cores>', 'Number of CPU cores')
  .option('--memory <gb>', 'Memory in GB')
  .option('--storage <gb>', 'Storage in GB')
  .option('--snapshots', 'Enable automated snapshots')
  .option('--no-snapshots', 'Disable automated snapshots')
  .action(async (nameOrId: string, opts: {
    plan?: string; cpuType?: string; cpuCores?: string;
    memory?: string; storage?: string; snapshots?: boolean;
  }) => {
    const body: Record<string, unknown> = {};

    if (opts.plan !== undefined) body.resource_profile = opts.plan;
    if (opts.cpuType !== undefined) body.cpu_allocation_type = opts.cpuType;
    if (opts.cpuCores !== undefined) body.cpu_cores = parseInt(opts.cpuCores, 10);
    if (opts.memory !== undefined) body.memory_size_gb = parseInt(opts.memory, 10);
    if (opts.storage !== undefined) body.storage_size_gb = parseInt(opts.storage, 10);
    if (opts.snapshots !== undefined) body.automated_snapshots_enabled = opts.snapshots;

    if (Object.keys(body).length === 0) {
      console.error(chalk.red('At least one option is required.'));
      process.exit(1);
    }

    const api = await ApiClient.create();
    const instance = await resolveResource<VpsInstance>(api, '/api/v1/vps', 'VPS', nameOrId, { exact: true });
    const spinner = isJsonMode() ? null : ora('Updating VPS instance...').start();

    const res = await api.put<{ message: string; instance: VpsInstance }>(`/api/v1/vps/${instance.id}`, body);

    if (isJsonMode()) {
      jsonOutput(res.instance);
      return;
    }
    spinner!.succeed(`Updated VPS ${chalk.bold(res.instance.name)}`);
  });

export const deleteCommand = new Command('rm')
  .alias('delete')
  .description('Delete a VPS instance')
  .argument('<name-or-id>', 'Exact VPS name or ID')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .option('--permanent', 'Erase at once, with no time to restore it (also erases one already deleted)')
  .action(async (nameOrId: string, opts: { force?: boolean; yes?: boolean; permanent?: boolean }) => {
    const api = await ApiClient.create();
    const instance = await resolveResource<VpsInstance>(api, '/api/v1/vps', 'VPS', nameOrId, { exact: true });

    const proceed = await confirmDestruction(
      `deletion of VPS ${instance.name}`,
      `Are you sure you want to ${opts.permanent ? 'permanently ' : ''}delete VPS ${instance.name} (${instance.id})? This cannot be undone.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Deleting VPS instance...').start();

    const response = await api.delete<DeleteResponse>(deletePath('/api/v1/vps', instance.id, opts.permanent));

    if (response?.status === 'scheduled') {
      reportScheduled(response, { command: 'vps', id: instance.id, name: instance.name }, (message) => spinner!.succeed(message));
      return;
    }

    if (isJsonMode()) {
      jsonOutput({ status: 'deleted', id: instance.id });
      return;
    }
    spinner!.succeed('VPS instance deleted');
  });
