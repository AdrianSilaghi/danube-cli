import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';

const mockWriteConfig = vi.fn();
vi.mock('../../src/lib/config.js', () => ({
  writeConfig: (...args: unknown[]) => mockWriteConfig(...args),
  getApiBase: () => 'https://danubedata.ro',
}));

const mockInput = vi.fn();
vi.mock('@inquirer/prompts', () => ({
  input: (...args: unknown[]) => mockInput(...args),
}));

const mockCanPrompt = vi.fn();
vi.mock('../../src/lib/interactive.js', () => ({
  canPrompt: () => mockCanPrompt(),
}));

const mockSpawn = vi.fn(() => ({
  on: vi.fn(),
  unref: vi.fn(),
}));

vi.mock('node:child_process', () => ({
  spawn: mockSpawn,
}));

const { authCommand } = await import('../../src/commands/auth.js');

class ExitError extends Error {
  constructor(public code: number) {
    super(`process.exit(${code})`);
  }
}

const reply = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
});

const USER = { id: 1, name: 'Test User', email: 'test@example.com' };

describe('auth command', () => {
  const originalFetch = globalThis.fetch;
  const originalExit = process.exit;
  let consoleLogSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let fetchMock: ReturnType<typeof vi.fn>;

  /** The console's answer to the exchange, and the API's to the token check. */
  const serve = (exchange: ReturnType<typeof reply>, user = reply(200, USER)) => {
    fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(url.endsWith('/cli/token') ? exchange : user));
    globalThis.fetch = fetchMock as never;
  };

  const run = (...args: string[]) => {
    // commander keeps option values between parses of one command.
    authCommand.setOptionValue('expiresInDays', undefined);
    return authCommand.parseAsync(['node', 'test', ...args]);
  };

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    process.exit = vi.fn().mockImplementation((code: number) => {
      throw new ExitError(code);
    }) as never;
    mockWriteConfig.mockReset();
    mockSpawn.mockClear();
    mockInput.mockClear();
    mockCanPrompt.mockReturnValue(true);
    mockInput.mockResolvedValue('  the-code  ');
    serve(reply(200, { token: 'test-token' }));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.exit = originalExit;
    vi.restoreAllMocks();
  });

  it('sends the pasted code with the verifier and saves the token', async () => {
    await run();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { code: string; verifier: string };
    expect(url).toBe('https://console.danubedata.ro/cli/token');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'Accept': 'application/json',
      'User-Agent': expect.stringMatching(/^DanubeCLI\//),
    });
    expect(body.code).toBe('the-code');
    expect(body.verifier).toMatch(/^[0-9a-f]{64}$/);
    expect(mockWriteConfig).toHaveBeenCalledWith({ token: 'test-token', apiBase: 'https://danubedata.ro' });
    expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('Test User'));
  });

  it('puts the hash of the verifier in the link, and never the verifier', async () => {
    await run();

    const { verifier } = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string) as { verifier: string };
    const challenge = createHash('sha256').update(verifier).digest('hex');
    const link = `https://console.danubedata.ro/cli/authorize?challenge=${challenge}`;
    expect(mockSpawn).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining([link]),
      expect.objectContaining({ stdio: 'ignore', detached: true }),
    );
    expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining(link));
    expect(consoleLogSpy.mock.calls.flat().join('\n')).not.toContain(verifier);
  });

  it('prints the server message and saves nothing when the code is refused', async () => {
    serve(reply(422, { message: 'That code is wrong or has expired. Run `danube auth` again.' }));

    await expect(run()).rejects.toEqual(new ExitError(1));

    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('wrong or has expired'));
    expect(mockWriteConfig).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('names the status when the refusal is not JSON', async () => {
    serve({ ok: false, status: 502, json: () => Promise.reject(new SyntaxError('<html>')) });

    await expect(run()).rejects.toEqual(new ExitError(1));

    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('status 502'));
  });

  it('asks again for anything that is not a code', async () => {
    await run();

    const { validate } = mockInput.mock.calls[0]![0] as { validate: (value: string) => boolean | string };
    expect(validate('  Ab3dEf6hIj9kLm2nOp5q  ')).toBe(true);
    for (const pasted of ['', 'danube whoami', 'https://console.danubedata.ro/cli/authorize?challenge=abc', 'Ab3dEf6hIj9kLm2nOp5']) {
      expect(validate(pasted)).toContain('not the code');
    }
  });

  it.each([
    ['the exchange', '/cli/token'],
    ['the token check', '/api/user'],
  ])('says DanubeData cannot be reached when %s gets no answer', async (_name, path) => {
    fetchMock = vi.fn().mockImplementation((url: string) =>
      url.endsWith(path) ? Promise.reject(new TypeError('fetch failed')) : Promise.resolve(reply(200, { token: 'test-token' })));
    globalThis.fetch = fetchMock as never;

    await expect(run()).rejects.toEqual(new ExitError(1));

    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('Could not reach DanubeData'));
    expect(mockWriteConfig).not.toHaveBeenCalled();
  });

  it('asks for a token that expires, and says when', async () => {
    serve(reply(200, { token: 'test-token', expires_at: '2027-04-01T00:00:00+00:00' }));

    await run('--expires-in-days', '90');

    expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)).toMatchObject({ expires_in_days: 90 });
    expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('expires'));
  });

  it('warns when the server set no expiry although one was asked for', async () => {
    await run('--expires-in-days', '90');

    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('does not expire'));
    expect(mockWriteConfig).toHaveBeenCalled();
  });

  it.each(['0', '3651', '30d', '1.5'])('refuses %s days before the browser opens', async (days) => {
    await expect(run('--expires-in-days', days)).rejects.toThrow('--expires-in-days');

    expect(mockSpawn).not.toHaveBeenCalled();
  });

  it('opens no browser without a terminal to paste into', async () => {
    mockCanPrompt.mockReturnValue(false);

    await expect(run()).rejects.toThrow('needs a terminal to paste a code into');

    expect(mockSpawn).not.toHaveBeenCalled();
    expect(mockInput).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exits with error on invalid token from server', async () => {
    serve(reply(200, { token: 'bad-token' }), reply(401, { message: 'Unauthenticated' }));

    await expect(run()).rejects.toBeInstanceOf(ExitError);

    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('invalid token'));
    expect(mockWriteConfig).not.toHaveBeenCalled();
  });

  it('registers a no-op error handler on the spawned browser process', async () => {
    await run();

    const child = mockSpawn.mock.results[mockSpawn.mock.results.length - 1]!.value as {
      on: ReturnType<typeof vi.fn>;
      unref: ReturnType<typeof vi.fn>;
    };
    const errorCall = child.on.mock.calls.find((call: unknown[]) => call[0] === 'error');
    expect(errorCall).toBeDefined();
    expect(() => (errorCall![1] as (err: Error) => void)(new Error('ENOENT'))).not.toThrow();
    expect(child.unref).toHaveBeenCalled();
  });
});
