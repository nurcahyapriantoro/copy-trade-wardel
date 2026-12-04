import type { PortfolioSnapshot } from '../../shared/types.ts';

export class WardellWatcher {
  private baseUrl: string;
  private email: string;
  private password: string;
  private cookieJar = new Map<string, string>();
  private lastSnapshot: PortfolioSnapshot | null = null;
  private inFlight: Promise<PortfolioSnapshot> | null = null;

  constructor(opts: { baseUrl: string; email: string; password: string }) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.email = opts.email;
    this.password = opts.password;
  }

  updateCredentials(email: string, password: string, baseUrl?: string): void {
    this.email = email;
    this.password = password;
    if (baseUrl) this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.cookieJar.clear();
  }

  getLastSnapshot(): PortfolioSnapshot | null {
    return this.lastSnapshot;
  }

  private getCookieHeader(): string {
    return [...this.cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private captureCookies(headers: Headers): void {
    const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies: string[] = typeof getSetCookie === 'function' ? getSetCookie.call(headers) : [];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value === '') {
          this.cookieJar.delete(name);
        } else {
          this.cookieJar.set(name, value);
        }
      }
    }
  }

  async login(): Promise<void> {
    if (!this.email || !this.password) {
      throw new Error('WARDELL_EMAIL / WARDELL_PASSWORD belum diisi di .env');
    }

    this.cookieJar.clear();
    const loginPageRes = await fetch(`${this.baseUrl}/login`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    this.captureCookies(loginPageRes.headers);
    const html = await loginPageRes.text();

    const actionMatch = html.match(/name="(\$ACTION_ID_[^"]+)"/);
    if (!actionMatch) {
      throw new Error('Gagal menemukan Next.js Server Action ID di halaman /login');
    }

    const fd = new FormData();
    fd.append(actionMatch[1], '');
    fd.append('email', this.email);
    fd.append('password', this.password);

    const headers: Record<string, string> = {
      Origin: this.baseUrl,
      Referer: `${this.baseUrl}/login`,
    };
    const cookieHeader = this.getCookieHeader();
    if (cookieHeader) headers.Cookie = cookieHeader;

    const postRes = await fetch(`${this.baseUrl}/login`, {
      method: 'POST',
      headers,
      body: fd,
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    this.captureCookies(postRes.headers);

    const hasSession =
      this.cookieJar.has('__Secure-authjs.session-token') ||
      this.cookieJar.has('authjs.session-token');

    if (!hasSession) {
      throw new Error(`Login ke ${this.baseUrl} gagal (HTTP ${postRes.status}) — periksa email/password`);
    }
  }

  async fetchPortfolio(): Promise<PortfolioSnapshot> {
    if (this.inFlight) return this.inFlight;

    this.inFlight = (async () => {
      if (this.cookieJar.size === 0) {
        await this.login();
      }

      const attemptFetch = async () => {
        const res = await fetch(`${this.baseUrl}/api/portfolio`, {
          method: 'GET',
          headers: {
            Cookie: this.getCookieHeader(),
            'Cache-Control': 'no-store',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
        });
        this.captureCookies(res.headers);
        return res;
      };

      let res = await attemptFetch();
      if (res.status === 401 || res.status === 307 || res.status === 302) {
        await this.login();
        res = await attemptFetch();
      }

      if (!res.ok) {
        throw new Error(`Wardell /api/portfolio HTTP ${res.status}`);
      }

      const data = (await res.json()) as PortfolioSnapshot;
      this.lastSnapshot = data;
      return data;
    })();

    try {
      return await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }
}
