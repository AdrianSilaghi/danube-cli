import { readFile, writeFile, mkdir, rm, rename, realpath, stat, lstat, chmod, open, readdir } from 'node:fs/promises';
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
/** The temporary files of `writeConfig`, which hold a token; the group is the pid of the writer. */
const TEMP_FILE = /^\.config\.json\.(\d+)\.[0-9a-f-]{36}\.tmp$/;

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
    const config = JSON.parse(raw) as DanubeConfig | null;
    // `logout` empties a linked file to `{}`: without a token there is no config.
    return config?.token ? config : null;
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
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const content = JSON.stringify(config, null, 2) + '\n';
  const current = await stat(CONFIG_FILE).catch(() => null);

  // A link whose target does not exist yet: write through it, which creates the target.
  if (current === null && (await lstat(CONFIG_FILE).catch(() => null))?.isSymbolicLink()) {
    await writeFile(CONFIG_FILE, content, { mode: 0o600 });
    return;
  }

  // A symlinked config.json (dotfiles managers) is followed: its target is replaced, the link stays.
  const target = await realpath(CONFIG_FILE).catch(() => CONFIG_FILE);
  await removeTempFiles([CONFIG_DIR, dirname(target)], isRunning);

  // Replacing a hard-linked file would leave its other names with the old token, so it is rewritten in place.
  if (current?.isFile() && current.nlink > 1) {
    await chmod(target, 0o600);
    await overwrite(target, content);
    return;
  }

  // `mode` only applies to a file that is created, so replace the file instead of
  // overwriting it: the token is never written into an existing, looser file, and
  // there is no later chmod that could fail after the content is saved.
  const tmp = join(dirname(target), `.config.json.${process.pid}.${randomUUID()}.tmp`);
  try {
    await writeFile(tmp, content, { mode: 0o600, flag: 'wx' });
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/**
 * Removes the stored token. Nothing to remove (no file, a link that leads nowhere, not a file) is a success;
 * a token that cannot be removed throws, and so does a leftover temporary file that may hold one.
 */
export async function deleteConfig(): Promise<void> {
  const target = await realpath(CONFIG_FILE).catch(() => CONFIG_FILE);
  const left = await removeTempFiles([CONFIG_DIR, dirname(target)]);
  await removeToken(target);
  if (left.length > 0) {
    throw new Error(`Logged out, but could not delete ${left.join(', ')}, which may hold a token: remove it by hand.`);
  }
}

async function removeToken(target: string): Promise<void> {
  try {
    const file = await stat(CONFIG_FILE);
    if (!file.isFile()) return;
    if (file.nlink === 1 && !(await lstat(CONFIG_FILE)).isSymbolicLink()) {
      await rm(CONFIG_FILE);
      return;
    }
    // Removing a linked config.json would leave the token readable under its other name: empty it, keep the link.
    await chmod(target, 0o600).catch(() => {});
    await overwrite(target, '{}\n');
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') return;
    throw new Error(`Could not remove your token from ${target}, so it is still there: ${message}. Remove it by hand.`);
  }
}

/** Rewrites a file without truncating it first: a write that fails keeps the old content. */
async function overwrite(path: string, content: string): Promise<void> {
  const handle = await open(path, 'r+');
  try {
    await handle.writeFile(content);
    await handle.truncate(Buffer.byteLength(content));
  } finally {
    await handle.close();
  }
}

/** A save that was killed leaves its temporary file, token and all. Returns the ones that could not be deleted. */
async function removeTempFiles(dirs: string[], keep: (pid: number) => boolean = () => false): Promise<string[]> {
  const left: string[] = [];
  for (const dir of new Set(dirs)) {
    for (const name of await readdir(dir).catch(() => [])) {
      const pid = TEMP_FILE.exec(name)?.[1];
      if (pid === undefined || keep(Number(pid))) continue;
      const path = join(dir, name);
      await rm(path, { force: true }).catch(() => left.push(path));
    }
  }
  return left;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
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
