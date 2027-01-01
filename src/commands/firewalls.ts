import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { ApiClient } from '../lib/api-client.js';
import { fetchAllPages } from '../lib/paginate.js';
import { resolveResource, type ResolvableResource } from '../lib/resolve.js';
import { formatTable, statusColor, formatDate, printDetails } from '../lib/output.js';
import { isJsonMode, jsonOutput } from '../lib/json-mode.js';
import { confirmDestruction } from '../lib/interactive.js';
import { readInput } from '../lib/read-input.js';
import { MissingFlagsError, ResourceNotFoundError, UsageError } from '../lib/errors.js';
import type { Firewall, FirewallRule } from '../types/api.js';

const BASE = '/api/v1/firewalls';

/** The resources a firewall can be attached to; `type` is the API's name for it. */
const TARGETS = [
  { flag: 'vps', type: 'vps', kind: 'VPS', listPath: '/api/v1/vps' },
  { flag: 'cache', type: 'cache', kind: 'cache instance', listPath: '/api/v1/cache' },
  { flag: 'database', type: 'database', kind: 'database', listPath: '/api/v1/database' },
  { flag: 'queue', type: 'queue', kind: 'queue', listPath: '/api/v1/queue' },
  { flag: 'rapids', type: 'serverless', kind: 'rapids container', listPath: '/api/v1/serverless' },
] as const;

type TargetOptions = Partial<Record<(typeof TARGETS)[number]['flag'], string>> & { force?: boolean; yes?: boolean };

/** These commands decide who may reach something, so only an exact name or ID matches. */
const resolveForChange = (api: ApiClient, nameOrId: string): Promise<Firewall> =>
  resolveResource<Firewall>(api, BASE, 'firewall', nameOrId, { exact: true });

/** `--rules` as inline JSON, `@file` or `-` (standard input). */
async function parseRules(value: string): Promise<unknown[]> {
  const trimmed = value.trim();
  const source = trimmed === '-' ? '-' : trimmed.startsWith('@') ? trimmed.slice(1) : null;
  const raw = source === null ? trimmed : await readInput(source, { sizeHint: 'a firewall takes at most 50 rules.' });

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new UsageError(`Invalid JSON for --rules: ${(e as Error).message}`);
  }
  if (!Array.isArray(parsed)) {
    throw new UsageError('--rules must be a JSON array of rules.');
  }

  return parsed;
}

function ports(rule: FirewallRule): string {
  if (rule.port !== null) return String(rule.port);
  if (rule.port_range_start !== null) return `${rule.port_range_start}-${rule.port_range_end}`;

  return 'all';
}

function sources(rule: FirewallRule): string {
  const all = [
    ...(rule.source_ips ?? []),
    ...(rule.source_instance_ids ?? []).map(s => `${s.type ?? 'unknown'}:${s.id}`),
  ];

  return all.length > 0 ? all.join(', ') : 'any';
}

/** The rules a new set drops: every unlocked one whose ID it does not carry. */
function removedRules(current: FirewallRule[], next: unknown[]): FirewallRule[] {
  const kept = new Set(next.map(r => String((r as { id?: unknown } | null)?.id).toLowerCase()));

  return current.filter(r => !r.is_locked && !kept.has(r.id.toLowerCase()));
}

function deployHint(firewall: Firewall): void {
  console.log(chalk.dim(`Apply the rules to the attached instances with: danube firewalls deploy ${firewall.id}`));
}

const lsCommand = new Command('ls')
  .description('List firewalls')
  .action(async () => {
    const api = await ApiClient.create();
    const { items, total, truncated } = await fetchAllPages<Firewall>(api, BASE);

    if (isJsonMode()) {
      jsonOutput(items);
      return;
    }

    if (items.length === 0) {
      console.log('No firewalls found.');
      return;
    }

    console.log(formatTable(
      ['ID', 'NAME', 'STATUS', 'RULES', 'SYSTEM', 'CREATED'],
      items.map(f => [
        f.id,
        f.name,
        statusColor(f.status),
        f.rules?.length ?? 0,
        f.is_system ? 'yes' : 'no',
        formatDate(f.created_at),
      ]),
    ));

    if (truncated) {
      console.log(chalk.dim(`Showing ${items.length} of ${total}. Refine with the web console for the full list.`));
    }
  });

const getCommand = new Command('get')
  .alias('show')
  .description('Show a firewall, its rules and what it is attached to')
  .argument('<name-or-id>', 'Firewall name or ID')
  .action(async (nameOrId: string) => {
    const api = await ApiClient.create();
    const found = await resolveResource<Firewall>(api, BASE, 'firewall', nameOrId);
    const { firewall } = await api.get<{ firewall: Firewall }>(`${BASE}/${found.id}`);

    if (isJsonMode()) {
      jsonOutput(firewall);
      return;
    }

    printDetails([
      ['ID', firewall.id],
      ['Name', firewall.name],
      ['Description', firewall.description ?? '-'],
      ['Status', statusColor(firewall.status)],
      ['System', firewall.is_system ? 'yes' : 'no'],
      ['Default action', firewall.default_action],
      ['Attached to', firewall.attached_instances?.map(i => `${i.type}:${i.id}`).join(', ') || '-'],
      ['Created', formatDate(firewall.created_at)],
    ]);

    if (firewall.rules?.length) {
      console.log('');
      console.log(formatTable(
        ['NAME', 'DIRECTION', 'ACTION', 'PROTOCOL', 'PORTS', 'SOURCES', 'LOCKED'],
        firewall.rules.map(r => [r.name, r.direction, r.action, r.protocol, ports(r), sources(r), r.is_locked ? 'yes' : 'no']),
      ));
    }
  });

