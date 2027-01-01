import { Command } from 'commander';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { input } from '@inquirer/prompts';
import chalk from 'chalk';
import { writeConfig, getApiBase } from '../lib/config.js';
import { ApiError, UsageError } from '../lib/errors.js';
import { canPrompt } from '../lib/interactive.js';
import { formatDate } from '../lib/output.js';
import { getCurrentVersion } from '../lib/version.js';
import type { User } from '../types/api.js';

/** The shape of the code the browser shows. */
const CODE_PATTERN = /^[A-Za-z0-9]{20}$/;

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] as const :
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] as const :
    ['xdg-open', [url]] as const;

  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {
    // Browser launch is best-effort — the authorize URL is already printed for manual use.
  });
  child.unref();
}

/** The longest life the console gives a token. */
const MAX_EXPIRY_DAYS = 3650;

function parseExpiryDays(value: string): number {
  const days = /^\d+$/.test(value) ? Number(value) : 0;
  if (days < 1 || days > MAX_EXPIRY_DAYS) {
    throw new UsageError(`--expires-in-days takes a whole number of days from 1 to ${MAX_EXPIRY_DAYS}.`);
  }
  return days;
}

/** Trade the code shown in the browser, plus this run's verifier, for an API token. */
async function exchangeCode(
  consoleBase: string,
  code: string,
  verifier: string,
  expiresInDays?: number,
): Promise<{ token: string; expiresAt?: string }> {
  const res = await fetch(`${consoleBase}/cli/token`, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': `DanubeCLI/${getCurrentVersion()}`,
    },
    body: JSON.stringify({ code, verifier, expires_in_days: expiresInDays }),
  });

  const data = (await res.json().catch(() => ({}))) as { token?: string; expires_at?: string | null; message?: string };

  if (!res.ok || !data.token) {
    console.error(chalk.red(data.message ?? `Sign-in failed with status ${res.status}. Run \`danube auth\` again.`));
    process.exit(1);
  }

  return { token: data.token, expiresAt: data.expires_at ?? undefined };
}

export const authCommand = new Command('auth')
  .description('Authenticate with DanubeData via browser')
  .option('--expires-in-days <days>', 'Make the token stop working after this many days (default: it does not expire)')
  .action(async (opts: { expiresInDays?: string }) => {
    const expiresInDays = opts.expiresInDays === undefined ? undefined : parseExpiryDays(opts.expiresInDays);

    // Checked before the browser opens: there would be nowhere to paste the code.
    if (!canPrompt()) {
      throw new UsageError('`danube auth` needs a terminal to paste a code into. Use DANUBE_TOKEN or `danube login --token`.');
    }

    const apiBase = getApiBase();
    const consoleBase = apiBase.replace('://', '://console.');
    const verifier = randomBytes(32).toString('hex');
    const challenge = createHash('sha256').update(verifier).digest('hex');

    // One query parameter only: on Windows `cmd /c start` would read `&` as a new command.
    const authorizeUrl = `${consoleBase}/cli/authorize?challenge=${challenge}`;

    console.log(chalk.bold('Authenticating with DanubeData...\n'));
    console.log(`Opening browser to: ${chalk.cyan(authorizeUrl)}\n`);

    openBrowser(authorizeUrl);

    // Anything else is asked again, and never sent: a pasted link, or the next line of a
    // pasted script in a shell that hands its lines over one by one.
    const code = (await input({
      message: 'Paste the code from your browser:',
      validate: (value) => CODE_PATTERN.test(value.trim()) || 'That is not the code. Paste the 20 characters shown in your browser.',
      theme: { validationFailureMode: 'clear' },
    })).trim();

    try {
      const { token, expiresAt } = await exchangeCode(consoleBase, code, verifier, expiresInDays);

      // Validate the token
      const res = await fetch(`${apiBase}/api/user`, {
        headers: {
          'Accept': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        if (res.status === 401) {
          console.error(chalk.red('Received invalid token from server.'));
          process.exit(1);
        }
        throw new ApiError(res.status, `Token validation failed with status ${res.status}`);
      }

      const user = (await res.json()) as User;
      await writeConfig({ token, apiBase });

      console.log(chalk.green(`\nAuthenticated as ${chalk.bold(user.name)} (${user.email})`));
      if (expiresAt) {
        console.log(`The token expires on ${formatDate(expiresAt)}.`);
      } else if (expiresInDays !== undefined) {
        console.error(chalk.yellow('Warning: the server set no expiry, so this token does not expire. If that is not what you want, delete it in the console under Security, API tokens.'));
      }
    } catch (err) {
      if (err instanceof ApiError) throw err;
      // What fetch throws when no answer arrives at all.
      if (err instanceof TypeError) {
        console.error(chalk.red('Could not reach DanubeData. Run `danube auth` again.'));
        process.exit(1);
      }
      throw err;
    }
  });
