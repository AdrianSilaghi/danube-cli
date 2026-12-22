import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockWriteConfig = vi.fn();
vi.mock('../../src/lib/config.js', () => ({
  writeConfig: (...args: unknown[]) => mockWriteConfig(...args),
  getApiBase: () => 'https://test.danubedata.ro',
}));

const mockPassword = vi.fn();
vi.mock('@inquirer/prompts', () => ({
  password: (...args: unknown[]) => mockPassword(...args),
}));

const { loginCommand } = await import('../../src/commands/login.js');

class ExitError extends Error {
  constructor(public code: number) {
    super(`process.exit(${code})`);
  }
}

describe('login command', () => {
  const originalFetch = globalThis.fetch;
  const originalExit = process.exit;
  const originalIsTTY = process.stdin.isTTY;
  let consoleLogSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    process.exit = vi.fn().mockImplementation((code: number) => {
      throw new ExitError(code);
    }) as never;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    mockWriteConfig.mockReset();
    mockPassword.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.exit = originalExit;
    Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
    vi.restoreAllMocks();
  });

  it('logs in with --token flag', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 1, name: 'Test User', email: 'test@example.com' }),
    });

    await loginCommand.parseAsync(['node', 'test', '--token', 'my-token']);

    expect(fetch).toHaveBeenCalledWith('https://test.danubedata.ro/api/user', {
      headers: {
        'Accept': 'application/json',
        'Authorization': 'Bearer my-token',
      },
    });
    expect(mockWriteConfig).toHaveBeenCalledWith({
      token: 'my-token',
      apiBase: 'https://test.danubedata.ro',  // Non-default, so persisted
    });
    expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('Test User'));
  });

  it('reports a failed save as that, not as a failed connection', async () => {
    mockWriteConfig.mockRejectedValue(new Error('EACCES: permission denied'));
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 1, name: 'Test', email: 'test@test.com' }),
    });

    await expect(loginCommand.parseAsync(['node', 'test', '--token', 'my-token']))
      .rejects.toThrow('could not be saved: EACCES: permission denied');

    expect(consoleErrorSpy).not.toHaveBeenCalledWith(expect.stringContaining('Failed to connect'));
  });

  it('prompts for token when not provided', async () => {
    mockPassword.mockResolvedValue('prompted-token');
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 1, name: 'Test', email: 'test@test.com' }),
    });

    await loginCommand.parseAsync(['node', 'test']);

    expect(mockPassword).toHaveBeenCalled();
    expect(mockWriteConfig).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'prompted-token' }),
    );
  });

  it('fails fast without a TTY instead of hanging on a password prompt', async () => {
    Object.defineProperty(process.stdin, 'isTTY', { value: undefined, configurable: true });

    await expect(
      loginCommand.parseAsync(['node', 'test']),
    ).rejects.toThrow(/Missing required flag/);

    expect(mockPassword).not.toHaveBeenCalled();
  });

  it('exits when token is empty', async () => {
    mockPassword.mockResolvedValue('');

    await expect(
      loginCommand.parseAsync(['node', 'test']),
    ).rejects.toThrow(ExitError);

    expect(process.exit).toHaveBeenCalledWith(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('No token'));
  });

  it('exits on 401 invalid token', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: () => Promise.resolve({ message: 'Unauthenticated' }),
    });

    await expect(
      loginCommand.parseAsync(['node', 'test', '--token', 'bad-token']),
    ).rejects.toThrow(ExitError);

    expect(process.exit).toHaveBeenCalledWith(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid token'));
  });

  it('throws ApiError on non-401 error', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ message: 'Server error' }),
    });

    await expect(
      loginCommand.parseAsync(['node', 'test', '--token', 'my-token']),
    ).rejects.toThrow('Validation failed with status 500');
  });

  it('exits when fetch fails with network error', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'));

    await expect(
      loginCommand.parseAsync(['node', 'test', '--token', 'my-token']),
    ).rejects.toThrow(ExitError);

    expect(process.exit).toHaveBeenCalledWith(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('Failed to connect'));
  });

  it('trims whitespace from token', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 1, name: 'Test', email: 'test@test.com' }),
    });

    await loginCommand.parseAsync(['node', 'test', '--token', '  my-token  ']);

    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({ 'Authorization': 'Bearer my-token' }),
      }),
    );
  });

  it('selects the project a locked token works in, since it works nowhere else', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve({
      ok: true,
      json: () => Promise.resolve(url.endsWith('/api/v1/user/teams')
        ? { data: [{ id: 4, name: 'Personal' }, { id: 5, name: 'Prod' }], current_team_id: 5, token_team_id: 5 }
        : { id: 1, name: 'Test User', email: 'test@example.com' }),
    }));

    await loginCommand.parseAsync(['node', 'test', '--token', 'locked-token']);

    expect(fetch).toHaveBeenCalledWith('https://test.danubedata.ro/api/v1/user/teams', {
      headers: { 'Accept': 'application/json', 'Authorization': 'Bearer locked-token' },
      signal: expect.any(AbortSignal),
    });
    expect(mockWriteConfig).toHaveBeenCalledWith({
      token: 'locked-token',
      apiBase: 'https://test.danubedata.ro',
      teamId: 5,
      teamName: 'Prod',
    });
    expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('the only project this token works in'));
  });

  it('logs in without selecting a project when the teams cannot be read', async () => {
    // The refused answer carries a lock that would be selected if it were read.
    const lockedBody = { data: [{ id: 5, name: 'Prod' }], current_team_id: 5, token_team_id: 5 };
    globalThis.fetch = vi.fn().mockImplementation((url: string) => Promise.resolve(url.endsWith('/api/v1/user/teams')
      ? { ok: false, status: 500, json: () => Promise.resolve(lockedBody) }
      : { ok: true, json: () => Promise.resolve({ id: 1, name: 'Test User', email: 'test@example.com' }) }));

    await loginCommand.parseAsync(['node', 'test', '--token', 'my-token']);

    expect(mockWriteConfig).toHaveBeenCalledWith({ token: 'my-token', apiBase: 'https://test.danubedata.ro' });
  });

  it('logs in without selecting a project when the teams request fails or times out', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => (url.endsWith('/api/v1/user/teams')
      ? Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
      : Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 1, name: 'Test User', email: 'test@example.com' }) })));

    await loginCommand.parseAsync(['node', 'test', '--token', 'my-token']);

    expect(mockWriteConfig).toHaveBeenCalledWith({ token: 'my-token', apiBase: 'https://test.danubedata.ro' });
    expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('Test User'));
  });
});