const createCommand = new Command('create')
  .description('Create a firewall')
  .option('--name <name>', 'Firewall name')
  .option('--description <text>', 'Optional description')
  .option('--rules <json>', 'Rules as a JSON array, @path/to/file.json, or - for the standard input')
  .addHelpText('after', `
A rule needs "direction" (inbound or outbound) and "protocol" (tcp, udp, icmp,
any, gre or esp), and takes "name", "action" (allow or deny), "port" or
"port_range_start"/"port_range_end", "source_ips" and "source_instance_ids".
On a VPS, outbound traffic is allowed unless a rule denies it. Inbound is closed
only for the protocols, and the address family (IPv4 or IPv6), that an inbound
allow rule covers: an allow from an IPv4 source leaves IPv6 open, although a lone
0.0.0.0/0 or ::/0 covers both. Private network traffic stays open. To close the
rest, add an inbound deny rule with no source_ips; it closes private network
traffic too. Databases, caches and queues accept inbound only what a rule allows.
Allow rules do not limit the public URL of a Rapids container.

Example:
  danube firewalls create --name web \\
    --rules '[{"name":"https","direction":"inbound","protocol":"tcp","port":443,"source_ips":["0.0.0.0/0"]}]'
`)
  .action(async (opts: { name?: string; description?: string; rules?: string }) => {
    if (!opts.name) throw new MissingFlagsError(['--name'], { promptable: false });

    const body: Record<string, unknown> = { name: opts.name };
    if (opts.description !== undefined) body.description = opts.description;
    if (opts.rules !== undefined) body.rules = await parseRules(opts.rules);

    const api = await ApiClient.create();
    const spinner = isJsonMode() ? null : ora('Creating firewall...').start();
    const { firewall } = await api.post<{ firewall: Firewall }>(BASE, body);

    if (isJsonMode()) {
      jsonOutput(firewall);
      return;
    }
    spinner!.succeed(`Created firewall ${chalk.bold(firewall.name)} (${firewall.id})`);
    console.log(chalk.dim('Attach it with: danube firewalls attach'));
  });

const updateCommand = new Command('update')
  .description('Update a firewall (--rules replaces the whole rule set)')
  .argument('<name-or-id>', 'Exact firewall name or ID')
  .option('--name <name>', 'New name')
  .option('--description <text>', 'New description')
  .option('--rules <json>', 'The new rule set: a JSON array, @path/to/file.json, or -')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .addHelpText('after', `
--rules replaces every rule: a rule left out (by its "id") is removed, except
locked ones, and the command asks first (--force without a terminal).
To change one rule, edit the listed set and send it back whole:

  danube --json firewalls get web | jq .data.rules > rules.json
  danube firewalls update web --rules @rules.json
  danube firewalls deploy web
`)
  .action(async (nameOrId: string, opts: {
    name?: string; description?: string; rules?: string; force?: boolean; yes?: boolean;
  }) => {
    const body: Record<string, unknown> = {};
    if (opts.name !== undefined) body.name = opts.name;
    if (opts.description !== undefined) body.description = opts.description;
    const rules = opts.rules === undefined ? undefined : await parseRules(opts.rules);
    if (rules !== undefined) body.rules = rules;

    if (Object.keys(body).length === 0) {
      throw new MissingFlagsError(['--name, --description or --rules'], { promptable: false });
    }

    const api = await ApiClient.create();
    const found = await resolveForChange(api, nameOrId);

    const removed = rules === undefined ? [] : removedRules(found.rules ?? [], rules);
    if (removed.length > 0) {
      const list = removed.map(r => `  ${r.name ?? r.id} (${r.direction} ${r.action} ${r.protocol} ${ports(r)})`).join('\n');
      const proceed = await confirmDestruction(
        `removing ${removed.length} rule(s) from firewall ${found.name}`,
        `Update firewall ${found.name}? These rules are not in the new set and are removed:\n${list}\n`,
        opts.force || opts.yes,
      );
      if (!proceed) {
        console.log('Cancelled.');
        return;
      }
    }

    const spinner = isJsonMode() ? null : ora('Updating firewall...').start();
    const { firewall } = await api.put<{ firewall: Firewall }>(`${BASE}/${found.id}`, body);

    if (isJsonMode()) {
      jsonOutput(firewall);
      return;
    }
    spinner!.succeed(`Updated firewall ${chalk.bold(firewall.name)}`);
    if (opts.rules !== undefined) deployHint(firewall);
  });

