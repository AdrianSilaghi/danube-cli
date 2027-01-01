import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGet = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: { create: () => Promise.resolve({ get: mockGet }) },
}));

const { lsCommand: vpsLs } = await import('../../src/commands/vps/instances.js');
const { buildProgram } = await import('../../src/program.js');

const page = (data: unknown[]) => ({ data, pagination: { current_page: 1, last_page: 1, per_page: 100, total: data.length } });
const item = (cost: Record<string, unknown>) => ({
  id: 'id-1', name: 'one', status: 'running', cpu_cores: 1, memory_size_gb: 1, storage_size_gb: 1,
  created_at: '2026-01-01T00:00:00Z', ...cost,
});

describe('monthly cost', () => {
  let log: ReturnType<typeof vi.spyOn>;
  const output = () => log.mock.calls.map(c => c[0]).join('\n');

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockGet.mockReset();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(['vps', 'cache', 'database', 'apps', 'queue'])('%s ls reads monthly_cost first, then monthly_cost_dollars', async (group) => {
    const ls = buildProgram().commands.find(c => c.name() === group)!.commands.find(c => c.name() === 'ls')!;

    mockGet.mockResolvedValue(page([item({ monthly_cost: 7.77, monthly_cost_dollars: 1.11 })]));
    await ls.parseAsync(['node', 'test']);
    expect(output()).toContain('\u20AC7.77/mo');

    log.mockClear();
    mockGet.mockResolvedValue(page([item({ monthly_cost_dollars: 1.11 })]));
    await ls.parseAsync(['node', 'test']);
    expect(output()).toContain('\u20AC1.11/mo');
  });

  it('keeps a free resource at 0', async () => {
    mockGet.mockResolvedValue(page([item({ monthly_cost: 0, monthly_cost_dollars: 1.11 })]));
    await vpsLs.parseAsync(['node', 'test']);
    expect(output()).toContain('\u20AC0/mo');
  });

  it('names the currency the server sends', async () => {
    mockGet.mockResolvedValue(page([item({ monthly_cost: 7.77, currency: 'EUR' })]));
    await vpsLs.parseAsync(['node', 'test']);
    expect(output()).toContain('\u20AC7.77/mo');

    log.mockClear();
    mockGet.mockResolvedValue(page([item({ monthly_cost: 38.5, currency: 'RON' })]));
    await vpsLs.parseAsync(['node', 'test']);
    expect(output()).toContain('RON 38.5/mo');
  });
});
