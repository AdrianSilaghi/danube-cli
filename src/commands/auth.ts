import { Command } from 'commander';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { input } from '@inquirer/prompts';
import chalk from 'chalk';
import { writeConfig, getApiBase } from '../lib/config.js';
import { ApiError, UsageError } from '../lib/errors.js';
import { canPrompt } from '../lib/interactive.js';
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

/** Trade the code shown in the browser, plus this run's verifier, for an API token. */
async function exchangeCode(consoleBase: string, code: string, verifier: string): Promise<string> {
  const res = await fetch(`${consoleBase}/cli/token`, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': `DanubeCLI/${getCurrentVersion()}`,
    },
    body: JSON.stringify({ code, verifier }),
  });

  const data = (await res.json().catch(() => ({}))) as { token?: string; message?: string };

  if (!res.ok || !data.token) {
    console.error(chalk.red(data.message ?? `Sign-in failed with status ${res.status}. Run \`danube auth\` again.`));
    process.exit(1);
  }

  return data.token;
}

export const authCommand = new Command('auth')
  .description('Authenticate with DanubeData via browser')
  .action(async () => {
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
      const token = await exchangeCode(consoleBase, code, verifier);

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
