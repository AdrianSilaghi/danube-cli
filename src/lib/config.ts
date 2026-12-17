import { readFile, writeFile, mkdir, rm, rename, realpath } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';

export interface DanubeConfig {
  token: string;
  apiBase?: string;
  teamId?: number;
  teamName?: string;
  /**
   * Opt-in. When true the CLI installs SAME-MAJOR updates for you after a
   * command finishes. A major bump is never installed automatically however
   * this is set — a breaking change stays a decision, not a side effect.
   */
  autoUpdate?: boolean;
}

export const CONFIG_DIR = join(homedir(), '.danube');
const CONFIG_FILE = join(CONFIG_DIR, 'config.json');

export function getApiBase(): string {
  const base = process.env.DANUBE_API_BASE;
  if (base) {
    if (!base.startsWith('https://') && !base.startsWith('http://localhost') && !base.startsWith('http://127.')) {
      throw new Error(
        `DANUBE_API_BASE must use HTTPS. Got: ${base}. HTTP is only allowed for localhost development.`,
      );
    }
    return base;
  }
  return 'https://danubedata.ro';
}

/**
 * What is stored in the config file and nothing else. Anything that rewrites the
 * file must start from this, never from readConfig(): its env overlay would put
 * a DANUBE_TOKEN exported for one command onto disk.
 */
export async function readStoredConfig(): Promise<DanubeConfig | null> {
  try {
    const raw = await readFile(CONFIG_FILE, 'utf-8');
    return JSON.parse(raw) as DanubeConfig;
  } catch {
    // No config file
    return null;
  }
}

/** The effective config for reading: the stored file with env overrides applied. Never save its result. */
export async function readConfig(): Promise<DanubeConfig | null> {
  const fileConfig = await readStoredConfig();

  // Env var takes precedence for token
  const envToken = process.env.DANUBE_TOKEN;
  if (envToken) {
    return {
      ...fileConfig,
      token: envToken,
      apiBase: getApiBase(),
    };
  }

  return fileConfig;
}

export async function writeConfig(config: DanubeConfig): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });
  // `mode` only applies to a file that is created, so replace the file instead of
  // overwriting it: the token is never written into an existing, looser file, and
  // there is no later chmod that could fail after the content is saved.
  // A symlinked config.json (dotfiles managers) is followed: its target is replaced, the link stays.
  const target = await realpath(CONFIG_FILE).catch(() => CONFIG_FILE);
  const tmp = join(dirname(target), `.config.json.${process.pid}.${randomUUID()}.tmp`);
  try {
    await writeFile(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

export async function deleteConfig(): Promise<void> {
  try {
    await rm(CONFIG_FILE);
  } catch {
    // Ignore if file doesn't exist
  }
}

export function getToken(config: DanubeConfig | null): string | null {
  return process.env.DANUBE_TOKEN || config?.token || null;
}

export function getTeamId(config: DanubeConfig | null): number | null {
  const envTeamId = process.env.DANUBE_TEAM_ID;
  if (envTeamId) return Number(envTeamId);
  return config?.teamId ?? null;
}
