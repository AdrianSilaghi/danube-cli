import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFile, writeFile, rm, mkdir, link, symlink, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

// We need to mock homedir before importing config
const testDir = join(tmpdir(), `danube-test-${randomUUID()}`);

vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return { ...actual, homedir: () => testDir };
});

const { readConfig, writeConfig, deleteConfig, getApiBase, getToken } = await import('../src/lib/config.js');

describe('config', () => {
  beforeEach(async () => {
    await mkdir(testDir, { recursive: true });
    delete process.env.DANUBE_TOKEN;
    delete process.env.DANUBE_API_BASE;
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
  });

  it('returns null when no config exists', async () => {
    const config = await readConfig();
    expect(config).toBeNull();
  });

  it('writes and reads config', async () => {
    await writeConfig({ token: 'test-token-123' });
    const config = await readConfig();
    expect(config).toEqual({ token: 'test-token-123' });
  });

  it('deletes config', async () => {
    await writeConfig({ token: 'test-token-123' });
    await deleteConfig();
    const config = await readConfig();
    expect(config).toBeNull();
  });

  describe.each([['hard link', link], ['symlink', symlink]])('a config.json that is a %s', (_kind, makeLink) => {
    const configFile = join(testDir, '.danube', 'config.json');
    const otherName = join(testDir, 'dotfiles-config.json');
    const tokenIn = async (file: string) => JSON.parse(await readFile(file, 'utf-8')).token;

    beforeEach(async () => {
      await mkdir(join(testDir, '.danube'), { recursive: true });
      await writeFile(otherName, '{"token":"old"}', { mode: 0o644 });
      await makeLink(otherName, configFile);
    });

    it('writes through it, keeping the link and tightening the mode', async () => {
      await writeConfig({ token: 'new' });
      expect(await tokenIn(otherName)).toBe('new');
      expect((await stat(configFile)).ino).toBe((await stat(otherName)).ino);
      expect((await stat(otherName)).mode & 0o777).toBe(0o600);
    });

    it('leaves no token under either name on delete', async () => {
      await deleteConfig();
      expect(await readFile(otherName, 'utf-8')).not.toContain('old');
      expect(getToken(await readConfig())).toBeNull();
    });
  });

  it('prefers env var over file', async () => {
    await writeConfig({ token: 'file-token' });
    process.env.DANUBE_TOKEN = 'env-token';
    const config = await readConfig();
    expect(config?.token).toBe('env-token');
  });

  it('getApiBase returns default', () => {
    expect(getApiBase()).toBe('https://danubedata.ro');
  });

  it('getApiBase respects env var', () => {
    process.env.DANUBE_API_BASE = 'http://localhost:8000';
    expect(getApiBase()).toBe('http://localhost:8000');
  });

  it('getToken returns null for empty config', () => {
    expect(getToken(null)).toBeNull();
  });

  it('getToken returns token from config', () => {
    expect(getToken({ token: 'abc' })).toBe('abc');
  });

  it('getToken prefers env var', () => {
    process.env.DANUBE_TOKEN = 'env-tk';
    expect(getToken({ token: 'cfg-tk' })).toBe('env-tk');
  });

  it('returns null on corrupted config file', async () => {
    await writeConfig({ token: 'test-token-123' });
    // Corrupt the config file
    const configFile = join(testDir, '.danube', 'config.json');
    await writeFile(configFile, '{invalid json!!!');
    const config = await readConfig();
    expect(config).toBeNull();
  });

  it('getApiBase rejects plain HTTP URLs', () => {
    process.env.DANUBE_API_BASE = 'http://evil.com';
    expect(() => getApiBase()).toThrow('DANUBE_API_BASE must use HTTPS');
  });

  it('getApiBase allows http://localhost', () => {
    process.env.DANUBE_API_BASE = 'http://localhost:8000';
    expect(getApiBase()).toBe('http://localhost:8000');
  });

  it('getApiBase allows http://127.0.0.1', () => {
    process.env.DANUBE_API_BASE = 'http://127.0.0.1:8000';
    expect(getApiBase()).toBe('http://127.0.0.1:8000');
  });
});
