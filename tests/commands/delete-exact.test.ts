import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockDelete = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: { create: () => Promise.resolve({ get: mockGet, post: mockPost, delete: mockDelete }) },
}));

const { buildProgram } = await import('../../src/program.js');

const resource = { id: 'abc-123', name: 'one', path: 'team/one' };
const page = { data: [resource], pagination: { current_page: 1, last_page: 1, per_page: 100, total: 1 } };

describe('commands that destroy do not act on the beginning of an id', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGet.mockReset().mockResolvedValue(page);
    mockPost.mockReset();
    mockDelete.mockReset();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    ['vps rm', ['abc', '--force']],
    ['vps reinstall', ['abc', '--image', 'ubuntu-24.04', '--force']],
    ['database rm', ['abc', '--force']],
    ['database replicas rm', ['abc', '1', '--force']],
    ['cache rm', ['abc', '--force']],
    ['queue rm', ['abc', '--force']],
    ['apps rm', ['abc', '--force']],
    ['storage buckets rm', ['abc', '--force']],
    ['uptime rm', ['abc', '--force']],
    ['metric-alerts rm', ['abc', '--force']],
    ['rapids rm', ['abc', '--force']],
    ['rapids schedules rm', ['abc', 'nightly']],
    ['registry repos rm', ['abc', '--force']],
    ['registry repos rm-tag', ['abc', 'latest', '--force']],
  ])('%s', async (path, args) => {
    let command = buildProgram();
    for (const part of path.split(' ')) command = command.commands.find(c => c.name() === part)!;

    await expect(command.parseAsync(args, { from: 'user' })).rejects.toThrow('not found');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockPost).not.toHaveBeenCalled();
  });
});
