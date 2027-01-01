import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { ApiClient } from '../lib/api-client.js';
import { fetchAllPages } from '../lib/paginate.js';
import { resolveResource } from '../lib/resolve.js';
import { formatTable, formatDate, printDetails } from '../lib/output.js';
import { isJsonMode, jsonOutput } from '../lib/json-mode.js';
import { confirmDestruction } from '../lib/interactive.js';
import { readInput } from '../lib/read-input.js';
import { MissingFlagsError, UsageError } from '../lib/errors.js';
import type { SshKey } from '../types/api.js';

const BASE = '/api/v1/ssh-keys';

/** IDs are numbers: as a prefix, "1" would also match 12. */
const resolveKey = (api: ApiClient, nameOrId: string): Promise<SshKey> =>
  resolveResource<SshKey>(api, BASE, 'SSH key', nameOrId, { exact: true });

/** One line of `<type> <base64> [comment]`, for the key types the API takes. */
const PUBLIC_KEY = /^(ssh-|ecdsa-sha2-|sk-)\S+[ \t]+[^\r\n]+$/;

/** The public key from --public-key or --file; nothing else leaves the machine. */
async function readPublicKey(opts: { publicKey?: string; file?: string }): Promise<string> {
  if (opts.publicKey !== undefined && opts.file !== undefined) {
    throw new UsageError('Give --public-key or --file, not both.');
  }

  let key = opts.publicKey;
  if (opts.file !== undefined) key = await readInput(opts.file, { sizeHint: 'a public key is at most 8 KB.' });
  if (key === undefined) throw new MissingFlagsError(['--file or --public-key'], { promptable: false });

  // An allow-list: private keys come in formats (PEM, PuTTY) no single marker covers.
  const line = key.trim();
  if (!PUBLIC_KEY.test(line)) {
    throw new UsageError(
      'That is not a public key (one line starting ssh-, ecdsa-sha2- or sk-), so it was not sent. Give the .pub file.',
    );
  }

  return line;
}

const lsCommand = new Command('ls')
  .description('List your SSH keys')
  .action(async () => {
    const api = await ApiClient.create();
    const { items, total, truncated } = await fetchAllPages<SshKey>(api, BASE);

    if (isJsonMode()) {
      jsonOutput(items);
      return;
    }

    if (items.length === 0) {
      console.log('No SSH keys found.');
      return;
    }

    console.log(formatTable(
      ['ID', 'NAME', 'FINGERPRINT', 'DEFAULT', 'CREATED'],
      items.map(k => [k.id, k.name, k.fingerprint, k.is_default ? 'yes' : 'no', formatDate(k.created_at)]),
    ));

    if (truncated) {
      console.log(chalk.dim(`Showing ${items.length} of ${total}. Refine with the web console for the full list.`));
    }
  });

const getCommand = new Command('get')
  .alias('show')
  .description('Show an SSH key')
  .argument('<name-or-id>', 'Exact key name or ID')
  .action(async (nameOrId: string) => {
    const api = await ApiClient.create();
    const key = await resolveKey(api, nameOrId);

    if (isJsonMode()) {
      jsonOutput(key);
      return;
    }

    printDetails([
      ['ID', String(key.id)],
      ['Name', key.name],
      ['Fingerprint', key.fingerprint],
      ['Default', key.is_default ? 'yes' : 'no'],
      ['Created', formatDate(key.created_at)],
      ['Public key', key.public_key],
    ]);
  });

const createCommand = new Command('create')
  .description('Add an SSH public key to your account')
  .option('--name <name>', 'Key name')
  .option('--file <path>', 'Public key file such as ~/.ssh/id_ed25519.pub, or - for the standard input')
  .option('--public-key <key>', 'The public key itself')
  .option('--default', 'Make it your default key')
  .action(async (opts: { name?: string; file?: string; publicKey?: string; default?: boolean }) => {
    if (!opts.name) throw new MissingFlagsError(['--name'], { promptable: false });

    const body: Record<string, unknown> = { name: opts.name, public_key: await readPublicKey(opts) };
    if (opts.default) body.is_default = true;

    const api = await ApiClient.create();
    const spinner = isJsonMode() ? null : ora('Adding SSH key...').start();
    const { key } = await api.post<{ key: SshKey }>(BASE, body);

    if (isJsonMode()) {
      jsonOutput(key);
      return;
    }
    spinner!.succeed(`Added SSH key ${chalk.bold(key.name)} (${key.id})`);
  });

const rmCommand = new Command('rm')
  .alias('delete')
  .description('Delete an SSH key from your account')
  .argument('<name-or-id>', 'Exact key name or ID')
  .option('-f, --force', 'Skip confirmation')
  .option('-y, --yes', 'Alias for --force')
  .action(async (nameOrId: string, opts: { force?: boolean; yes?: boolean }) => {
    const api = await ApiClient.create();
    const key = await resolveKey(api, nameOrId);

    const proceed = await confirmDestruction(
      `deletion of SSH key ${key.name}`,
      `Delete SSH key ${key.name} (${key.fingerprint}) from your account? This cannot be undone.`,
      opts.force || opts.yes,
    );
    if (!proceed) {
      console.log('Cancelled.');
      return;
    }

    const spinner = isJsonMode() ? null : ora('Deleting SSH key...').start();
    await api.delete(`${BASE}/${key.id}`);

    if (isJsonMode()) {
      jsonOutput({ status: 'deleted', id: key.id });
      return;
    }
    spinner!.succeed('SSH key deleted');
  });

export const sshKeysCommand = new Command('ssh-keys')
  .alias('ssh-key')
  .description('Manage your SSH keys')
  .addCommand(lsCommand)
  .addCommand(getCommand)
  .addCommand(createCommand)
  .addCommand(rmCommand);