const rmCommand = new Command('rm')
  .alias('delete')
  .description('Delete a firewall (it must be detached from every instance first)')
  .argument('<name-or-id>', 'Exact firewall name or ID')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .action(async (nameOrId: string, opts: { force?: boolean; yes?: boolean }) => {
    const api = await ApiClient.create();
    const firewall = await resolveForChange(api, nameOrId);

    const proceed = await confirmDestruction(
      `deletion of firewall ${firewall.name}`,
      `Delete firewall ${firewall.name} (${firewall.id}) and its rules? This cannot be undone.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Deleting firewall...').start();
    await api.delete(`${BASE}/${firewall.id}`);

    if (isJsonMode()) {
      jsonOutput({ status: 'deleted', id: firewall.id });
      return;
    }
    spinner!.succeed('Firewall deleted');
  });

/** The one instance named by --vps, --cache, --database, --queue or --rapids. */
function pickTarget(opts: TargetOptions) {
  const given = TARGETS.filter(t => opts[t.flag] !== undefined);
  const flags = TARGETS.map(t => `--${t.flag}`).join(', ');

  if (given.length === 0) throw new MissingFlagsError([`one of ${flags}`], { promptable: false });
  if (given.length > 1) throw new UsageError(`Give one of ${flags}, not several.`);

  return { ...given[0]!, ref: opts[given[0]!.flag]! };
}

function withTargetOptions(command: Command): Command {
  for (const { flag, kind } of TARGETS) {
    command.option(`--${flag} <name-or-id>`, `The ${kind} (exact name or ID)`);
  }

  return command;
}

const attachCommand = withTargetOptions(new Command('attach')
  .description('Attach a firewall to an instance')
  .argument('<name-or-id>', 'Exact firewall name or ID'))
  .action(async (nameOrId: string, opts: TargetOptions) => {
    const target = pickTarget(opts);
    const api = await ApiClient.create();
    const firewall = await resolveForChange(api, nameOrId);
    const instance = await resolveResource<ResolvableResource>(api, target.listPath, target.kind, target.ref, { exact: true });

    const spinner = isJsonMode() ? null : ora('Attaching firewall...').start();
    await api.post(`${BASE}/${firewall.id}/attach`, { instance_type: target.type, instance_id: instance.id });

    if (isJsonMode()) {
      jsonOutput({ status: 'attaching', id: firewall.id, instance_type: target.type, instance_id: instance.id });
      return;
    }
    spinner!.succeed(`Attaching ${chalk.bold(firewall.name)} to ${target.kind} ${instance.name}; the rules are deployed in the background`);
  });

const detachCommand = withTargetOptions(new Command('detach')
  .description('Detach a firewall from an instance')
  .argument('<name-or-id>', 'Exact firewall name or ID'))
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .action(async (nameOrId: string, opts: TargetOptions) => {
    const target = pickTarget(opts);
    const api = await ApiClient.create();
    const firewall = await resolveForChange(api, nameOrId);
    const instance = await resolveResource<ResolvableResource>(api, target.listPath, target.kind, target.ref, { exact: true });

    // The API answers a detach of something never attached with success.
    const shown = (await api.get<{ firewall: Firewall }>(`${BASE}/${firewall.id}`)).firewall;
    if (shown.attached_instances?.some(i => i.type === target.type && i.id === instance.id) === false) {
      throw new ResourceNotFoundError(`Firewall ${firewall.name} is not attached to ${target.kind} ${instance.name}.`);
    }

    const proceed = await confirmDestruction(
      `detaching firewall ${firewall.name}`,
      `Detach firewall ${firewall.name} from ${target.kind} ${instance.name}? Its rules stop applying there.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Detaching firewall...').start();
    await api.post(`${BASE}/${firewall.id}/detach`, { instance_type: target.type, instance_id: instance.id });

    if (isJsonMode()) {
      jsonOutput({ status: 'detached', id: firewall.id, instance_type: target.type, instance_id: instance.id });
      return;
    }
    spinner!.succeed('Firewall detached');
  });

const deployCommand = new Command('deploy')
  .description("Apply a firewall's rules to the instances it is attached to")
  .argument('<name-or-id>', 'Exact firewall name or ID')
  .action(async (nameOrId: string) => {
    const api = await ApiClient.create();
    const firewall = await resolveForChange(api, nameOrId);
    const spinner = isJsonMode() ? null : ora('Deploying firewall...').start();
    await api.post(`${BASE}/${firewall.id}/deploy`);

    if (isJsonMode()) {
      jsonOutput({ status: 'deploying', id: firewall.id });
      return;
    }
    spinner!.succeed('Firewall deployment initiated');
  });

export const firewallsCommand = new Command('firewalls')
  .alias('firewall')
  .description('Manage firewalls')
  .addCommand(lsCommand)
  .addCommand(getCommand)
  .addCommand(createCommand)
  .addCommand(updateCommand)
  .addCommand(rmCommand)
  .addCommand(attachCommand)
  .addCommand(detachCommand)
  .addCommand(deployCommand);
