import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '../../src/lib/errors.js';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: { create: () => Promise.resolve({ get: mockGet, post: mockPost }) },
}));
const succeed = vi.fn();
const info = vi.fn();
vi.mock('ora', () => ({
  default: () => ({ start: vi.fn().mockReturnThis(), succeed, info, fail: vi.fn() }),
}));

const { createRestoreCommand, reportScheduled, statusText } = await import('../../src/lib/delete-recovery.js');
const { setJsonMode } = await import('../../src/lib/json-mode.js');
const { setProjectOverride } = await import('../../src/lib/project-context.js');

const listed = (extra = {}) => ({ data: [{ id: 'abc-123', name: 'one', ...extra }], pagination: { current_page: 1, last_page: 1, per_page: 100, total: 1 } });
const page = listed({ delete_after: '2099-01-04T18:20:00+00:00' });
const restore = (ref: string) => createRestoreCommand({ noun: 'database', kind: 'database', listPath: '/api/v1/database' })
  .parseAsync([ref], { from: 'user' });

describe('delete recovery', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    succeed.mockReset();
    info.mockReset();
  });
  afterEach(() => {
    setJsonMode(false);
    setProjectOverride(null);
    vi.restoreAllMocks();
  });

  it('shows the status as it is unless a delete is waiting', () => {
    expect(statusText({ status: 'stopped' })).toContain('stopped');
    expect(statusText({ status: 'stopped', delete_after: null })).not.toContain('deleted');
    expect(statusText({ status: 'stopped', delete_after: '2099-01-04T18:20:00+00:00' })).toContain('deleted, will be erased ');
    expect(statusText({ status: 'error', delete_after: '2000-01-01T00:00:00+00:00' })).toContain('being erased (error)');
  });

  it('restore posts to restore-deleted and prints the answer', async () => {
    mockGet.mockResolvedValue(page);
    mockPost.mockResolvedValue({ message: 'Restored. It is not started.', status: 'stopped' });
    await restore('one');
    expect(mockPost).toHaveBeenCalledWith('/api/v1/database/abc-123/restore-deleted');
    expect(succeed).toHaveBeenCalledWith('Restored. It is not started.');
  });

  it('restore of a resource that was not deleted does not say it restored anything', async () => {
    mockGet.mockResolvedValue(listed({ delete_after: null }));
    mockPost.mockResolvedValue({ message: 'Database instance restored.', status: 'running' });
    await restore('one');
    expect(succeed).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(expect.stringContaining('one was not deleted'));
    expect(info).toHaveBeenCalledWith(expect.stringContaining('danube database snapshots restore <snapshot-id>'));
  });

  it('restore believes the server over a listing that is behind', async () => {
    mockGet.mockResolvedValue(listed({ delete_after: null }));
    mockPost.mockResolvedValue({ message: 'Database instance restored.', status: 'stopped', restored: true });
    await restore('one');
    expect(succeed).toHaveBeenCalledWith('Database instance restored.');
    expect(info).not.toHaveBeenCalled();

    mockGet.mockResolvedValue(page);
    mockPost.mockResolvedValue({ message: 'It is not deleted.', status: 'running', restored: false });
    await restore('one');
    expect(info).toHaveBeenCalledWith(expect.stringContaining('one was not deleted'));
    expect(succeed).toHaveBeenCalledTimes(1);
  });

  it('restore --json puts that in meta.warnings', async () => {
    setJsonMode(true);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockGet.mockResolvedValue(listed());
    mockPost.mockResolvedValue({ message: 'Database instance restored.', status: 'running' });
    await restore('one');
    expect(JSON.parse(log.mock.calls[0]![0] as string).meta.warnings).toEqual([expect.stringContaining('was not deleted')]);
  });

  it('the restore hint keeps the --project of this run', () => {
    setProjectOverride(7);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    reportScheduled({ message: 'ok', delete_after: '2099-01-04T18:20:00+00:00' }, { command: 'vps', id: 'abc-123', name: 'one' }, () => {});
    expect(log).toHaveBeenCalledWith('Restore it until then with: danube --project 7 vps restore abc-123');
  });

  it('restore says so when the server does not have the endpoint', async () => {
    mockGet.mockResolvedValueOnce(page).mockResolvedValueOnce({});
    mockPost.mockRejectedValue(new ApiError(404, 'The route could not be found.'));
    await expect(restore('one')).rejects.toThrow('does not support restoring');
  });

  it('restore passes a refusal through', async () => {
    mockGet.mockResolvedValue(page);
    mockPost.mockRejectedValue(new ApiError(422, 'It is already being erased.'));
    await expect(restore('one')).rejects.toThrow('already being erased');
  });
});
