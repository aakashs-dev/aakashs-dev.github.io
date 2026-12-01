import { beforeEach, describe, expect, it } from 'vitest';
import {
  createRateLimiter,
  handleRequest,
  KvNamespaceLike,
  resetRateLimiterForTests,
  resetSaltCacheForTests,
  saltForDay,
  sanitiseEvents,
  secondsUntilDayEnds,
  type Env,
} from './index';

const SITE = 'https://aakashs-dev.github.io';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

class FakeKv implements KvNamespaceLike {
  readonly store = new Map<string, { value: string; ttl?: number }>();
  failPuts = false;

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    if (this.failPuts) throw new Error('KV put failed: daily limit exceeded');
    this.store.set(key, { value, ttl: options?.expirationTtl });
  }

  get<T = unknown>(key: string, type: 'json'): Promise<T | null>;
  get(key: string, type: 'text'): Promise<string | null>;
  async get(key: string, type: 'json' | 'text'): Promise<unknown> {
    const hit = this.store.get(key);
    if (!hit) return null;
    return type === 'json' ? JSON.parse(hit.value) : hit.value;
  }

  async list(options?: { prefix?: string }) {
    const keys = [...this.store.keys()].filter((k) => k.startsWith(options?.prefix ?? '')).map((name) => ({ name }));
    return { keys, list_complete: true };
  }

  eventKeys(): string[] {
    return [...this.store.keys()].filter((k) => k.startsWith('evt:'));
  }
}

function makeEnv(kv: FakeKv): Env {
  return { TELEMETRY_KV: kv, ALLOWED_ORIGIN: SITE, STATS_TOKEN: 'test-token' };
}

function collect(origin: string | null, body: unknown, ip = '203.0.113.7'): Request {
  const headers: Record<string, string> = { 'User-Agent': BROWSER_UA, 'CF-Connecting-IP': ip };
  if (origin !== null) headers['Origin'] = origin;
  return new Request('https://worker.example/v1/events', { method: 'POST', headers, body: JSON.stringify(body) });
}

const pageView = { events: [{ type: 'page_view', ts: '2026-12-02T00:00:00Z', path: '/', viewport: 'desktop' }] };

beforeEach(() => {
  resetSaltCacheForTests();
  resetRateLimiterForTests();
});

describe('secondsUntilDayEnds', () => {
  it('runs to the next UTC midnight plus one minute', () => {
    expect(secondsUntilDayEnds(new Date('2026-12-02T23:59:30Z'))).toBe(90);
    expect(secondsUntilDayEnds(new Date('2026-12-02T00:00:00Z'))).toBe(86_400 + 60);
  });

  it('never falls below the 60-second KV minimum', () => {
    expect(secondsUntilDayEnds(new Date('2026-12-02T23:59:59.999Z'))).toBeGreaterThanOrEqual(60);
  });
});

describe('saltForDay', () => {
  it('creates a random salt that expires when the UTC day ends', async () => {
    const kv = new FakeKv();
    const salt = await saltForDay('2026-12-02', new Date('2026-12-02T22:00:00Z'), kv);

    expect(salt).toMatch(/^[0-9a-f]{64}$/);
    expect(kv.store.get('salt:2026-12-02')).toEqual({ value: salt, ttl: 2 * 3600 + 60 });
  });

  it('uses a new salt on a new day', async () => {
    const kv = new FakeKv();
    const first = await saltForDay('2026-12-02', new Date('2026-12-02T23:59:00Z'), kv);
    const second = await saltForDay('2026-12-03', new Date('2026-12-03T00:00:01Z'), kv);

    expect(second).not.toBe(first);
  });

  it("settles on the salt KV kept when another isolate's write won", async () => {
    const kv = new FakeKv();
    const mine = await saltForDay('2026-12-02', new Date('2026-12-02T00:00:00Z'), kv);
    kv.store.set('salt:2026-12-02', { value: 'f'.repeat(64) });

    expect(await saltForDay('2026-12-02', new Date('2026-12-02T00:01:00Z'), kv)).toBe(mine);
    expect(await saltForDay('2026-12-02', new Date('2026-12-02T00:05:00Z'), kv)).toBe('f'.repeat(64));
  });
});

