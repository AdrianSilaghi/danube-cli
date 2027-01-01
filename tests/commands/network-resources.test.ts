import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPut = vi.fn();
const mockDelete = vi.fn();
vi.mock('../../src/lib/api-client.js', () => ({
  ApiClient: {
    create: () => Promise.resolve({ get: mockGet, post: mockPost, put: mockPut, delete: mockDelete }),
  },
}));

vi.mock('ora', () => ({
  default: () => ({ start: vi.fn().mockReturnThis(), succeed: vi.fn().mockReturnThis(), fail: vi.fn().mockReturnThis() }),
}));

const mockConfirm = vi.fn();
vi.mock('@inquirer/prompts', () => ({ confirm: (...args: unknown[]) => mockConfirm(...args) }));

const { firewallsCommand } = await import('../../src/commands/firewalls.js');
const { sshKeysCommand } = await import('../../src/commands/ssh-keys.js');
const { kubernetesCommand } = await import('../../src/commands/kubernetes.js');
const { volumesCommand } = await import('../../src/commands/volumes.js');
const { networksCommand } = await import('../../src/commands/networks.js');
const { buildProgram } = await import('../../src/program.js');
const { findUnknownCommand } = await import('../../src/lib/command-resolution.js');
const { setJsonMode, isJsonMode } = await import('../../src/lib/json-mode.js');
const { ConfirmationRequiredError, MissingFlagsError, UsageError, ResourceNotFoundError } = await import('../../src/lib/errors.js');

const page = (data: unknown[]) => ({ data, pagination: { current_page: 1, last_page: 1, per_page: 100, total: data.length } });
const run = (command: typeof firewallsCommand, ...args: string[]) => command.parseAsync(['node', 'test', ...args]);

const firewall = {
  id: 'fw-uuid', name: 'web', description: null, status: 'active', is_system: false, default_action: 'drop',
  rules: [
    { id: 'r1', name: 'https', action: 'allow', direction: 'inbound', protocol: 'tcp', port: 443, port_range_start: null, port_range_end: null, source_ips: ['0.0.0.0/0'], source_instance_ids: null, is_locked: false },
    { id: 'r2', name: 'range', action: 'allow', direction: 'inbound', protocol: 'udp', port: null, port_range_start: 1000, port_range_end: 2000, source_ips: [], source_instance_ids: [{ id: 'vps-uuid', type: 'vps' }], is_locked: false },
  ],
  attached_instances: [{ id: 'vps-uuid', type: 'vps' }],
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};
const vps = { id: 'vps-uuid', name: 'web-1' };
const key = { id: 12, name: 'laptop', fingerprint: 'SHA256:abc', public_key: 'ssh-ed25519 AAAA', is_default: true, created_at: '2026-01-01T00:00:00Z' };
const cluster = {
  id: 'k8s-uuid', name: 'prod', status: 'running', k8s_version: '1.35', ip_family: 'ipv4', service_cidr: '10.96.0.0/16',
  endpoint: 'https://k8s.example:6443', node_count: 2, pools: [{ name: 'default', plan: 'small', count: 2, status: 'ready' }], created_at: '2026-01-01T00:00:00Z',
};
const volume = { id: 'vol-uuid', name: 'data', status: 'attached', size_gb: 50, monthly_cost_cents: 500, failure_reason: null, vps_instance_id: 'vps-uuid', vps_instance: vps, created_at: null };
const attachment = { id: 'att-1', vps_instance_id: 'vps-uuid', private_ip: '10.0.0.10', status: 'active', vps_instance: { ...vps, status: 'running', deleted: false } };
const network = { id: 'net-uuid', name: 'backend', description: null, ip_range: '10.0.0.0/24', status: 'active', error_message: null, attachments_count: 1, attachments: [attachment], created_at: null };

/** Answers each GET by path; an unexpected path fails the test. */
function api(routes: Record<string, unknown>): void {
  mockGet.mockImplementation(async (path: string) => {
    const route = path.split('?')[0]!;
    if (!(route in routes)) throw new Error(`unexpected GET ${path}`);

    return routes[route];
  });
}

