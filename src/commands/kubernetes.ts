import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { ApiClient } from '../lib/api-client.js';
import { fetchAllPages } from '../lib/paginate.js';
import { resolveResource } from '../lib/resolve.js';
import { formatTable, statusColor, formatDate, printDetails } from '../lib/output.js';
import { isJsonMode, jsonOutput } from '../lib/json-mode.js';
import { confirmDestruction } from '../lib/interactive.js';
import { positiveInteger } from '../lib/parse-integer.js';
import { MissingFlagsError, UsageError } from '../lib/errors.js';
import type { KubernetesCluster } from '../types/api.js';

const BASE = '/api/v1/kubernetes';

const NOT_ENABLED = '\nAnswers 404 when Kubernetes is not enabled for your account.';

const resolveCluster = (api: ApiClient, nameOrId: string, exact = true): Promise<KubernetesCluster> =>
  resolveResource<KubernetesCluster>(api, BASE, 'cluster', nameOrId, { exact });

/**
 * `--pool name:plan:count`. Parsed in the action, not by Commander: an option
 * parser throws before `--json` takes effect.
 */
function parsePool(value: string): { name: string; plan: string; count: number } {
  const [name, plan, count, ...rest] = value.split(':');
  if (!name || !plan || !count || rest.length > 0) {
    throw new UsageError(`--pool takes <name>:<plan>:<count> (got "${value}").`);
  }

  return { name, plan, count: positiveInteger('--pool count', count) };
}

const lsCommand = new Command('ls')
  .description('List Kubernetes clusters')
  .addHelpText('after', NOT_ENABLED)
  .action(async () => {
    const api = await ApiClient.create();
    const { items, total, truncated } = await fetchAllPages<KubernetesCluster>(api, BASE);

    if (isJsonMode()) {
      jsonOutput(items);
      return;
    }

    if (items.length === 0) {
      console.log('No Kubernetes clusters found.');
      return;
    }

    console.log(formatTable(
      ['ID', 'NAME', 'STATUS', 'VERSION', 'NODES', 'ENDPOINT', 'CREATED'],
      items.map(c => [c.id, c.name, statusColor(c.status), c.k8s_version, c.node_count, c.endpoint || '-', formatDate(c.created_at)]),
    ));

    if (truncated) {
      console.log(chalk.dim(`Showing ${items.length} of ${total}. Refine with the web console for the full list.`));
    }
  });

const getCommand = new Command('get')
  .alias('show')
  .description('Show a Kubernetes cluster and its node pools')
  .argument('<name-or-id>', 'Cluster name or ID')
  .action(async (nameOrId: string) => {
    const api = await ApiClient.create();
    const cluster = await resolveCluster(api, nameOrId, false);

    if (isJsonMode()) {
      jsonOutput(cluster);
      return;
    }

    printDetails([
      ['ID', cluster.id],
      ['Name', cluster.name],
      ['Status', statusColor(cluster.status)],
      ['Version', cluster.k8s_version],
      ['IP family', cluster.ip_family],
      ['Service CIDR', cluster.service_cidr || '-'],
      ['Endpoint', cluster.endpoint || '-'],
      ['Nodes', String(cluster.node_count)],
      ['Created', formatDate(cluster.created_at)],
    ]);
    console.log('');
    console.log(formatTable(
      ['POOL', 'PLAN', 'NODES', 'STATUS'],
      cluster.pools.map(p => [p.name, p.plan, p.count, statusColor(p.status)]),
    ));
  });

const createCommand = new Command('create')
  .description('Create a Kubernetes cluster')
  .option('--name <name>', 'Cluster name (lowercase letters, digits, hyphens)')
  .option('--k8s-version <version>', 'Kubernetes version, such as 1.35')
  .option('--plan <plan>', 'Worker plan of a single node pool (a dedicated VPS plan)')
  .option('--nodes <count>', 'Worker nodes in that pool')
  .option('--pool <name:plan:count>', 'A node pool; repeat for more (instead of --plan and --nodes)', (value: string, all: string[] = []) => [...all, value])
  .option('--ip-family <family>', 'IP family (default: ipv4)')
  .addHelpText('after', `
Worker plans are the dedicated ones in \`danube vps create\`. The cluster is built
in the background: poll \`danube kubernetes get <name>\` until it is running.
${NOT_ENABLED}`)
  .action(async (opts: {
    name?: string; k8sVersion?: string; plan?: string; nodes?: string; ipFamily?: string;
    pool?: string[];
  }) => {
    if (opts.pool && (opts.plan !== undefined || opts.nodes !== undefined)) {
      throw new UsageError('Give --pool, or --plan with --nodes, not both.');
    }

    const missing = [
      ...(opts.name ? [] : ['--name']),
      ...(opts.k8sVersion ? [] : ['--k8s-version']),
      ...(opts.pool || (opts.plan && opts.nodes) ? [] : ['--plan and --nodes, or --pool']),
    ];
    if (missing.length > 0) throw new MissingFlagsError(missing, { promptable: false });

    const body: Record<string, unknown> = { name: opts.name, k8s_version: opts.k8sVersion };
    if (opts.pool) {
      body.pools = opts.pool.map(parsePool);
    } else {
      body.plan = opts.plan;
      body.nodes = positiveInteger('--nodes', opts.nodes!);
    }
    if (opts.ipFamily !== undefined) body.ip_family = opts.ipFamily;

    const api = await ApiClient.create();
    const spinner = isJsonMode() ? null : ora('Creating cluster...').start();
    const { data } = await api.post<{ data: KubernetesCluster }>(BASE, body);

    if (isJsonMode()) {
      jsonOutput(data);
      return;
    }
    spinner!.succeed(`Creating cluster ${chalk.bold(data.name)} (${data.id})`);
    console.log(chalk.dim(`Follow it with: danube kubernetes get ${data.name}`));
  });

