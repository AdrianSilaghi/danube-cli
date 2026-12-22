import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFile, writeFile, rm, mkdir, stat, chmod, readdir, symlink, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

// Real config module on a throwaway home: these tests look at the file on disk.
const testDir = join(tmpdir(), `danube-env-token-${randomUUID()}`);
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return { ...actual, homedir: () => testDir };
});

const mockGet = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: { create: () => Promise.resolve({ get: mockGet }) },
}));

const mockSelect = vi.fn();
vi.mock('@inquirer/prompts', () => ({ select: (...args: unknown[]) => mockSelect(...args) }));

vi.mock('../../src/lib/version.js', () => ({
  PACKAGE_NAME: '@danubedata/cli',
  getCurrentVersion: () => '1.0.0',
  checkForUpdate: vi.fn(),
}));

const { projectCommand } = await import('../../src/commands/project.js');
const { configCommand } = await import('../../src/commands/upgrade.js');

const configFile = join(testDir, '.danube', 'config.json');
const stored = { token: 'file-token', teamId: 1, teamName: 'Team A' };
// The same token and API as the stored ones, so select is allowed to save.
const envMatchesStored = () => {
  process.env.DANUBE_TOKEN = stored.token;
  delete process.env.DANUBE_API_BASE;
};
const readFileConfig = async () => JSON.parse(await readFile(configFile, 'utf-8'));

