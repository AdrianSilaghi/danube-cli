import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '../../src/lib/errors.js';
import { setJsonMode } from '../../src/lib/json-mode.js';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPut = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: { create: () => Promise.resolve({ get: mockGet, post: mockPost, put: mockPut }) },
}));
vi.mock('ora', () => ({
  default: () => ({ start: vi.fn().mockReturnThis(), succeed: vi.fn().mockReturnThis(), fail: vi.fn().mockReturnThis() }),
}));

const { buildProgram } = await import('../../src/program.js');

/** Commander keeps parsed options on the command, so every run gets fresh modules' worth of state. */
const command = (path: string) => {
  let found = buildProgram();
  for (const part of path.split(' ')) found = found.commands.find(c => c.name() === part)!;
  for (const option of found.options) found.setOptionValue(option.attributeName(), option.defaultValue);
  return found;
};
const run = (path: string, args: string[]) => command(path).parseAsync(args, { from: 'user' });

const page = (data: unknown[]) => ({ data, pagination: { current_page: 1, last_page: 1, per_page: 100, total: data.length } });
const resource = {
  id: 'abc-123', name: 'one', status: 'running', cpu_cores: 1, memory_size_gb: 1, memory_size_mb: 1024,
  storage_size_gb: 1, created_at: '2026-01-01T00:00:00Z',
};

const kinds = [
  {
    path: 'vps', url: '/api/v1/vps', key: 'instance',
    create: ['--name', 'one', '--image', 'ubuntu-24.04', '--plan', 'nano_shared', '--cpu-platform', 'amd', '--ssh-key-id', '1'],
  },
  {
    path: 'database', url: '/api/v1/database', key: 'instance',
    create: ['--name', 'one', '--provider', 'postgresql', '--profile', 'small'],
  },
  {
    path: 'storage buckets', url: '/api/v1/storage/buckets', key: 'bucket',
    create: ['--name', 'one', '--region', 'fsn1'],
  },
];

describe('delete protection', () => {
  let log: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;
  const output = () => log.mock.calls.map(c => c[0]).join('\n');
  const warnings = () => warn.mock.calls.map(c => c[0]).join('\n');

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGet.mockReset();
    mockPost.mockReset();
    mockPut.mockReset();
  });
  afterEach(() => {
    setJsonMode(false);
    vi.restoreAllMocks();
  });

  describe.each(kinds)('$path', ({ path, url, key, create }) => {
    it('create --delete-protection sends it, and says nothing more when the server turned it on', async () => {
      mockPost.mockResolvedValue({ [key]: { ...resource, delete_protection: true } });
      await run(`${path} create`, [...create, '--delete-protection']);
      expect(mockPost.mock.calls[0]![1]).toMatchObject({ delete_protection: true });
      expect(warnings()).toBe('');
    });

    it('create warns when the server ignored the flag', async () => {
      mockPost.mockResolvedValue({ [key]: resource });
      await run(`${path} create`, [...create, '--delete-protection']);
      expect(warnings()).toContain('delete protection is NOT on');
    });

    it.each([
      [resource, [expect.stringContaining('delete protection is NOT on')]],
      [{ ...resource, delete_protection: true }, undefined],
    ])('create --json puts the warning in meta.warnings (%#)', async (created, warned) => {
      setJsonMode(true);
      mockPost.mockResolvedValue({ [key]: created });
      await run(`${path} create`, [...create, '--delete-protection']);
      const envelope = JSON.parse(output());
      expect(envelope.success).toBe(true);
      expect(envelope.meta.warnings).toEqual(warned);
    });

    it('create without the flag sends no delete_protection', async () => {
      mockPost.mockResolvedValue({ [key]: resource });
      await run(`${path} create`, create);
      expect(mockPost.mock.calls[0]![1]).not.toHaveProperty('delete_protection');
      expect(warnings()).toBe('');
    });

    it.each([['on', true], ['off', false]])('delete-protection %s', async (state, enabled) => {
      mockGet.mockResolvedValue(page([resource]));
      mockPut.mockResolvedValue({ message: 'ok', delete_protection: enabled });
      await run(`${path} delete-protection`, ['one', state]);
      expect(mockPut).toHaveBeenCalledWith(`${url}/abc-123/delete-protection`, { enabled });
    });

    it('delete-protection takes a name or a full id, not the beginning of one', async () => {
      mockGet.mockResolvedValue(page([resource]));
      await expect(run(`${path} delete-protection`, ['abc', 'off'])).rejects.toThrow('not found');
      expect(mockPut).not.toHaveBeenCalled();
    });

    it('delete-protection says so when the server does not have the endpoint', async () => {
      mockGet.mockResolvedValueOnce(page([resource])).mockResolvedValueOnce({ [key]: resource });
      mockPut.mockRejectedValue(new ApiError(404, 'The route could not be found.'));
      await expect(run(`${path} delete-protection`, ['one', 'on'])).rejects.toThrow('does not support delete protection yet');
      expect(mockGet).toHaveBeenLastCalledWith(`${url}/abc-123`);
    });

    it('delete-protection does not blame the server for a resource that is gone', async () => {
      mockGet.mockResolvedValueOnce(page([resource])).mockRejectedValueOnce(new ApiError(404, 'No query results.'));
      mockPut.mockRejectedValue(new ApiError(404, 'No query results.'));
      await expect(run(`${path} delete-protection`, ['one', 'on'])).rejects.toMatchObject({ statusCode: 404, message: 'No query results.' });
    });

    it('delete-protection passes a refusal through', async () => {
      mockGet.mockResolvedValue(page([resource]));
      mockPut.mockRejectedValue(new ApiError(403, 'This action is unauthorized.'));
      await expect(run(`${path} delete-protection`, ['one', 'on'])).rejects.toThrow('unauthorized');
    });

    it.each([[true, 'on'], [false, 'off']])('get shows %s as %s, and nothing for a server without it', async (value, shown) => {
      const shownResource = { ...resource, delete_protection: value };
      mockGet.mockResolvedValueOnce(page([resource])).mockResolvedValueOnce({ [key]: shownResource, connection_info: {} });
      await run(`${path} get`, ['one']);
      expect(output()).toMatch(new RegExp(`Delete Protection\\s+${shown}`));

      log.mockClear();
      mockGet.mockResolvedValueOnce(page([resource])).mockResolvedValueOnce({ [key]: resource, connection_info: {} });
      await run(`${path} get`, ['one']);
      expect(output()).not.toContain('Delete Protection');
    });
  });

  it('a bucket get shows why S3 may not follow it', async () => {
    const bucket = { ...resource, delete_protection: true, delete_protection_error: 'The storage gateway refused it.' };
    mockGet.mockResolvedValueOnce(page([resource])).mockResolvedValueOnce({ bucket });
    await run('storage buckets get', ['one']);
    expect(output()).toContain('The storage gateway refused it.');
  });

  it('refuses a state that is not on or off', async () => {
    const cmd = command('vps delete-protection').exitOverride().configureOutput({ writeErr: () => {} });
    await expect(cmd.parseAsync(['one', 'yes'], { from: 'user' })).rejects.toThrow('Allowed choices are on, off');
    expect(mockPut).not.toHaveBeenCalled();
  });
});
