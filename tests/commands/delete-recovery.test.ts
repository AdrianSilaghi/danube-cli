import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '../../src/lib/errors.js';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: { create: () => Promise.resolve({ get: mockGet, post: mockPost }) },
}));
const succeed = vi.fn();
vi.mock('ora', () => ({
  default: () => ({ start: vi.fn().mockReturnThis(), succeed, fail: vi.fn() }),
}));

const { createRestoreCommand, statusText } = await import('../../src/lib/delete-recovery.js');

const page = { data: [{ id: 'abc-123', name: 'one' }], pagination: { current_page: 1, last_page: 1, per_page: 100, total: 1 } };
const restore = (ref: string) => createRestoreCommand({ noun: 'database', kind: 'database', listPath: '/api/v1/database' })
  .parseAsync([ref], { from: 'user' });

describe('delete recovery', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    succeed.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the status as it is unless a delete is waiting', () => {
    expect(statusText({ status: 'stopped' })).toContain('stopped');
    expect(statusText({ status: 'stopped', delete_after: null })).not.toContain('deleted');
    expect(statusText({ status: 'stopped', delete_after: '2099-01-04T18:20:00+00:00' })).toContain('deleted, erased ');
    expect(statusText({ status: 'error', delete_after: '2000-01-01T00:00:00+00:00' })).toContain('being erased (error)');
  });

  it('restore posts to restore-deleted and prints the answer', async () => {
    mockGet.mockResolvedValue(page);
    mockPost.mockResolvedValue({ message: 'Restored. It is not started.', status: 'stopped' });
    await restore('one');
    expect(mockPost).toHaveBeenCalledWith('/api/v1/database/abc-123/restore-deleted');
    expect(succeed).toHaveBeenCalledWith('Restored. It is not started.');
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