describe('commands that rewrite the config file never persist the environment', () => {
  const originalIsTTY = process.stdin.isTTY;

  beforeEach(async () => {
    await mkdir(join(testDir, '.danube'), { recursive: true });
    await writeFile(configFile, JSON.stringify(stored), { mode: 0o600 });
    process.env.DANUBE_TOKEN = 'env-token-only-for-this-command';
    process.env.DANUBE_API_BASE = 'http://localhost:9999';
    delete process.env.DANUBE_TEAM_ID;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mockGet.mockReset();
    mockSelect.mockReset();
    mockGet.mockResolvedValue({
      data: [
        { id: 1, name: 'Team A', personal_team: true },
        { id: 2, name: 'Team B', personal_team: false },
      ],
    });
  });

  afterEach(async () => {
    delete process.env.DANUBE_TOKEN;
    delete process.env.DANUBE_API_BASE;
    Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
    vi.restoreAllMocks();
    await rm(testDir, { recursive: true, force: true });
  });

  it('project select --project keeps the stored token', async () => {
    envMatchesStored();
    await projectCommand.parseAsync(['node', 'test', 'select', '--project', '2']);

    expect(await readFileConfig()).toEqual({ token: 'file-token', teamId: 2, teamName: 'Team B' });
  });

  it('project select with a single project keeps the stored token', async () => {
    envMatchesStored();
    mockGet.mockResolvedValue({ data: [{ id: 2, name: 'Team B', personal_team: false }] });

    await projectCommand.parseAsync(['node', 'test', 'select']);

    expect(await readFileConfig()).toEqual({ token: 'file-token', teamId: 2, teamName: 'Team B' });
  });

  it('project select by prompt keeps the stored token', async () => {
    envMatchesStored();
    mockSelect.mockResolvedValue(2);

    await projectCommand.parseAsync(['node', 'test', 'select']);

    expect(await readFileConfig()).toEqual({ token: 'file-token', teamId: 2, teamName: 'Team B' });
  });

  it('project select does not write the token back after a logout during its prompt', async () => {
    envMatchesStored();
    mockSelect.mockImplementation(async () => {
      await rm(configFile);
      return 2;
    });

    await expect(projectCommand.parseAsync(['node', 'test', 'select'])).rejects.toThrow(/danube login/);

    await expect(readFile(configFile, 'utf-8')).rejects.toThrow(/ENOENT/);
  });

  it('project select does not save into a login made during its prompt', async () => {
    delete process.env.DANUBE_TOKEN;
    delete process.env.DANUBE_API_BASE;
    const other = { token: 'another-account' };
    mockSelect.mockImplementation(async () => {
      await writeFile(configFile, JSON.stringify(other));
      return 2;
    });

    await expect(projectCommand.parseAsync(['node', 'test', 'select'])).rejects.toThrow(/changed/);

    expect(await readFileConfig()).toEqual(other);
  });

  it('project select does not save into a file whose token differs from the env token that validated the list', async () => {
    await expect(projectCommand.parseAsync(['node', 'test', 'select', '--project', '2'])).rejects.toThrow(/wrong token/);

    expect(await readFileConfig()).toEqual(stored);
  });

  it('project select does not save into a file for another API than the one that validated the list', async () => {
    envMatchesStored();
    process.env.DANUBE_API_BASE = 'https://staging.example.test';

    await expect(projectCommand.parseAsync(['node', 'test', 'select', '--project', '2'])).rejects.toThrow(/wrong API/);

    expect(await readFileConfig()).toEqual(stored);
  });

  it('project select ignores a trailing newline on DANUBE_TOKEN and a trailing slash on the API', async () => {
    await writeFile(configFile, JSON.stringify({ ...stored, apiBase: 'https://staging.example.test' }));
    process.env.DANUBE_TOKEN = 'file-token\n';
    process.env.DANUBE_API_BASE = 'https://staging.example.test/';

    await projectCommand.parseAsync(['node', 'test', 'select', '--project', '2']);

    expect(await readFileConfig()).toEqual({ ...stored, apiBase: 'https://staging.example.test', teamId: 2, teamName: 'Team B' });
  });

  it('project clear keeps the stored token', async () => {
    await projectCommand.parseAsync(['node', 'test', 'clear']);

    expect(await readFileConfig()).toEqual({ token: 'file-token' });
  });

  it('config set auto-update keeps the stored token', async () => {
    await configCommand.parseAsync(['node', 'test', 'set', 'auto-update', 'true']);

    expect(await readFileConfig()).toEqual({ ...stored, autoUpdate: true });
  });

  it('refuses to select a project it cannot save, rather than reporting a success', async () => {
    await rm(configFile);
    const logSpy = vi.spyOn(console, 'log');
    mockSelect.mockResolvedValue(2);
    const onlyB = { data: [{ id: 2, name: 'Team B', personal_team: false }] };

    await expect(projectCommand.parseAsync(['node', 'test', 'select', '--project', '2'])).rejects.toThrow(/DANUBE_TEAM_ID/);
    mockGet.mockResolvedValue(onlyB);
    await expect(projectCommand.parseAsync(['node', 'test', 'select'])).rejects.toThrow(/DANUBE_TEAM_ID/);
    mockGet.mockResolvedValue({ data: [...onlyB.data, { id: 1, name: 'Team A', personal_team: true }] });
    await expect(projectCommand.parseAsync(['node', 'test', 'select'])).rejects.toThrow(/DANUBE_TEAM_ID/);

    expect(mockSelect).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('Selected project'));
    await expect(readFile(configFile, 'utf-8')).rejects.toThrow(/ENOENT/);
  });

  it('refuses the same way when the config file is corrupt', async () => {
    await writeFile(configFile, '{not json');

    await expect(projectCommand.parseAsync(['node', 'test', 'select', '--project', '2'])).rejects.toThrow(/DANUBE_TEAM_ID/);

    expect(await readFile(configFile, 'utf-8')).toBe('{not json');
  });

  it('writes nothing for clear or config set when only the environment holds a token', async () => {
    await rm(configFile);

    await projectCommand.parseAsync(['node', 'test', 'clear']);
    await expect(configCommand.parseAsync(['node', 'test', 'set', 'auto-update', 'true'])).rejects.toThrow(/danube login/);

    await expect(readFile(configFile, 'utf-8')).rejects.toThrow(/ENOENT/);
  });

  it('keeps the file private when it already existed with looser permissions', async () => {
    await chmod(configFile, 0o644);
    envMatchesStored();
    const before = (await stat(configFile)).ino;

    await projectCommand.parseAsync(['node', 'test', 'select', '--project', '2']);

    // A replaced file, not the loose one overwritten: the token never sat in a 0644 inode.
    expect((await stat(configFile)).ino).not.toBe(before);
    expect((await stat(configFile)).mode & 0o777).toBe(0o600);
    expect((await readdir(join(testDir, '.danube'))).sort()).toEqual(['config.json']);
  });

  it('writes through a symlinked config file, leaving the link in place', async () => {
    const real = join(testDir, 'dotfiles', 'config.json');
    await mkdir(join(testDir, 'dotfiles'), { recursive: true });
    await rm(configFile);
    await writeFile(real, JSON.stringify(stored), { mode: 0o600 });
    await symlink(real, configFile);
    envMatchesStored();

    await projectCommand.parseAsync(['node', 'test', 'select', '--project', '2']);

    expect((await lstat(configFile)).isSymbolicLink()).toBe(true);
    expect((await stat(real)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(real, 'utf-8'))).toEqual({ token: 'file-token', teamId: 2, teamName: 'Team B' });
    expect(await readdir(join(testDir, 'dotfiles'))).toEqual(['config.json']);
  });

  it('still lets the environment token win for reads', async () => {
    const { readConfig, getToken } = await import('../../src/lib/config.js');

    expect((await readConfig())?.token).toBe('env-token-only-for-this-command');
    expect(getToken(await readConfig())).toBe('env-token-only-for-this-command');
  });
});
