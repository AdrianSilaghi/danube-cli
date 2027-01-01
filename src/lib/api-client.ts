import { getApiBase, readConfig, getToken, getTeamId } from './config.js';
import { ApiError, NotAuthenticatedError, UsageError } from './errors.js';
import { getProjectOverride } from './project-context.js';
import { getCurrentVersion } from './version.js';

/**
 * The `Retry-After` of a failed response, in whole seconds. The platform sends
 * delta-seconds (`Retry-After: 5`); the HTTP-date form is not read, so anything
 * else is "no hint" rather than a guess.
 */
function parseRetryAfter(headers: Headers | undefined): number | undefined {
  const raw = headers?.get('retry-after');
  return raw !== null && raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : undefined;
}

export class ApiClient {
  private token: string;
  private baseUrl: string;
  private teamId: number | null;

  constructor(token: string, baseUrl?: string, teamId?: number | null) {
    this.token = token;
    this.baseUrl = baseUrl || getApiBase();
    this.teamId = teamId ?? null;
  }

  /**
   * `teamId` pins the client to one project, for requests about a resource
   * whose project is already known — a linked static site belongs to exactly
   * one project, so scoping its requests to any other can only 404.
   *
   * `unscoped` sends no project at all, for requests about the account rather
   * than one project: listing and selecting projects. A token locked to one
   * project is refused with any other in X-Team-Id, so a stale selection would
   * otherwise block the very command that replaces it.
   */
  static async create(options: { teamId?: number | null; unscoped?: boolean } = {}): Promise<ApiClient> {
    const config = await readConfig();
    const token = getToken(config);
    if (!token) {
      throw new NotAuthenticatedError();
    }
    // An explicit --project on this invocation outranks DANUBE_TEAM_ID and the
    // saved selection. It scopes the actual request via X-Team-Id rather than
    // being passed as a body field the server is free to ignore.
    //
    // Project-locked tokens stay server-enforced: a header the token is not
    // permitted to use is rejected upstream, never silently honoured here.
    const teamId = options.unscoped ? null : (options.teamId ?? getProjectOverride() ?? getTeamId(config));

    return new ApiClient(token, config?.apiBase, teamId);
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs: number = 30_000,
    extraHeaders?: Record<string, string>,
    asText = false,
  ): Promise<T> {
    // fetch resolves "." and ".." segments (as %2e and behind a backslash too), so such a name would reach another route.
    const route = path.replace(/[\t\n\r]|[\x00-\x20]+$/g, '').split(/[?#]/)[0]!;
    if (route.split(/[/\\]/).some((segment) => /^(\.|%2e){1,2}$/i.test(segment))) {
      throw new UsageError('"." and ".." cannot be used as a name or ID.');
    }

    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      'Accept': asText ? 'text/plain, application/json' : 'application/json',
      'Authorization': `Bearer ${this.token}`,
      'User-Agent': `DanubeCLI/${getCurrentVersion()}`,
      ...extraHeaders,
    };

    if (this.teamId) {
      headers['X-Team-Id'] = String(this.teamId);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const init: RequestInit = { method, headers, signal: controller.signal };

    if (body !== undefined) {
      if (body instanceof FormData) {
        init.body = body;
      } else {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
    }

    try {
      const res = await fetch(url, init);

      if (res.status === 204) {
        return undefined as T;
      }

      if (asText && res.ok) {
        return (await res.text()) as T;
      }

      const json = await res.json().catch(() => null);

      if (!res.ok) {
        if (res.status === 401) {
          throw new NotAuthenticatedError();
        }
        // Newer endpoints answer with a {success,data,error,meta} envelope, in
        // which `error` is an OBJECT carrying the failure code and whether a
        // retry can help. Stringifying it would throw that away and print
        // "[object Object]" as the message; older endpoints still send a plain
        // string, so both shapes are handled.
        const envelopeError = json?.error;
        const structured = envelopeError && typeof envelopeError === 'object' ? envelopeError : undefined;

        const message =
          json?.message ||
          structured?.message ||
          (typeof envelopeError === 'string' ? envelopeError : undefined) ||
          `Request failed with status ${res.status}`;

        throw new ApiError(res.status, message, json?.errors, structured, json?.meta, parseRetryAfter(res.headers));
      }

      return json as T;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error(`Request timed out after ${timeoutMs}ms: ${method} ${path}`);
      }
      if (err instanceof TypeError && err.message === 'fetch failed') {
        const cause = (err as { cause?: { code?: string; message?: string } }).cause;
        const detail = cause?.code ?? cause?.message ?? 'network error';
        throw new Error(`Could not reach ${method} ${url} (${detail}). Check your connection and DANUBE_API_BASE.`);
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * `timeoutMs` is for a caller that has a deadline of its own — a `--wait` must
   * not be kept past its ceiling by a poll that is still in flight. Without it a
   * request has the usual 30 seconds.
   */
  get<T>(path: string, timeoutMs?: number): Promise<T> {
    return this.request<T>('GET', path, undefined, timeoutMs);
  }

  /** A plain-text body, for endpoints that answer `text/plain` (errors still arrive as JSON). */
  getText(path: string): Promise<string> {
    return this.request<string>('GET', path, undefined, undefined, undefined, true);
  }

  /**
   * `extraHeaders` exists for Idempotency-Key. It is deliberately per-call
   * rather than per-client: an idempotency key identifies ONE request, so
   * setting it on the client would silently apply it to every later call and
   * turn the second one into a replay of the first.
   */
  post<T>(path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
    return this.request<T>('POST', path, body, 30_000, extraHeaders);
  }

  put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PUT', path, body);
  }

  /**
   * Partial update. Used where the API models a toggle rather than a full
   * replacement — pausing an uptime check, for instance, which also closes
   * any open incident and so is not expressible as a PUT of the resource.
   */
  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }

  delete<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('DELETE', path, body);
  }

  async upload<T>(path: string, file: Uint8Array, filename: string): Promise<T> {
    const formData = new FormData();
    formData.append('file', new Blob([file as BlobPart]), filename);
    const uploadTimeout = Math.max(120_000, file.length / 50);
    return this.request<T>('POST', path, formData, uploadTimeout);
  }
}
