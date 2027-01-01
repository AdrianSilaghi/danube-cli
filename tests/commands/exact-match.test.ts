import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGet = vi.fn();
const mockWrite = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: {
    create: () => Promise.resolve({ get: mockGet, post: mockWrite, put: mockWrite, patch: mockWrite, delete: mockWrite, upload: mockWrite }),
  },
}));

const { buildProgram } = await import('../../src/program.js');

const resource = { id: 'abc-123', name: 'one', path: 'team/one', enabled: true };
const page = (data: unknown[]) => ({ data, pagination: { current_page: 1, last_page: 1, per_page: 100, total: data.length } });

const find = (path: string) => {
  let command = buildProgram();
  for (const part of path.split(' ')) command = command.commands.find(c => c.name() === part)!;
  // Commander keeps parsed options on the command between runs.
  for (const option of command.options) command.setOptionValue(option.attributeName(), option.defaultValue);
  return command;
};

/** Every command that changes or destroys a resource it finds by name, with arguments that get it that far. */
const CHANGING: Array<[string, string[]]> = [
  ['apps rm', ['abc', '--force']],
  ['apps restart', ['abc']],
  ['apps update', ['abc', '--profile', 'small']],
  ['cache rm', ['abc', '--force']],
  ['cache start', ['abc']],
  ['cache stop', ['abc']],
  ['cache update', ['abc', '--name', 'two']],
  ['cache dns enable', ['abc']],
  ['cache dns disable', ['abc']],
  ['cache snapshots create', ['abc', '--name', 's']],
  ['database rm', ['abc', '--force']],
  ['database start', ['abc']],
  ['database stop', ['abc']],
  ['database update', ['abc', '--name', 'two']],
  ['database delete-protection', ['abc', 'off']],
  ['database dns enable', ['abc']],
  ['database dns disable', ['abc']],
  ['database replicas add', ['abc']],
  ['database replicas rm', ['abc', '1', '--force']],
  ['database snapshots create', ['abc', '--name', 's']],
  ['database tls ca-cancel', ['abc', '--expected-revision', '1', '--stage-id', '11111111-1111-1111-1111-111111111111']],
  ['firewalls rm', ['abc', '--force']],
  ['firewalls update', ['abc', '--name', 'two']],
  ['firewalls deploy', ['abc']],
  ['firewalls attach', ['abc', '--vps', 'one']],
  ['firewalls detach', ['abc', '--vps', 'one', '--force']],
  ['kubernetes rm', ['abc', '--force']],
  ['kubernetes scale', ['abc', '--count', '2']],
  ['kubernetes pools add', ['abc', '--name', 'p', '--plan', 'x', '--count', '1']],
  ['kubernetes pools rm', ['abc', 'p', '--force']],
  ['metric-alerts rm', ['abc', '--force']],
  ['metric-alerts toggle', ['abc']],
  ['metric-alerts update', ['abc', '--threshold', '5']],
  ['networks rm', ['abc', '--force']],
  ['networks attach', ['abc', 'one']],
  ['networks detach', ['abc', 'one', '--force']],
  ['networks retry', ['abc', 'one']],
  ['queue rm', ['abc', '--force']],
  ['queue start', ['abc']],
  ['queue stop', ['abc']],
  ['queue update', ['abc', '--profile', 'small']],
  ['queue users create', ['abc', 'u', '--acl', 'cluster:describe']],
  ['queue users update', ['abc', 'u', '--acl', 'cluster:describe']],
  ['queue users rm', ['abc', 'u', '--force']],
  ['queue users rotate-password', ['abc', 'u', '--force']],
  ['queue schema-registry enable', ['abc', '--yes']],
  ['queue schema-registry disable', ['abc', '--yes']],
  ['queue schema-registry rotate-password', ['abc', '--yes']],
  ['rapids rm', ['abc', '--force']],
  ['rapids deploy', ['abc']],
  ['rapids redeploy', ['abc']],
  ['rapids update', ['abc', '--tag', 'v2']],
  ['rapids run', ['abc', 'true']],
  ['rapids runs cancel', ['abc', 'run-1']],
  ['rapids schedules create', ['abc', 'true', '--name', 'n', '--cron', '* * * * *']],
  ['rapids schedules rm', ['abc', 'nightly']],
  ['rapids schedules pause', ['abc', 'nightly']],
  ['rapids schedules resume', ['abc', 'nightly']],
  ['registry repos rm', ['abc', '--force']],
  ['registry repos rm-tag', ['abc', 'latest', '--force']],
  ['ssh-keys rm', ['abc', '--force']],
  ['storage buckets rm', ['abc', '--force']],
  ['storage buckets update', ['abc', '--public']],
  ['storage buckets delete-protection', ['abc', 'off']],
  ['storage policy set', ['abc', '--statements', '[{"Effect":"Deny"}]', '--force']],
  ['storage policy grant', ['abc', '--key', 'k', '--folder', 'p', '--level', 'read']],
  ['uptime rm', ['abc', '--force']],
  ['uptime update', ['abc', '--name', 'two']],
  ['uptime pause', ['abc']],
  ['uptime resume', ['abc']],
  ['volumes create', ['abc', '--name', 'v', '--size', '10']],
  ['volumes update', ['abc', '--size', '20']],
  ['volumes rm', ['abc', '--force']],
  ['vps rm', ['abc', '--force']],
  ['vps start', ['abc']],
  ['vps stop', ['abc']],
  ['vps reboot', ['abc']],
  ['vps reinstall', ['abc', '--image', 'ubuntu-24.04', '--force']],
  ['vps update', ['abc', '--plan', 'x']],
  ['vps delete-protection', ['abc', 'off']],
  ['vps snapshots create', ['abc', '--name', 's']],
];

describe('commands that change or destroy', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGet.mockReset().mockResolvedValue(page([resource]));
    mockWrite.mockReset();
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(CHANGING)('%s does not act on the beginning of an id', async (path, args) => {
    await expect(find(path).parseAsync(args, { from: 'user' })).rejects.toThrow('not found');
    expect(mockWrite).not.toHaveBeenCalled();
  });

  describe('a repository named by the end of its path', () => {
    const nested = { id: 'r-1', path: 'acme/staging/web', tag_count: 1 };
    beforeEach(() => { mockGet.mockResolvedValue(page([nested])); });

    it.each([['rm', ['web', '--force']], ['rm-tag', ['web', 'latest', '--force']]])('%s needs the whole name', async (name, args) => {
      await expect(find(`registry repos ${name}`).parseAsync(args, { from: 'user' })).rejects.toThrow('not found');
      expect(mockWrite).not.toHaveBeenCalled();
    });

    it.each(['staging/web', 'acme/staging/web'])('rm %s still deletes it', async (ref) => {
      await find('registry repos rm').parseAsync([ref, '--force'], { from: 'user' });
      expect(mockWrite).toHaveBeenCalledWith('/api/v1/registry/repositories/r-1');
    });
  });
});