const scaleCommand = new Command('scale')
  .description('Set the number of worker nodes in a node pool')
  .argument('<name-or-id>', 'Exact cluster name or ID')
  .option('--count <count>', 'Worker nodes the pool should have')
  .option('--pool <pool>', "Node pool name (default: the cluster's first pool)")
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .addHelpText('after', '\nLowering the count drains and deletes nodes, so the command asks first.')
  .action(async (nameOrId: string, opts: { count?: string; pool?: string; force?: boolean; yes?: boolean }) => {
    if (!opts.count) throw new MissingFlagsError(['--count'], { promptable: false });

    const count = positiveInteger('--count', opts.count);
    const body: Record<string, unknown> = { count };
    // The API trims input, so match the pool it will actually scale.
    const pool = opts.pool?.trim();
    if (pool !== undefined) body.pool = pool;

    const api = await ApiClient.create();
    const cluster = await resolveCluster(api, nameOrId);

    // The API takes the first pool when none is named. An unknown name is its to refuse.
    const target = pool === undefined ? cluster.pools[0] : cluster.pools.find(p => p.name === pool);
    if (target !== undefined && count < target.count) {
      const proceed = await confirmDestruction(
        `scaling down node pool ${target.name}`,
        `Scale pool ${target.name} of cluster ${cluster.name} from ${target.count} to ${count} nodes? The other ${target.count - count} are drained and deleted.`,
        opts.force || opts.yes,
      );
      if (!proceed) {
        console.log('Cancelled.');
        return;
      }
    }

    const spinner = isJsonMode() ? null : ora('Scaling node pool...').start();
    const res = await api.post<{ pool: string; target_count: number }>(`${BASE}/${cluster.id}/scale`, body);

    if (isJsonMode()) {
      jsonOutput({ status: 'scaling', id: cluster.id, pool: res.pool, target_count: res.target_count });
      return;
    }
    spinner!.succeed(`Scaling pool ${chalk.bold(res.pool)} to ${res.target_count} nodes`);
  });

const poolAddCommand = new Command('add')
  .description('Add a node pool to a running cluster')
  .argument('<cluster-name-or-id>', 'Exact cluster name or ID')
  .option('--name <name>', 'Pool name, unique in the cluster')
  .option('--plan <plan>', 'Worker plan (a dedicated VPS plan)')
  .option('--count <count>', 'Worker nodes')
  .action(async (nameOrId: string, opts: { name?: string; plan?: string; count?: string }) => {
    const missing = (['name', 'plan', 'count'] as const).filter(k => !opts[k]).map(k => `--${k}`);
    if (missing.length > 0) throw new MissingFlagsError(missing, { promptable: false });

    const body = { name: opts.name, plan: opts.plan, count: positiveInteger('--count', opts.count!) };

    const api = await ApiClient.create();
    const cluster = await resolveCluster(api, nameOrId);
    const spinner = isJsonMode() ? null : ora('Adding node pool...').start();
    const { data } = await api.post<{ data: KubernetesCluster }>(`${BASE}/${cluster.id}/pools`, body);

    if (isJsonMode()) {
      jsonOutput(data);
      return;
    }
    spinner!.succeed(`Adding node pool ${chalk.bold(opts.name!)} to ${data.name}`);
  });

const poolRmCommand = new Command('rm')
  .alias('delete')
  .description('Drain and remove a node pool')
  .argument('<cluster-name-or-id>', 'Exact cluster name or ID')
  .argument('<pool>', 'Pool name')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .action(async (nameOrId: string, pool: string, opts: { force?: boolean; yes?: boolean }) => {
    const api = await ApiClient.create();
    const cluster = await resolveCluster(api, nameOrId);

    const proceed = await confirmDestruction(
      `removal of node pool ${pool}`,
      `Remove node pool ${pool} from cluster ${cluster.name}? Its nodes are drained and deleted.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Removing node pool...').start();
    await api.delete(`${BASE}/${cluster.id}/pools/${encodeURIComponent(pool)}`);

    if (isJsonMode()) {
      jsonOutput({ status: 'deleting', id: cluster.id, pool });
      return;
    }
    spinner!.succeed('Node pool removal initiated');
  });

const poolsCommand = new Command('pools')
  .alias('pool')
  .description('Add and remove node pools (`kubernetes get` lists them)')
  .addCommand(poolAddCommand)
  .addCommand(poolRmCommand);

const rmCommand = new Command('rm')
  .alias('delete')
  .description('Delete a Kubernetes cluster with all its node pools and worker nodes')
  .argument('<name-or-id>', 'Exact cluster name or ID')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .action(async (nameOrId: string, opts: { force?: boolean; yes?: boolean }) => {
    const api = await ApiClient.create();
    const cluster = await resolveCluster(api, nameOrId);

    const proceed = await confirmDestruction(
      `deletion of cluster ${cluster.name}`,
      `Delete cluster ${cluster.name} (${cluster.id}) with every node pool and worker node? This cannot be undone.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Deleting cluster...').start();
    await api.delete(`${BASE}/${cluster.id}`);

    if (isJsonMode()) {
      jsonOutput({ status: 'deleting', id: cluster.id });
      return;
    }
    spinner!.succeed('Cluster deletion initiated');
  });

export const kubernetesCommand = new Command('kubernetes')
  .alias('k8s')
  .description('Manage Kubernetes clusters')
  .addCommand(lsCommand)
  .addCommand(getCommand)
  .addCommand(createCommand)
  .addCommand(scaleCommand)
  .addCommand(poolsCommand)
  .addCommand(rmCommand);
