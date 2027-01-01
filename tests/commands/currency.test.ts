import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGet = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: { create: () => Promise.resolve({ get: mockGet }) },
}));
const mockSelect = vi.fn();
vi.mock('@inquirer/prompts', () => ({ select: (...args: unknown[]) => mockSelect(...args), input: vi.fn(), confirm: vi.fn() }));
vi.mock('../../src/lib/interactive.js', () => ({
  canPrompt: () => true,
  confirmDestruction: vi.fn(),
  // The flag's value, or the prompt: as the real one answers on a terminal.
  promptOr: (_flag: string, value: unknown, prompt: () => unknown) => value ?? prompt(),
}));

const { buildProgram } = await import('../../src/program.js');

const page = (data: unknown[]) => ({ data, pagination: { current_page: 1, last_page: 1, per_page: 100, total: data.length } });
const command = (path: string) => {
  let found = buildProgram();
  for (const part of path.split(' ')) found = found.commands.find(c => c.name() === part)!;
  return found;
};
const named = { id: 'id-1', name: 'one' };

describe('prices are printed in the currency of the answer', () => {
  let log: ReturnType<typeof vi.spyOn>;
  const output = () => log.mock.calls.map(c => c[0]).join('\n');

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockGet.mockReset();
    mockSelect.mockReset().mockRejectedValue(new Error('stop at the picker'));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    ['vps create', ['--name', 'one', '--image', 'ubuntu-24.04']],
    ['database create', ['--name', 'one', '--provider', 'postgresql']],
    ['cache create', ['--name', 'one', '--provider', 'redis']],
  ])('%s plan picker', async (path, args) => {
    for (const [currency, shown] of [['RON', 'RON 9.50/mo'], [undefined, '\u20AC9.50/mo']]) {
      mockGet.mockResolvedValueOnce({ plans: [{ slug: 'small', display_name: 'Small', provider: 'redis', memory_mb: 1024, monthly_cost: 9.5, currency }] });
      await expect(command(path).parseAsync(args, { from: 'user' })).rejects.toThrow('stop at the picker');
      const { choices } = mockSelect.mock.lastCall![0] as { choices: Array<{ name: string }> };
      expect(choices[0]!.name).toContain(shown);
    }
  });

  it('volumes ls', async () => {
    mockGet.mockResolvedValue(page([{ ...named, status: 'attached', size_gb: 10, monthly_cost_cents: 500, currency: 'RON' }]));
    await command('volumes ls').parseAsync([], { from: 'user' });
    expect(output()).toContain('RON 5.00/mo');
  });

  it('rapids get', async () => {
    const container = { ...named, status: 'running', deployment_type: 'docker_image', image: 'nginx', image_tag: 'latest', created_at: '2026-01-01T00:00:00Z' };
    mockGet.mockResolvedValueOnce(page([named])).mockResolvedValueOnce({ container, url: null, monthly_cost: 1.5, currency: 'RON' });
    await command('rapids get').parseAsync(['one'], { from: 'user' });
    expect(output()).toContain('RON 1.50');
  });

  it('rapids usage', async () => {
    const summary = { total_requests: 1, total_compute_seconds: 1, total_cost_cents: 150, total_cost_dollars: 1.5, currency: 'RON' };
    mockGet.mockResolvedValueOnce(page([named])).mockResolvedValueOnce({ period: '2026-12', usage: [], summary });
    await command('rapids usage').parseAsync(['one'], { from: 'user' });
    expect(output()).toContain('RON 1.50');
  });
});