describe('network resource commands', () => {
  const originalIsTTY = process.stdin.isTTY;
  let log: ReturnType<typeof vi.spyOn>;

  const output = () => log.mock.calls.map(c => c[0]).join('\n');
  const interactive = (on: boolean) => Object.defineProperty(process.stdin, 'isTTY', { value: on, configurable: true });

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockGet.mockReset(); mockPost.mockReset(); mockPut.mockReset(); mockDelete.mockReset(); mockConfirm.mockReset();
    interactive(false);
  });

  afterEach(() => { setJsonMode(false); interactive(originalIsTTY as boolean); vi.restoreAllMocks(); });

  it('registers every group and alias on the program', () => {
    const program = buildProgram();
    for (const argv of [
      ['firewalls', 'ls'], ['firewall', 'show'], ['ssh-keys', 'ls'], ['ssh-key', 'delete'], ['kubernetes', 'ls'], ['k8s', 'pools', 'rm'],
      ['volumes', 'resize'], ['volume', 'ls'], ['networks', 'retry'], ['private-networks', 'ls'],
    ]) {
      expect(findUnknownCommand(program, argv), argv.join(' ')).toBeNull();
    }
  });

  it.each([
    ['firewalls', firewallsCommand, '/api/v1/firewalls', firewall, 'web'],
    ['ssh-keys', sshKeysCommand, '/api/v1/ssh-keys', key, 'SHA256:abc'],
    ['kubernetes', kubernetesCommand, '/api/v1/kubernetes', cluster, 'k8s.example'],
    ['volumes', volumesCommand, '/api/v1/volumes', volume, '50GB'],
    ['networks', networksCommand, '/api/v1/private-networks', network, '10.0.0.0/24'],
  ])('%s ls prints a table, and JSON under --json', async (_name, command, path, item, shown) => {
    api({ [path]: page([item]) });
    await run(command, 'ls');
    expect(output()).toContain(shown);

    log.mockClear();
    setJsonMode(true);
    await run(command, 'ls');
    expect(JSON.parse(output())).toMatchObject({ success: true, data: [{ id: item.id }], meta: { count: 1 } });
  });

  it.each([
    ['firewalls', firewallsCommand, { '/api/v1/firewalls': page([firewall]) }, ['rm', 'web'], '/api/v1/firewalls/fw-uuid'],
    ['ssh-keys', sshKeysCommand, { '/api/v1/ssh-keys': page([key]) }, ['rm', 'laptop'], '/api/v1/ssh-keys/12'],
    ['kubernetes', kubernetesCommand, { '/api/v1/kubernetes': page([cluster]) }, ['rm', 'prod'], '/api/v1/kubernetes/k8s-uuid'],
    ['node pools', kubernetesCommand, { '/api/v1/kubernetes': page([cluster]) }, ['pools', 'rm', 'prod', 'default'], '/api/v1/kubernetes/k8s-uuid/pools/default'],
    ['volumes', volumesCommand, { '/api/v1/volumes': page([volume]) }, ['rm', 'data'], '/api/v1/vps/vps-uuid/volumes/vol-uuid'],
    ['networks', networksCommand, { '/api/v1/private-networks': page([network]) }, ['rm', 'backend'], '/api/v1/private-networks/net-uuid'],
    ['network attachments', networksCommand, { '/api/v1/private-networks': page([network]), '/api/v1/private-networks/net-uuid': { data: network } }, ['detach', 'backend', 'web-1'], '/api/v1/private-networks/net-uuid/attachments/att-1'],
  ])('%s: a delete asks first, and needs --force without a terminal', async (_name, command, routes, args, deleted) => {
    api(routes);
    await expect(run(command, ...args)).rejects.toThrow(ConfirmationRequiredError);

    interactive(true);
    mockConfirm.mockResolvedValue(false);
    await run(command, ...args);
    expect(mockDelete).not.toHaveBeenCalled();

    interactive(false);
    await run(command, ...args, '--force');
    expect(mockDelete).toHaveBeenCalledWith(deleted);
  });

  describe('firewalls', () => {
    beforeEach(() => { api({
      '/api/v1/firewalls': page([firewall]),
      '/api/v1/firewalls/fw-uuid': { firewall },
      '/api/v1/vps': page([vps]),
      '/api/v1/serverless': page([{ id: 'app-uuid', name: 'api' }]),
    }); });

    it('shows ports, sources and attachments', async () => {
      await run(firewallsCommand, 'get', 'web');
      for (const text of ['443', '1000-2000', '0.0.0.0/0', 'vps:vps-uuid']) expect(output()).toContain(text);
    });

    it('creates with inline rules', async () => {
      mockPost.mockResolvedValue({ firewall });
      await run(firewallsCommand, 'create', '--name', 'web', '--rules', '[{"direction":"inbound","protocol":"tcp","port":22}]');
      expect(mockPost).toHaveBeenCalledWith('/api/v1/firewalls', { name: 'web', rules: [{ direction: 'inbound', protocol: 'tcp', port: 22 }] });
    });

    it('updates from a rules file and says to deploy', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'fw-'));
      await writeFile(join(dir, 'rules.json'), JSON.stringify(firewall.rules));
      mockPut.mockResolvedValue({ firewall });
      await run(firewallsCommand, 'update', 'web', '--rules', `@${join(dir, 'rules.json')}`);
      await rm(dir, { recursive: true });

      expect(mockPut).toHaveBeenCalledWith('/api/v1/firewalls/fw-uuid', { rules: firewall.rules });
      expect(output()).toContain('danube firewalls deploy fw-uuid');
    });

    it('asks before a new set drops a rule, naming it', async () => {
      const kept = JSON.stringify([firewall.rules[0]]);
      mockPut.mockResolvedValue({ firewall });

      await expect(run(firewallsCommand, 'update', 'web', '--rules', kept)).rejects.toThrow(ConfirmationRequiredError);
      await expect(run(firewallsCommand, 'update', 'web', '--rules', '[]')).rejects.toThrow('removing 2 rule(s)');

      interactive(true);
      mockConfirm.mockResolvedValue(false);
      await run(firewallsCommand, 'update', 'web', '--rules', kept);
      expect(mockConfirm.mock.calls[0]![0].message).toContain('range (inbound allow udp 1000-2000)');
      expect(mockConfirm.mock.calls[0]![0].message).not.toContain('https');
      expect(mockPut).not.toHaveBeenCalled();

      interactive(false);
      await run(firewallsCommand, 'update', 'web', '--rules', kept, '--force');
      expect(mockPut).toHaveBeenCalledWith('/api/v1/firewalls/fw-uuid', { rules: [firewall.rules[0]] });
    });

    it('does not ask for a locked rule, which the API keeps', async () => {
      api({ '/api/v1/firewalls': page([{ ...firewall, rules: [{ ...firewall.rules[0], is_locked: true }] }]) });
      mockPut.mockResolvedValue({ firewall });
      await run(firewallsCommand, 'update', 'web', '--rules', '[]');
      expect(mockPut).toHaveBeenCalled();
    });

    it('does not claim to detach what was never attached', async () => {
      api({
        '/api/v1/firewalls': page([firewall]),
        '/api/v1/firewalls/fw-uuid': { firewall: { ...firewall, attached_instances: [] } },
        '/api/v1/vps': page([vps]),
      });
      await expect(run(firewallsCommand, 'detach', 'web', '--vps', 'web-1', '--force')).rejects.toThrow(ResourceNotFoundError);
      expect(mockPost).not.toHaveBeenCalled();
    });

    it.each(['null', '{"rules":[]}', 'not json'])('refuses rules that are %s before any request', async (rules) => {
      await expect(run(firewallsCommand, 'update', 'web', '--rules', rules)).rejects.toThrow(UsageError);
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('needs something to update', async () => {
      await expect(run(firewallsCommand, 'update', 'web')).rejects.toThrow(MissingFlagsError);
    });

    it('does not change a firewall named by the start of its ID', async () => {
      await expect(run(firewallsCommand, 'rm', 'fw-', '--force')).rejects.toThrow(ResourceNotFoundError);
    });

    it('attaches, detaches and deploys', async () => {
      await run(firewallsCommand, 'attach', 'web', '--vps', 'web-1');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/firewalls/fw-uuid/attach', { instance_type: 'vps', instance_id: 'vps-uuid' });

      api({
        '/api/v1/firewalls': page([firewall]),
        '/api/v1/firewalls/fw-uuid': { firewall: { ...firewall, attached_instances: [{ id: 'app-uuid', type: 'serverless' }] } },
        '/api/v1/serverless': page([{ id: 'app-uuid', name: 'api' }]),
      });
      await run(firewallsCommand, 'detach', 'web', '--rapids', 'api', '--force');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/firewalls/fw-uuid/detach', { instance_type: 'serverless', instance_id: 'app-uuid' });

      await run(firewallsCommand, 'deploy', 'web');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/firewalls/fw-uuid/deploy');
    });

    it('takes exactly one instance', async () => {
      await expect(run(firewallsCommand, 'attach', 'web')).rejects.toThrow(MissingFlagsError);
      await expect(run(firewallsCommand, 'attach', 'web', '--vps', 'a', '--cache', 'b')).rejects.toThrow(UsageError);
      expect(mockPost).not.toHaveBeenCalled();
    });
  });

  describe('ssh keys', () => {
    it('adds a key from a file', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'key-'));
      await writeFile(join(dir, 'id.pub'), 'ssh-ed25519 AAAA me@host\n');
      mockPost.mockResolvedValue({ key });
      await run(sshKeysCommand, 'create', '--name', 'laptop', '--file', join(dir, 'id.pub'), '--default');
      await rm(dir, { recursive: true });

      expect(mockPost).toHaveBeenCalledWith('/api/v1/ssh-keys', { name: 'laptop', public_key: 'ssh-ed25519 AAAA me@host', is_default: true });
    });

    it.each([
      ['an OpenSSH private key', '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----'],
      ['a PuTTY private key', 'PuTTY-User-Key-File-3: ssh-ed25519\nPrivate-Lines: 1\nsecret'],
      ['a private key after a public one', 'ssh-ed25519 AAAA me\n-----BEGIN PRIVATE KEY-----'],
      ['nothing', '   '],
    ])('sends only a public key, not %s', async (_what, content) => {
      await expect(run(sshKeysCommand, 'create', '--name', 'k', '--public-key', content)).rejects.toThrow(UsageError);
      expect(mockPost).not.toHaveBeenCalled();
    });

    it.each(['ssh-rsa AAAA', 'ecdsa-sha2-nistp256 AAAA me@host', 'sk-ssh-ed25519@openssh.com AAAA a b'])('takes %s', async (line) => {
      mockPost.mockResolvedValue({ key });
      await run(sshKeysCommand, 'create', '--name', 'k', '--public-key', line);
      expect(mockPost).toHaveBeenCalledWith('/api/v1/ssh-keys', { name: 'k', public_key: line });
    });

    it('matches a numeric ID whole', async () => {
      api({ '/api/v1/ssh-keys': page([key]) });
      await expect(run(sshKeysCommand, 'rm', '1', '--force')).rejects.toThrow(ResourceNotFoundError);
      await run(sshKeysCommand, 'get', '12');
      expect(output()).toContain('ssh-ed25519 AAAA');
    });
  });

  describe('kubernetes', () => {
    beforeEach(() => { api({ '/api/v1/kubernetes': page([cluster]) }); });

    it('creates with one pool or several', async () => {
      mockPost.mockResolvedValue({ data: cluster });
      await run(kubernetesCommand, 'create', '--name', 'prod', '--k8s-version', '1.35', '--plan', 'small', '--nodes', '2');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/kubernetes', { name: 'prod', k8s_version: '1.35', plan: 'small', nodes: 2 });

      await run(kubernetesCommand, 'create', '--name', 'prod', '--k8s-version', '1.35', '--pool', 'web:small:2', '--pool', 'jobs:large:1');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/kubernetes', {
        name: 'prod', k8s_version: '1.35',
        pools: [{ name: 'web', plan: 'small', count: 2 }, { name: 'jobs', plan: 'large', count: 1 }],
      });
    });

    it('refuses an unclear create', async () => {
      await expect(run(kubernetesCommand, 'create', '--name', 'prod', '--k8s-version', '1.35', '--plan', 'small')).rejects.toThrow(MissingFlagsError);
      await expect(run(kubernetesCommand, 'create', '--name', 'p', '--k8s-version', '1.35', '--pool', 'web:small')).rejects.toThrow(UsageError);
      await expect(run(kubernetesCommand, 'create', '--name', 'p', '--k8s-version', '1.35', '--pool', 'a:b:1', '--nodes', '1')).rejects.toThrow(UsageError);
      expect(mockPost).not.toHaveBeenCalled();
    });

    it('asks before scaling a pool down', async () => {
      mockPost.mockResolvedValue({ pool: 'default', target_count: 1 });

      // No --pool: the first pool, which has 2 nodes.
      await expect(run(kubernetesCommand, 'scale', 'prod', '--count', '1')).rejects.toThrow(ConfirmationRequiredError);
      // The API trims the name, so a stray space must not skip the question.
      await expect(run(kubernetesCommand, 'scale', 'prod', '--count', '1', '--pool', 'default \r')).rejects.toThrow(ConfirmationRequiredError);
      expect(mockPost).not.toHaveBeenCalled();

      interactive(true);
      mockConfirm.mockResolvedValue(false);
      await run(kubernetesCommand, 'scale', 'prod', '--count', '1', '--pool', 'default');
      expect(mockConfirm.mock.calls[0]![0].message).toContain('from 2 to 1');
      expect(mockPost).not.toHaveBeenCalled();

      interactive(false);
      await run(kubernetesCommand, 'scale', 'prod', '--count', '1', '-y');
      expect(mockPost).toHaveBeenCalledWith('/api/v1/kubernetes/k8s-uuid/scale', { count: 1 });
    });

    it('shows pools, scales and adds a pool', async () => {
      await run(kubernetesCommand, 'get', 'prod');
      expect(output()).toContain('default');

      mockPost.mockResolvedValue({ pool: 'default', target_count: 3, data: cluster });
      await run(kubernetesCommand, 'scale', 'prod', '--count', '3', '--pool', 'default');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/kubernetes/k8s-uuid/scale', { count: 3, pool: 'default' });

      await run(kubernetesCommand, 'pools', 'add', 'prod', '--name', 'jobs', '--plan', 'large', '--count', '1');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/kubernetes/k8s-uuid/pools', { name: 'jobs', plan: 'large', count: 1 });
    });
  });

  it('reports a bad --pool in the JSON envelope', async () => {
    const program = buildProgram().exitOverride();
    const parsed = program.parseAsync(['node', 'test', '--json', 'kubernetes', 'create', '--name', 'p', '--k8s-version', '1.35', '--pool', 'bad']);

    await expect(parsed).rejects.toThrow(UsageError);
    // handleError prints the envelope only if --json took effect before the refusal.
    expect(isJsonMode()).toBe(true);
    // The command objects are shared: their parent must not keep --json for later tests.
    program.setOptionValue('json', false);
  });

  describe('volumes', () => {
    beforeEach(() => { api({
      '/api/v1/volumes': page([volume]),
      '/api/v1/vps': page([vps]),
      '/api/v1/vps/vps-uuid/volumes': page([{ ...volume, vps_instance: undefined }]),
    }); });

    it('creates and resizes', async () => {
      mockPost.mockResolvedValue({ volume });
      await run(volumesCommand, 'create', 'web-1', '--name', 'data', '--size', '50');
      expect(mockPost).toHaveBeenCalledWith('/api/v1/vps/vps-uuid/volumes', { name: 'data', size_gb: 50 });

      mockPut.mockResolvedValue({ volume });
      await run(volumesCommand, 'update', 'data', '--size', '80', '--vps', 'web-1');
      expect(mockPut).toHaveBeenCalledWith('/api/v1/vps/vps-uuid/volumes/vol-uuid', { size_gb: 80 });
    });

    it('does not read "10GB" as 10', async () => {
      await expect(run(volumesCommand, 'update', 'data', '--size', '10GB')).rejects.toThrow(UsageError);
      expect(mockPut).not.toHaveBeenCalled();
    });

    it('shows one volume', async () => {
      await run(volumesCommand, 'get', 'data');
      expect(output()).toContain('5.00');
    });
  });

  describe('networks', () => {
    const deletedTwin = { ...attachment, id: 'att-2', vps_instance_id: 'old-uuid', private_ip: '10.0.0.11', vps_instance: { ...attachment.vps_instance, id: 'old-uuid', deleted: true } };
    const routes = (attachments: unknown[]) => api({
      '/api/v1/private-networks': page([network]),
      '/api/v1/private-networks/net-uuid': { data: { ...network, attachments } },
      '/api/v1/vps': page([vps]),
    });

    it('creates and attaches', async () => {
      routes([]);
      mockPost.mockResolvedValue({ data: network });
      await run(networksCommand, 'create', '--name', 'backend', '--ip-range', '10.0.0.0/24');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/private-networks', { name: 'backend', ip_range: '10.0.0.0/24' });

      mockPost.mockResolvedValue({ data: attachment });
      await run(networksCommand, 'attach', 'backend', 'web-1', '--ip', '10.0.0.10');
      expect(mockPost).toHaveBeenLastCalledWith('/api/v1/private-networks/net-uuid/attachments', { vps_instance_id: 'vps-uuid', requested_ip: '10.0.0.10' });
    });

    it('shows the attachments', async () => {
      routes([deletedTwin]);
      await run(networksCommand, 'get', 'backend');
      expect(output()).toContain('web-1 (deleted)');
    });

    it('retries by attachment ID, and asks for one when the name is on two', async () => {
      routes([attachment, deletedTwin]);
      await expect(run(networksCommand, 'retry', 'backend', 'web-1')).rejects.toThrow(UsageError);
      await expect(run(networksCommand, 'retry', 'backend', 'nope')).rejects.toThrow(ResourceNotFoundError);

      mockPost.mockResolvedValue({ data: attachment });
      await run(networksCommand, 'retry', 'backend', 'att-2');
      expect(mockPost).toHaveBeenCalledWith('/api/v1/private-networks/net-uuid/attachments/att-2/retry');
    });
  });
});
