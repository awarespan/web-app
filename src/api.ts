import createClient from 'openapi-fetch';
import type { components, paths } from './backend.generated';

export type ApiModels = components['schemas'];
export type Session = ApiModels['LoginResponse'];
export type VerificationLabel = NonNullable<ApiModels['VerificationRequest']['label']>;
export const baseUrl = (import.meta.env.VITE_AWARESPAN_API_BASE_URL || 'https://api.awarespan.bchbenjamin.in/').replace(/\/$/, '');

const url = new URL(baseUrl);
if (url.protocol !== 'https:' && !(import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(url.hostname))) {
  throw new Error('The operator gateway must use HTTPS.');
}

const client = createClient<paths>({ baseUrl, credentials: 'omit', cache: 'no-store' });
type Client = typeof client;
type ApiResult<T> = { data?: T; response: Response };

export class RequestError extends Error {
  constructor(readonly status: number) {
    super(status === 401 ? 'Sign-in is required.'
      : status === 403 ? 'Your account cannot access this operation.'
      : status === 404 ? 'The gateway could not find this resource.'
      : status === 409 ? 'The incident changed. Refresh and review its current state.'
      : status >= 500 ? 'The gateway is unavailable.'
      : `The gateway rejected the request (HTTP ${status}).`);
  }
}

function value<T>(result: ApiResult<T>): T {
  if (!result.response.ok) throw new RequestError(result.response.status);
  if (result.data === undefined) throw new Error('The gateway returned no data.');
  return result.data;
}

export function transient(error: unknown) {
  return error instanceof TypeError || error instanceof RequestError
    && (error.status === 408 || error.status === 429 || error.status >= 500);
}

export function errorText(error: unknown) {
  return error instanceof RequestError ? error.message : 'The gateway could not be reached or returned an invalid response.';
}

type Headers = { Authorization: string };
export type Call = <T>(operation: (api: Client, headers: Headers) => Promise<ApiResult<T>>) => Promise<T>;

export class Gateway {
  private session?: Session;
  private expiresAt = 0;
  private refreshInFlight?: Promise<Session>;

  constructor(private readonly onSession: (session?: Session) => void) {}

  private setSession(session?: Session) {
    if (session && (!session.token || !session.refreshToken || !session.expiresIn)) {
      throw new Error('The gateway returned an incomplete session.');
    }
    this.session = session;
    this.expiresAt = session ? Date.now() + session.expiresIn! * 1000 : 0;
    this.onSession(session);
    return session;
  }

  async login(username: string, password: string) {
    this.setSession(value(await client.POST('/api/v1/auth/login', { body: { username, password } })));
  }

  async logout() {
    const refreshToken = this.session?.refreshToken;
    this.setSession();
    if (refreshToken) {
      const result = await client.POST('/api/v1/auth/logout', { body: { refreshToken } });
      if (!result.response.ok) throw new RequestError(result.response.status);
    }
  }

  private async refresh(previous: Session): Promise<Session> {
    if (this.session !== previous) {
      if (!this.session) throw new RequestError(401);
      return this.session;
    }
    this.refreshInFlight ??= (async () => {
      const result = await client.POST('/api/v1/auth/refresh', { body: { refreshToken: previous.refreshToken! } });
      if (this.session !== previous) throw new RequestError(401);
      if ([400, 401, 403].includes(result.response.status)) this.setSession();
      return this.setSession(value(result))!;
    })().finally(() => { this.refreshInFlight = undefined; });
    return this.refreshInFlight;
  }

  async accessToken() {
    const session = this.session;
    if (!session) throw new RequestError(401);
    return (Date.now() >= this.expiresAt - 5_000 ? await this.refresh(session) : session).token!;
  }

  request: Call = async operation => {
    const token = await this.accessToken();
    const current = this.session;
    const result = await operation(client, { Authorization: `Bearer ${token}` });
    if (result.response.status !== 401) return value(result);
    if (!current) throw new RequestError(401);
    const refreshed = await this.refresh(current);
    const retry = await operation(client, { Authorization: `Bearer ${refreshed.token}` });
    if (retry.response.status === 401 && this.session === refreshed) this.setSession();
    return value(retry);
  };
}

export async function readiness(signal: AbortSignal) {
  const response = await fetch(`${baseUrl}/actuator/health/readiness`, {
    signal, cache: 'no-store', credentials: 'omit',
  });
  const data: unknown = await response.json();
  if (typeof data !== 'object' || data === null || !('status' in data)) throw new RequestError(response.status);
  return data.status === 'UP' && response.ok ? 'Ready' : 'Unavailable';
}