describe('createRateLimiter', () => {
  it('allows the limit in a window, refuses the next, and resets with the next window', () => {
    const allow = createRateLimiter(3, 60_000);
    expect([0, 1, 2, 3].map((i) => allow('k', i))).toEqual([true, true, true, false]);
    expect(allow('other', 4)).toBe(true);
    expect(allow('k', 60_000)).toBe(true);
  });
});

describe('sanitiseEvents', () => {
  it('drops unknown event types, including the retired section_view', () => {
    const out = sanitiseEvents([{ type: 'section_view', target: 'x' }, { type: 'evil' }, { type: 'section_click', target: 'about' }]);
    expect(out.map((e) => e.type)).toEqual(['section_click']);
  });

  it('keeps only the four viewport buckets', () => {
    const [ok, bad] = sanitiseEvents([
      { type: 'page_view', viewport: 'mobile' },
      { type: 'page_view', viewport: 'x'.repeat(5000) },
    ]);
    expect(ok.viewport).toBe('mobile');
    expect(bad.viewport).toBeUndefined();
  });
});

describe('collect endpoint', () => {
  it('refuses a request without an Origin header', async () => {
    const kv = new FakeKv();
    const res = await handleRequest(collect(null, pageView), makeEnv(kv));
    expect(res.status).toBe(403);
    expect(kv.eventKeys()).toEqual([]);
  });

  it('refuses a request from another origin', async () => {
    const kv = new FakeKv();
    const res = await handleRequest(collect('https://evil.example', pageView), makeEnv(kv));
    expect(res.status).toBe(403);
  });

  it('stores a visit from the site without the raw IP', async () => {
    const kv = new FakeKv();
    const res = await handleRequest(collect(SITE, pageView, '198.51.100.23'), makeEnv(kv));

    expect(res.status).toBe(204);
    const [key] = kv.eventKeys();
    const stored = kv.store.get(key)!.value;
    expect(stored).not.toContain('198.51.100.23');
    expect(JSON.parse(stored).visitorHash).toMatch(/^[0-9a-f]{12}$/);
  });

  it('refuses the eleventh write from one visitor within a minute', async () => {
    const kv = new FakeKv();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await handleRequest(collect(SITE, pageView), makeEnv(kv))).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 204)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(kv.eventKeys().length).toBe(10);
  });

  it('answers 503 instead of throwing when KV refuses the write', async () => {
    const kv = new FakeKv();
    await handleRequest(collect(SITE, pageView), makeEnv(kv)); // creates the day's salt
    kv.failPuts = true;
    const res = await handleRequest(collect(SITE, pageView, '192.0.2.1'), makeEnv(kv));
    expect(res.status).toBe(503);
  });
});

describe('stats endpoint', () => {
  it('counts link clicks under both the current and the retired event name', async () => {
    const kv = new FakeKv();
    const day = new Date().toISOString().slice(0, 10);
    const record = (type: string) =>
      JSON.stringify({
        ts: `${day}T01:00:00Z`,
        day,
        visitorHash: 'abc',
        country: 'AU',
        region: '',
        city: 'Melbourne',
        timezone: '',
        asn: null,
        org: 'Unknown',
        browser: 'Chrome',
        os: 'Windows',
        events: [{ type, ts: '', path: '/', target: 'portfolio' }],
      });
    kv.store.set(`evt:${day}:1:a`, { value: record('section_view') });
    kv.store.set(`evt:${day}:2:b`, { value: record('section_click') });

    const res = await handleRequest(
      new Request('https://worker.example/stats?days=1', { headers: { Authorization: 'Bearer test-token' } }),
      makeEnv(kv),
    );
    const body = (await res.json()) as { sectionsClicked: { name: string; count: number }[] };
    expect(body.sectionsClicked).toEqual([{ name: 'portfolio', count: 2 }]);
  });
});
