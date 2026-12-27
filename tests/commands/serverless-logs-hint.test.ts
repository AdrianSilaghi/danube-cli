import { describe, it, expect, vi, afterEach } from 'vitest';

const mockGet = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: { create: vi.fn(async () => ({ get: mockGet })) },
}));
vi.mock('../../src/commands/serverless/resolve.js', () => ({
  resolveContainer: vi.fn(async () => ({ id: 'c1' })),
}));

const { logsCommand } = await import('../../src/commands/serverless/diagnostics.js');

describe('rapids logs resume hint', () => {
  afterEach(() => vi.restoreAllMocks());

  it('repeats the window and the filters the cursor belongs to', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockGet.mockResolvedValueOnce({
      data: { available: true, entries: [{ timestamp: '2026-01-02T03:04:05Z', level: 'error', message: 'x' }] },
      meta: { next_cursor: '123' },
    });

    await logsCommand.parseAsync(['my-api', '--since', '2h', '--level', 'error', '--limit', '50'], { from: 'user' });

    expect(log.mock.calls.join('\n')).toContain(
      'resume with --since 2h --level error --limit 50 --container all --cursor 123',
    );
  });
});
