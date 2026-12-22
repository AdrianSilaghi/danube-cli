import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFile, writeFile, rm, mkdir, link, symlink, stat, lstat, chmod, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

const testDir = join(tmpdir(), `danube-config-file-${randomUUID()}`);
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return { ...actual, homedir: () => testDir };
});

// Makes a write through an open handle fail, as a full disk would.
const disk = vi.hoisted(() => ({ full: false }));
vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      if (disk.full) {
        handle.writeFile = () => Promise.reject(Object.assign(new Error('no space left'), { code: 'ENOSPC' }));
      }
      return handle;
    },
  };
});

const { readStoredConfig, writeConfig, deleteConfig } = await import('../src/lib/config.js');

const configDir = join(testDir, '.danube');
const configFile = join(configDir, 'config.json');
const otherDir = join(testDir, 'dotfiles');
const otherName = join(otherDir, 'config.json');
const oldContent = '{"token":"an-old-token-longer-than-the-new-one"}';
const mode = async (path: string) => (await stat(path)).mode & 0o777;
const tempName = (pid: number) => `.config.json.${pid}.${randomUUID()}.tmp`;
// A pid above every system's maximum: no such process.
const DEAD_PID = 2_000_000_000;

describe('the config file on disk', () => {
  beforeEach(async () => {
    disk.full = false;
    await mkdir(configDir, { recursive: true });
    await mkdir(otherDir, { recursive: true });
  });

  afterEach(async () => {
    await chmod(configDir, 0o755).catch(() => {});
    await chmod(otherDir, 0o755).catch(() => {});
    await rm(testDir, { recursive: true, force: true });
  });

  describe.each([
    ['a directory', () => mkdir(configFile, { mode: 0o755 }), configFile],
    ['a link to a directory', () => symlink(otherDir, configFile), otherDir],
  ])('when config.json is %s', (_what, arrange, directory) => {
    beforeEach(async () => {
      await arrange();
      await chmod(directory, 0o755);
    });

    it('fails to save and leaves the directory as it was', async () => {
      await expect(writeConfig({ token: 'new' })).rejects.toThrow();
      expect(await mode(directory)).toBe(0o755);
    });

    it('counts as logged out', async () => {
      await expect(deleteConfig()).resolves.toBeUndefined();
      expect(await mode(directory)).toBe(0o755);
    });
  });

  it.each([
    ['whose target is missing', otherName],
    ['whose target directory is missing', join(testDir, 'gone', 'config.json')],
    ['that loops', configFile],
  ])('counts a link %s as logged out, and keeps it', async (_what, target) => {
    await symlink(target, configFile);

    await expect(deleteConfig()).resolves.toBeUndefined();

    expect((await lstat(configFile)).isSymbolicLink()).toBe(true);
    await expect(readFile(otherName)).rejects.toThrow(/ENOENT/);
  });

  it('creates the target of a dangling link and keeps the link', async () => {
    await symlink(otherName, configFile);

    await writeConfig({ token: 'new' });

    expect((await lstat(configFile)).isSymbolicLink()).toBe(true);
    expect(JSON.parse(await readFile(otherName, 'utf-8'))).toEqual({ token: 'new' });
    expect(await mode(otherName)).toBe(0o600);
  });

  describe('when it is hard-linked', () => {
    beforeEach(async () => {
      await writeFile(otherName, oldContent, { mode: 0o600 });
      await link(otherName, configFile);
    });

    it('keeps the old content when the write fails', async () => {
      disk.full = true;

      await expect(writeConfig({ token: 'new' })).rejects.toThrow(/no space left/);

      expect(await readFile(otherName, 'utf-8')).toBe(oldContent);
    });

    it('leaves nothing of a longer old content behind', async () => {
      await writeConfig({ token: 'new' });
      expect(JSON.parse(await readFile(otherName, 'utf-8'))).toEqual({ token: 'new' });
    });

    it('reads as logged out once emptied', async () => {
      await deleteConfig();
      expect(await readStoredConfig()).toBeNull();
    });
  });

  it('empties a read-only linked file it owns', async () => {
    await writeFile(otherName, oldContent, { mode: 0o400 });
    await symlink(otherName, configFile);

    await deleteConfig();

    expect(await readFile(otherName, 'utf-8')).toBe('{}\n');
  });

  // root ignores permissions, so there is nothing to refuse it.
  it.skipIf(process.getuid?.() === 0)('says where the token is when it cannot be removed', async () => {
    await writeFile(configFile, oldContent);
    await chmod(configDir, 0o500);

    await expect(deleteConfig()).rejects.toThrow(/Could not remove your token from \S+\.danube\/config\.json, so it is still there/);
  });

  it('removes temporary files a killed save left behind, on logout', async () => {
    await writeFile(otherName, oldContent);
    await symlink(otherName, configFile);
    for (const dir of [configDir, dirname(otherName)]) {
      await writeFile(join(dir, tempName(DEAD_PID)), oldContent);
      await writeFile(join(dir, tempName(process.ppid)), oldContent);
    }

    await deleteConfig();

    expect(await readdir(configDir)).toEqual(['config.json']);
    expect(await readdir(otherDir)).toEqual(['config.json']);
  });

  it('removes them on the next save too, but not one a running process is writing', async () => {
    const running = tempName(process.ppid);
    await writeFile(join(configDir, running), oldContent);
    await writeFile(join(configDir, tempName(DEAD_PID)), oldContent);
    await writeFile(join(configDir, 'notes.tmp'), 'mine');

    await writeConfig({ token: 'new' });

    expect((await readdir(configDir)).sort()).toEqual([running, 'config.json', 'notes.tmp'].sort());
  });

  it.skipIf(process.getuid?.() === 0)('logs out past a temporary file it cannot delete, then names it', async () => {
    const leftover = join(otherDir, tempName(DEAD_PID));
    await writeFile(otherName, oldContent);
    await writeFile(leftover, oldContent);
    await symlink(otherName, configFile);
    await chmod(otherDir, 0o500);

    await expect(deleteConfig()).rejects.toThrow(/Logged out, but could not delete .*\.tmp, which may hold a token/);

    expect(await readFile(otherName, 'utf-8')).toBe('{}\n');
  });

  it.skipIf(process.getuid?.() === 0)('saves past a temporary file it cannot delete', async () => {
    await writeFile(otherName, oldContent);
    await symlink(otherName, configFile);
    await writeFile(join(configDir, tempName(DEAD_PID)), oldContent);
    await chmod(configDir, 0o500);

    await writeConfig({ token: 'new' });

    expect(JSON.parse(await readFile(otherName, 'utf-8'))).toEqual({ token: 'new' });
  });

  it('creates its folder for the user only', async () => {
    await rm(configDir, { recursive: true });

    await writeConfig({ token: 'new' });

    expect(await mode(configDir)).toBe(0o700);
  });
});
