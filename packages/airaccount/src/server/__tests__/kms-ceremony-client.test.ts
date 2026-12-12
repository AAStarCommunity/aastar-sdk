/**
 * Unit tests for the fetch-based KMS ceremony client (#490, part A).
 *
 * Every network touch goes through an injected fake `fetch`; no real requests are made.
 * Each refusal (origin validation, redirect refusal, x-api-key scoping, baseUrl
 * validation, redirect:'manual', browser origin rule, bounded reads, timeout across
 * body reads) is mutation-tested: the guard was temporarily removed, a test in this file
 * went red, and the guard was restored.
 */
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createKmsCeremonyClient,
  KmsHttpError,
  KmsRedirectRefusedError,
  KmsTimeoutError,
  type KmsCeremonyClient,
  type RegistrationResponseJSON,
} from '../services/kms-ceremony-client.js';

const BASE = 'https://kms.example.com';
const ORIGIN = 'https://passport.aastar.io';

interface FetchCall {
  url: string;
  init: RequestInit;
}

type Handler = (call: FetchCall) => Response | Promise<Response>;

/** An injected fetch that records every call and delegates to `handler`. */
function fakeFetch(handler: Handler): { fn: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: FetchCall = { url: String(url), init: init ?? {} };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fn, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const registrationOptions = {
  challenge: 'Y2hhbGxlbmdl',
  rp: { name: 'rp' },
  user: { id: 'dQ', name: 'u', displayName: 'U' },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
};

function beginOk(): Response {
  return jsonResponse({ ChallengeId: 'ch-1', Options: registrationOptions });
}

function completeOk(): Response {
  return jsonResponse({ KeyId: 'key-1', CredentialId: 'cred-1', Status: 'active' });
}

function authOk(): Response {
  return jsonResponse({ ChallengeId: 'ch-2', Options: { challenge: 'Y2hhbGxlbmdl' } });
}

/** A registration (attestation) credential, as produced by navigator.credentials.create(). */
const REGISTRATION_CREDENTIAL: RegistrationResponseJSON = {
  id: 'Y3JlZC1pZA',
  rawId: 'Y3JlZC1pZA',
  response: {
    clientDataJSON: 'Y2xpZW50',
    attestationObject: 'YXR0ZXN0YXRpb24',
    authenticatorData: 'YXV0aA',
    transports: ['internal'],
    publicKeyAlgorithm: -7,
  },
  type: 'public-key',
  clientExtensionResults: {},
  authenticatorAttachment: 'platform',
};

function makeClient(handler: Handler, opts: Partial<Parameters<typeof createKmsCeremonyClient>[0]> = {}) {
  const { fn, calls } = fakeFetch(handler);
  const client = createKmsCeremonyClient({ baseUrl: BASE, transport: 'trusted-server', fetch: fn, ...opts });
  return { client, calls };
}

const ORIGIN_CTX = { origin: ORIGIN };

describe('createKmsCeremonyClient: happy path and request shape', () => {
  it('POSTs JSON to /BeginRegistration and sends the Origin header', async () => {
    const { client, calls } = makeClient(() => beginOk());
    const res = await client.beginRegistration({ Description: 'd', UserName: 'u' }, ORIGIN_CTX);
    expect(res.ChallengeId).toBe('ch-1');
    expect(res.Options.challenge).toBe('Y2hhbGxlbmdl');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/BeginRegistration`);
    expect(calls[0].init.method).toBe('POST');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['origin']).toBe(ORIGIN);
    expect(headers['content-type']).toBe('application/json');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ Description: 'd', UserName: 'u' });
  });

  it('completeRegistration POSTs the serialized attestation body to /CompleteRegistration and reads KeyId/CredentialId/Status', async () => {
    const { client, calls } = makeClient(() => completeOk());
    const req = { ChallengeId: 'ch-1', Credential: REGISTRATION_CREDENTIAL, Description: 'my key' };
    const res = await client.completeRegistration(req, ORIGIN_CTX);
    expect(res).toMatchObject({ KeyId: 'key-1', CredentialId: 'cred-1', Status: 'active' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/CompleteRegistration`);
    // the exact serialized request body reaches the wire
    expect(calls[0].init.body as string).toBe(JSON.stringify(req));
    expect(JSON.parse(calls[0].init.body as string)).toEqual(req);
  });

  it('beginAuthentication POSTs to /BeginAuthentication', async () => {
    const { client, calls } = makeClient(() => authOk());
    const res = await client.beginAuthentication({ KeyId: 'key-1' }, ORIGIN_CTX);
    expect(res.ChallengeId).toBe('ch-2');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/BeginAuthentication`);
  });

  it("sets redirect: 'manual' on every call", async () => {
    const { client, calls } = makeClient((call) =>
      call.url.endsWith('/BeginRegistration') ? beginOk() : call.url.endsWith('/CompleteRegistration') ? completeOk() : authOk()
    );
    await client.beginRegistration({}, ORIGIN_CTX);
    await client.completeRegistration({ ChallengeId: 'c', Credential: REGISTRATION_CREDENTIAL }, ORIGIN_CTX);
    await client.beginAuthentication({}, ORIGIN_CTX);
    expect(calls).toHaveLength(3);
    for (const call of calls) expect(call.init.redirect).toBe('manual');
  });

  it('keeps unknown response fields instead of stripping them', async () => {
    const Options = { ...registrationOptions, pubKeyCredParams: [], futureOption: true };
    const { client } = makeClient(() => jsonResponse({ ChallengeId: 'ch-1', Options, Address: '0xabc', Future: { nested: true } }));
    const res = await client.beginRegistration({}, ORIGIN_CTX);
    expect(res).toMatchObject({ Options, Address: '0xabc', Future: { nested: true } });
  });
});

describe('createKmsCeremonyClient: origin validation (throws before any fetch)', () => {
  const badOrigins = [
    'https://passport.aastar.io/path', // path
    'https://passport.aastar.io/?q=1', // query
    'https://passport.aastar.io#frag', // fragment
    'https://user:pass@passport.aastar.io', // credentials
    'ftp://passport.aastar.io', // non-http(s)
    'http://example.com', // http on a non-loopback host
    '', // empty
    'not a url', // unparseable
  ];

  it.each(badOrigins)('rejects origin %j with zero fetch calls', async (origin) => {
    const { client, calls } = makeClient(() => beginOk());
    await expect(client.beginRegistration({}, { origin })).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });

  // Every row of the #490 review H2 table: WHATWG normalization used to repair these
  // before validation, and each one reached fetch with a credentialed request.
  const malformedOrigins = [
    'https:app.test',
    'https:////app.test',
    'https://app.test/foo/%2e%2e',
    'https://app.test\\',
    'https:\\\\app.test',
    'https://@app.test',
    'https://:@app.test',
    'https://app.test:',
    'https://app.\r\ntest',
    'https://APP.TEST', // uppercase host: not the canonical origin
    'https://app.test:443', // explicit default port: not the canonical origin
  ];

  it.each(malformedOrigins)('rejects malformed origin %j with zero fetch calls and no raw value in the message', async (origin) => {
    const { client, calls } = makeClient(() => beginOk());
    const err = await client.beginRegistration({}, { origin }).catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(calls).toHaveLength(0);
    // the error names the field, never the raw value
    expect((err as Error).message).toContain('ctx.origin');
    expect((err as Error).message).not.toContain(origin);
  });

  // Rows rejected by the RAW syntax check specifically (the message pins the raw guard,
  // not the post-parse canonical-equality guard).
  it.each(['https://a\u009bb.test', 'https:app.test', 'https:////app.test', 'https://app.test\\', 'https://@app.test', 'https://:@app.test', 'https://app.\r\ntest'])(
    'rejects %j on the raw syntax check (message names the expected shape)',
    async (origin) => {
      const { client, calls } = makeClient(() => beginOk());
      const err = await client.beginRegistration({}, { origin }).catch((e) => e);
      expect(err).toBeInstanceOf(TypeError);
      expect((err as Error).message).toContain('scheme://host[:port]');
      expect(calls).toHaveLength(0);
    }
  );

  // Rows rejected only by the post-parse canonical-equality check: the raw string parses,
  // but WHATWG normalization changed it (uppercase host, explicit default port, empty port).
  it.each(['https://APP.TEST', 'https://app.test:443', 'https://app.test:'])(
    'rejects non-canonical origin %j (message says to pass the canonical origin)',
    async (origin) => {
      const { client, calls } = makeClient(() => beginOk());
      const err = await client.beginRegistration({}, { origin }).catch((e) => e);
      expect(err).toBeInstanceOf(TypeError);
      expect((err as Error).message).toContain('canonical origin');
      expect((err as Error).message).not.toContain(origin);
      expect(calls).toHaveLength(0);
    }
  );

  it('accepts a bare "/" path and loopback http origins', async () => {
    for (const origin of ['https://passport.aastar.io/', 'http://localhost:8787', 'http://127.0.0.1:9000', 'http://[::1]:8787']) {
      const { client, calls } = makeClient(() => beginOk());
      await client.beginRegistration({}, { origin });
      expect(calls).toHaveLength(1);
      const headers = calls[0].init.headers as Record<string, string>;
      expect(headers['origin']).toBe(new URL(origin).origin);
    }
  });

  it('requires ctx.origin at all', async () => {
    const { client, calls } = makeClient(() => beginOk());
    await expect(client.beginRegistration({}, {} as never)).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });
});

describe('createKmsCeremonyClient: transport selection (stubbed globals)', () => {
  function browserClient(handler: Handler, opts: { apiKey?: string } = {}) {
    const { fn, calls } = fakeFetch(handler);
    return { client: createKmsCeremonyClient({ baseUrl: BASE, fetch: fn, ...opts }), calls };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubBrowser(origin: string): void {
    vi.stubGlobal('document', {});
    vi.stubGlobal('location', { origin });
  }

  it.each(['null', 'http://app.test', 'https://APP.TEST', 'https://app.test/path'])(
    'validates even an exact browser match for %s before fetch', async (origin) => {
      stubBrowser(origin);
      const { client, calls } = browserClient(beginOk, { apiKey: 'secret' });
      await expect(client.beginRegistration({}, { origin })).rejects.toThrow(/ctx.origin/);
      expect(calls).toHaveLength(0);
    }
  );

  it.each([
    ['window', { window: {} }],
    ['worker', { self: { WorkerGlobalScope: class {} } }],
    ['service worker', { self: {}, ServiceWorkerGlobalScope: class {} }],
    ['module worker', { WorkerGlobalScope: class {} }],
    ['service worker self', { self: { ServiceWorkerGlobalScope: class {} } }],
    ['classic worker', { self: {}, importScripts() {} }],
    ['worker self', { self: { importScripts() {} } }],
  ] as const)('binds %s to its execution origin and omits Origin', async (_, globals) => {
    for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
    vi.stubGlobal('location', { origin: ORIGIN });
    const { client, calls } = browserClient(beginOk, { apiKey: 'secret' });
    await expect(client.beginRegistration({}, { origin: BASE })).rejects.toThrow(/ctx.origin/);
    await client.beginRegistration({}, ORIGIN_CTX);
    expect(calls).toHaveLength(1);
    expect(new Headers(calls[0].init.headers).has('origin')).toBe(false);
  });

  it.each([undefined, 'null', BASE])('never grants forwarding from a user agent (origin %s)', async (origin) => {
    vi.stubGlobal('navigator', { userAgent: 'Cloudflare-Workers' });
    vi.stubGlobal('WorkerGlobalScope', class {});
    vi.stubGlobal('origin', origin);
    const { client, calls } = browserClient(beginOk);
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toThrow(/ctx.origin/);
    expect(calls).toHaveLength(0);
  });

  it('requires an execution origin by default even without browser markers', async () => {
    const { client, calls } = browserClient(beginOk);
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toThrow(/ctx.origin/);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['inherited', Object.create({ transport: 'trusted-server' })],
    ['explicit browser', { transport: 'browser' }],
    ['coercible', { transport: ['trusted-server'] }],
  ])('does not forward Origin for transport case %s', async (_, options) => {
    stubBrowser(ORIGIN);
    const { fn, calls } = fakeFetch(beginOk);
    const client = createKmsCeremonyClient(Object.assign(options, { baseUrl: BASE, fetch: fn }));
    await expect(client.beginRegistration({}, { origin: BASE })).rejects.toThrow(/ctx.origin/);
    await client.beginRegistration({}, ORIGIN_CTX);
    expect(calls).toHaveLength(1);
    expect(new Headers(calls[0].init.headers).has('origin')).toBe(false);
  });

  it('uses the worker execution origin before its location and requires an exact match', async () => {
    vi.stubGlobal('self', { importScripts() {}, origin: 'null', location: { origin: ORIGIN } });
    const { client, calls } = browserClient(beginOk);
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toThrow(/ctx.origin/);
    vi.stubGlobal('self', { importScripts() {}, location: { origin: ORIGIN } });
    await expect(client.beginRegistration({}, { origin: ORIGIN + '/' })).rejects.toThrow(/ctx.origin/);
    await client.beginRegistration({}, ORIGIN_CTX);
    expect(calls).toHaveLength(1);
  });

  it('fails closed on a missing or opaque execution origin even with a normal URL', async () => {
    vi.stubGlobal('window', {});
    const { client, calls } = browserClient(beginOk);
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toThrow(/ctx.origin/);
    vi.stubGlobal('location', { origin: ORIGIN });
    vi.stubGlobal('origin', 'null');
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toThrow(/ctx.origin/);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['Node', { navigator: undefined }],
    ['DOM shim', { window: {}, document: {}, location: { origin: BASE } }],
    ['Deno with window', { Deno: {}, window: {}, location: { origin: BASE } }],
    ['edge worker', { ServiceWorkerGlobalScope: class {}, navigator: undefined }],
    ['Deno', { Deno: {}, self: {}, location: { origin: BASE } }],
    ['Cloudflare', { self: {}, WorkerGlobalScope: class {}, ServiceWorkerGlobalScope: class {},
      importScripts() {}, navigator: { userAgent: 'Cloudflare-Workers' } }],
  ] as const)('forwards validated Origin on %s', async (_, globals) => {
    for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
    const { client, calls } = makeClient(beginOk, { transport: 'trusted-server' });
    await expect(client.beginRegistration({}, { origin: 'null' })).rejects.toThrow(/ctx.origin/);
    await client.beginRegistration({}, ORIGIN_CTX);
    expect(calls).toHaveLength(1);
    expect(new Headers(calls[0].init.headers).get('origin')).toBe(ORIGIN);
  });

  it('accepts ctx.origin === location.origin and does NOT set the Origin header (the browser sets it)', async () => {
    stubBrowser(ORIGIN);
    const { client, calls } = browserClient(() => beginOk());
    await client.beginRegistration({}, ORIGIN_CTX);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/BeginRegistration`);
    const headers = calls[0].init.headers as Record<string, string>;
    expect('origin' in headers).toBe(false);
    expect(headers['content-type']).toBe('application/json');
  });

  it('throws before any fetch when ctx.origin differs from location.origin', async () => {
    stubBrowser('https://app-a.test');
    const { client, calls } = browserClient(() => beginOk());
    const err = await client.beginRegistration({}, { origin: 'https://app-b.test' }).catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect((err as Error).message).toContain('location.origin');
    expect((err as Error).message).not.toContain('app-b.test');
    expect(calls).toHaveLength(0);
  });

  it('still refuses a malformed ctx.origin in a browser, before fetch', async () => {
    stubBrowser(ORIGIN);
    const { client, calls } = browserClient(() => beginOk());
    await expect(client.beginRegistration({}, { origin: 'https://evil.test/path' })).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });
});

describe('createKmsCeremonyClient: redirects are refused, never followed', () => {
  // All of 300–399, including 300, 304, 305 and 399, with an API key set: the key must
  // never leave baseUrl, and exactly one fetch may happen.
  it.each(Array.from({ length: 100 }, (_, i) => 300 + i))(
    'status %i throws KmsRedirectRefusedError with exactly one fetch call and the api key only on baseUrl',
    async (status) => {
      const { client, calls } = makeClient(
        // null body: 304 (and other null-body statuses) reject a non-null body in the Response constructor
        () => new Response(null, { status, headers: { location: 'https://evil.example.com/steal?token=sekret' } }),
        { apiKey: 'secret' }
      );
      const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
      expect(err).toBeInstanceOf(KmsRedirectRefusedError);
      expect((err as KmsRedirectRefusedError).status).toBe(status);
      expect((err as KmsRedirectRefusedError).endpoint).toBe('/BeginRegistration');
      expect(calls).toHaveLength(1); // the redirect target was never fetched
      expect(calls[0].init.redirect).toBe('manual');
      expect(calls[0].url).toBe(`${BASE}/BeginRegistration`);
      const headers = calls[0].init.headers as Record<string, string>;
      expect(headers['x-api-key']).toBe('secret');
      expect(headers['origin']).toBe(ORIGIN);
    }
  );

  it("an 'opaqueredirect' response throws KmsRedirectRefusedError", async () => {
    const opaque = {
      status: 0,
      type: 'opaqueredirect',
      headers: new Headers(),
      body: null,
      text: async () => '',
    } as unknown as Response;
    const { client, calls } = makeClient(() => opaque, { apiKey: 'secret' });
    const err = await client.beginAuthentication({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsRedirectRefusedError);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/BeginAuthentication`);
    expect(calls[0].init.redirect).toBe('manual');
  });

  it.each([
    ['//alice:secret@host/path?q=x', '//host/path'],
    ['https://a:b@secret@host/path', 'https://host/path'],
    ['https:///u:secret@h/p', null],
    ['///u:secret@h/p', null],
    ['https://u:secret@[broken/p', null],
    ['https://u:secret@host\\path', null],
    ['//u:secret@ho\tst/path', null],
    ['javascript:secret', null],
    ['/a\u0085b', null],
    ['/next?secret#token', '/next'],
  ])('only retains safe redirect components for %s', (location, expected) => {
    expect(new KmsRedirectRefusedError(302, '/test', location).location).toBe(expected);
  });

  it.each([
    new KmsRedirectRefusedError(302, '/test', 'https://host/secret'),
    new KmsHttpError(500, '/test', 'secret'),
    new KmsTimeoutError('/test', new Error('secret')),
  ])('keeps $name diagnostics out of spread and inspection', (error) => {
    for (const diagnostic of ['location', 'body', 'cause']) {
      expect(Object.keys(error)).not.toContain(diagnostic);
    }
    expect(JSON.stringify({ ...error })).not.toContain('secret');
    expect(inspect(error)).not.toContain('secret');
  });

  it('sanitizes the redirect location to scheme + host + path (query, fragment, userinfo stripped)', async () => {
    const { client } = makeClient(
      () =>
        new Response('redirecting', {
          status: 302,
          headers: { location: 'https://user:pass@evil.example.com:8443/steal?token=sekret#frag' },
        })
    );
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsRedirectRefusedError);
    expect((err as KmsRedirectRefusedError).location).toBe('https://evil.example.com:8443/steal');
    // and the sanitized location never appears in JSON serialization
    expect(JSON.stringify(err)).not.toContain('sekret');
    expect(JSON.stringify(err)).not.toContain('evil.example.com');
  });
});

describe('createKmsCeremonyClient: review fixes', () => {
  it('a redirect is refused before its body is read (a body that never ends cannot delay the refusal)', async () => {
    let cancelled = false;
    const { client } = makeClient(() => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 302, headers: { location: 'https://evil.example.com/' } }));
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsRedirectRefusedError);
    expect(cancelled).toBe(true);
  });
  it('an empty query or fragment ("…?", "…#") is refused for baseUrl and origin', async () => {
    expect(() => createKmsCeremonyClient({ baseUrl: `${BASE}?`, fetch: (async () => beginOk()) as any })).toThrow(/query string or fragment/);
    expect(() => createKmsCeremonyClient({ baseUrl: `${BASE}#`, fetch: (async () => beginOk()) as any })).toThrow(/query string or fragment/);
    const { client, calls } = makeClient(() => beginOk());
    await expect(client.beginRegistration({}, { origin: `${ORIGIN}?` })).rejects.toThrow(TypeError);
    await expect(client.beginRegistration({}, { origin: `${ORIGIN}#` })).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });
  it('requests use the parsed baseUrl (what was validated is what is fetched)', async () => {
    const { client, calls } = makeClient(() => beginOk(), { baseUrl: 'https://KMS.Example.com:443/api//' });
    await client.beginRegistration({}, ORIGIN_CTX);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://kms.example.com/api/BeginRegistration');
  });
});

describe('createKmsCeremonyClient: x-api-key', () => {
  it('is sent when apiKey is given, and the only request goes exactly to baseUrl', async () => {
    const { client, calls } = makeClient(() => beginOk(), { apiKey: 'secret' });
    await client.beginRegistration({}, ORIGIN_CTX);
    expect(calls).toHaveLength(1);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('secret');
    expect(calls[0].url).toBe(`${BASE}/BeginRegistration`);
  });

  it('is absent when apiKey is not given', async () => {
    const { client, calls } = makeClient(() => beginOk());
    await client.beginRegistration({}, ORIGIN_CTX);
    const headers = calls[0].init.headers as Record<string, string>;
    expect('x-api-key' in headers).toBe(false);
  });

  it.each(['with space', 'tab\there', 'nl\nhere', 'del\x7fkey', ''])(
    'rejects a non-visible-ASCII apiKey %j at construction without echoing it',
    (apiKey) => {
      expect(() => createKmsCeremonyClient({ baseUrl: BASE, fetch: (async () => beginOk()) as typeof fetch, apiKey })).toThrow(
        /apiKey/
      );
      try {
        createKmsCeremonyClient({ baseUrl: BASE, fetch: (async () => beginOk()) as typeof fetch, apiKey });
      } catch (err) {
        if (apiKey !== '') expect((err as Error).message).not.toContain(apiKey);
      }
    }
  );
});

describe('createKmsCeremonyClient: baseUrl validation', () => {
  it.each([
    'http://example.com', // plain http on a non-loopback host
    'https://user:pass@kms.example.com', // credentials
    'https://kms.example.com/?q=1', // query
    'https://kms.example.com/#frag', // fragment
    'not a url',
    '',
    // raw-syntax rows from the #490 review H2 table (WHATWG used to repair these):
    'https:kms.example.com', // scheme separator is not exactly "://"
    'https:\\\\kms.example.com', // backslashes
    'https://bad.test\\@kms.test', // backslash + "@" (userinfo smuggling)
    'https://kms.example.com:', // empty port (colon with no digits at all)
    'https://kms.example.com:abc', // non-numeric port
    'https://kms.example.com: ', // empty port + whitespace
    'https://kms.example.com\r\n', // control characters
    'https://kms .example.com', // whitespace
    'https://',
    'https:///host.test',
    'https:////host.test:/path',
    'https://host.test/a\u00a0b',
    'https://host.test/a\u0085b',
    'https://host.test/a\u009bb',
    'https://host.test/a\u009fb',
    'https://host.test/a/../b',
    'https://host.test/a/./b',
    'https://host.test/a/%2e%2e',
    'https://host.test/.%2E/b',
    'https://host.test/%2E./b',
  ])('rejects baseUrl %j at construction, naming the field only', (baseUrl) => {
    let err: unknown;
    try {
      createKmsCeremonyClient({ baseUrl, fetch: (async () => beginOk()) as typeof fetch });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TypeError);
    expect((err as Error).message).toContain('baseUrl');
    if (baseUrl !== '') expect((err as Error).message).not.toContain(baseUrl);
  });

  it.each(['http://localhost:8787', 'http://127.0.0.1:8787', 'http://[::1]:8787', 'https://kms.example.com'])(
    'accepts baseUrl %j',
    (baseUrl) => {
      expect(() => createKmsCeremonyClient({ baseUrl, fetch: (async () => beginOk()) as typeof fetch })).not.toThrow();
    }
  );

  it('strips a trailing slash before appending the endpoint', async () => {
    const { fn, calls } = fakeFetch(() => beginOk());
    const client = createKmsCeremonyClient({ baseUrl: 'https://kms.example.com/', transport: 'trusted-server', fetch: fn });
    await client.beginRegistration({}, ORIGIN_CTX);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://kms.example.com/BeginRegistration');
  });

  it('accepts the timer maximum', () => {
    expect(() => makeClient(beginOk, { timeoutMs: 2_147_483_647 })).not.toThrow();
  });

  it.each([0, -1, 1.5, 2 ** 31, 2 ** 32, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER * 2, NaN, Infinity])('rejects timeoutMs %j at construction', (timeoutMs) => {
    expect(() => createKmsCeremonyClient({ baseUrl: BASE, fetch: (async () => beginOk()) as typeof fetch, timeoutMs })).toThrow(
      /timeoutMs/
    );
  });
});

describe('createKmsCeremonyClient: error shapes', () => {
  it('non-2xx throws KmsHttpError with { status, endpoint, body } truncated to 500 chars', async () => {
    const longBody = 'x'.repeat(600);
    const { client } = makeClient(() => new Response(longBody, { status: 500 }));
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsHttpError);
    expect((err as KmsHttpError).status).toBe(500);
    expect((err as KmsHttpError).endpoint).toBe('/BeginRegistration');
    expect((err as KmsHttpError).body).toHaveLength(500);
  });

  it('KmsHttpError.toJSON() omits the body, so JSON.stringify never leaks it', async () => {
    const secretBody = 'reflected-api-key-sekret';
    const { client } = makeClient(() => new Response(secretBody, { status: 500 }));
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsHttpError);
    expect((err as KmsHttpError).body).toBe(secretBody); // property stays, as agreed
    const json = JSON.stringify(err);
    expect(json).not.toContain('sekret');
    expect(JSON.parse(json)).toEqual({
      name: 'KmsHttpError',
      message: (err as Error).message,
      status: 500,
      endpoint: '/BeginRegistration',
    });
  });

  it('a 2xx with a non-JSON body throws KmsHttpError naming the endpoint', async () => {
    const { client, calls } = makeClient(() => new Response('not json', { status: 200 }));
    const err = await client.completeRegistration({ ChallengeId: 'c', Credential: REGISTRATION_CREDENTIAL }, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsHttpError);
    expect((err as KmsHttpError).status).toBe(200);
    expect((err as KmsHttpError).endpoint).toBe('/CompleteRegistration');
    expect((err as KmsHttpError).body).toBe('not json');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/CompleteRegistration`);
  });

  it.each(['ChallengeId', 'Options'])('a missing/invalid %s throws KmsHttpError', async (field) => {
    const body = field === 'ChallengeId' ? { Options: registrationOptions } : { ChallengeId: 'ch', Options: 'nope' };
    const { client } = makeClient(() => jsonResponse(body));
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsHttpError);
    expect((err as KmsHttpError).endpoint).toBe('/BeginRegistration');
  });

  it.each(['KeyId', 'CredentialId', 'Status'])('a missing %s throws KmsHttpError on /CompleteRegistration', async (field) => {
    const full: Record<string, string> = { KeyId: 'key-1', CredentialId: 'cred-1', Status: 'active' };
    delete full[field];
    const { client, calls } = makeClient(() => jsonResponse(full));
    const err = await client.completeRegistration({ ChallengeId: 'c', Credential: REGISTRATION_CREDENTIAL }, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsHttpError);
    expect((err as KmsHttpError).endpoint).toBe('/CompleteRegistration');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE}/CompleteRegistration`);
  });

  it.each([null, {}, { challenge: 1 }])('rejects malformed WebAuthn options %j on both begin endpoints', async (Options) => {
    const { client } = makeClient(() => jsonResponse({ ChallengeId: 'ch', Options }));
    for (const [begin, endpoint] of [
      [client.beginAuthentication, '/BeginAuthentication'],
      [client.beginRegistration, '/BeginRegistration'],
    ] as const) {
      const err = await begin({}, ORIGIN_CTX).catch((e) => e);
      expect(err).toBeInstanceOf(KmsHttpError);
      expect(err).toMatchObject({ status: 200, endpoint });
      expect(err.message).toContain(endpoint);
    }
  });

  const { user, pubKeyCredParams } = registrationOptions;
  it.each([
    { challenge: false },
    { rp: null },
    { rp: { name: 0 } },
    { user: null },
    { user: { ...user, id: 0 } },
    { user: { ...user, name: false } },
    { user: { ...user, displayName: undefined } },
    { pubKeyCredParams: {} },
    { pubKeyCredParams: [null] },
    { pubKeyCredParams: [...pubKeyCredParams, { type: 'other', alg: -7 }] },
    { pubKeyCredParams: [{ type: 'public-key', alg: '-7' }] },
  ])('rejects invalid registration options %j', async (invalid) => {
    const Options = { ...registrationOptions, ...invalid };
    const { client } = makeClient(() => jsonResponse({ ChallengeId: 'ch', Options }));
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsHttpError);
    expect(err).toMatchObject({ status: 200, endpoint: '/BeginRegistration' });
    expect(err.message).toContain('/BeginRegistration');
  });
});

describe('createKmsCeremonyClient: bounded body reads', () => {
  it('a success body over 64 KiB throws KmsHttpError("response too large") and cancels the body', async () => {
    let cancelled = false;
    const big = 'x'.repeat(64 * 1024 + 1);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        // never closes: only the cap can stop the read
      },
      cancel() {
        cancelled = true;
      },
    });
    const { client } = makeClient(() => new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } }));
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsHttpError);
    expect((err as Error).message).toMatch(/response too large/);
    expect(cancelled).toBe(true);
  });

  it('a non-2xx body is read at most ~500 characters worth of bytes, then cancelled', async () => {
    let cancelled = false;
    let enqueued = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (enqueued++ < 100) controller.enqueue(new TextEncoder().encode('y'.repeat(1024)));
        // 100 KiB offered; only the first ~500 chars worth may be read
      },
      cancel() {
        cancelled = true;
      },
    });
    const { client } = makeClient(() => new Response(stream, { status: 500 }));
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsHttpError);
    expect((err as KmsHttpError).status).toBe(500);
    expect((err as KmsHttpError).body).toHaveLength(500);
    expect(cancelled).toBe(true);
    expect(enqueued).toBeLessThan(100); // the read stopped early instead of draining the stream
  });
});

describe('createKmsCeremonyClient: timeout', () => {
  it('wraps an abort/timeout before headers in KmsTimeoutError naming the endpoint, with cause set', async () => {
    // Mimics real fetch: the promise rejects when the AbortSignal fires.
    const neverResolving = ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation timed out');
          err.name = 'TimeoutError';
          reject(err);
        });
      })) as typeof fetch;
    const client: KmsCeremonyClient = createKmsCeremonyClient({
      baseUrl: BASE,
      transport: 'trusted-server',
      fetch: neverResolving,
      timeoutMs: 50,
    });
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsTimeoutError);
    expect((err as KmsTimeoutError).endpoint).toBe('/BeginRegistration');
    expect((err as KmsTimeoutError).cause).toBeInstanceOf(Error);
    expect(((err as KmsTimeoutError).cause as Error).name).toBe('TimeoutError');
    // toJSON omits `cause`, so serialization carries only name/message/endpoint
    expect(JSON.parse(JSON.stringify(err))).toEqual({
      name: 'KmsTimeoutError',
      message: (err as Error).message,
      endpoint: '/BeginRegistration',
    });
  });

  it('enforces the deadline while the BODY is being read: a never-ending stream aborts into KmsTimeoutError and cancels the body', async () => {
    let cancelled = false;
    // headers arrive, the first chunk is delivered, then the stream never ends
    const fetchFn = ((_url: unknown, _init?: RequestInit) =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"partial":'));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )) as typeof fetch;
    const client = createKmsCeremonyClient({ baseUrl: BASE, transport: 'trusted-server', fetch: fetchFn, timeoutMs: 50 });
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsTimeoutError);
    expect((err as KmsTimeoutError).endpoint).toBe('/BeginRegistration');
    expect(cancelled).toBe(true);
  });

  it('wraps a body read that rejects with a TypeError AFTER the signal fired into KmsTimeoutError', async () => {
    const fetchFn = ((_url: unknown, init?: RequestInit) =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"a":'));
              // error() makes the pending read() reject with a TypeError once the signal fires
              init?.signal?.addEventListener('abort', () => controller.error(new TypeError('terminated')));
            },
          }),
          { status: 200 }
        )
      )) as typeof fetch;
    const client = createKmsCeremonyClient({ baseUrl: BASE, transport: 'trusted-server', fetch: fetchFn, timeoutMs: 50 });
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsTimeoutError);
    expect((err as KmsTimeoutError).cause).toBeInstanceOf(TypeError);
  });

  it('wraps a body read that rejects with an AbortError mid-body into KmsTimeoutError', async () => {
    const fetchFn = ((_url: unknown, init?: RequestInit) =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"a":'));
              init?.signal?.addEventListener('abort', () => {
                const err = new Error('aborted');
                err.name = 'AbortError';
                controller.error(err);
              });
            },
          }),
          { status: 200 }
        )
      )) as typeof fetch;
    const client = createKmsCeremonyClient({ baseUrl: BASE, transport: 'trusted-server', fetch: fetchFn, timeoutMs: 50 });
    const err = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(err).toBeInstanceOf(KmsTimeoutError);
  });
});

describe('ceremony stream deadlines and decoding', () => {
  function mockController() {
    const controller = new AbortController();
    const spy = vi.spyOn(globalThis, 'AbortController').mockImplementationOnce(function () {
      spy.mockRestore();
      return controller;
    });
    return controller;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('bounds consecutive empty reads and cancels a live producer', async () => {
    const cancel = vi.fn();
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        // Keep the test finite even if the guard is removed.
        if (++pulls > 2100) c.close();
        else c.enqueue(new Uint8Array());
      },
      cancel,
    });
    const { client } = makeClient(() => new Response(stream));
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toThrow(/too many empty/);
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });

  it.each([
    [512, 0, false],
    [128, 8, false],
    [512, 8, true],
    [2048, 0, true],
  ] as const)('yields for %i one-byte reads with %i ms elapsed: %s', async (count, elapsed, expected) => {
    let now = 0;
    vi.stubGlobal('performance', { now: () => now });
    let timerRan = false;
    let reads = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        now = elapsed;
        if (reads++ < count) return c.enqueue(Uint8Array.of(32));
        c.enqueue(new TextEncoder().encode(JSON.stringify({ ChallengeId: 'ok', Options: registrationOptions })));
        c.close();
      },
    }, { highWaterMark: 0 });
    const { client } = makeClient(() => new Response(stream));
    const timer = setTimeout(() => { timerRan = true; }, 0);
    await client.beginRegistration({}, ORIGIN_CTX);
    clearTimeout(timer);
    expect(timerRan).toBe(expected);
  });

  it('does not dispatch when serialization consumes the deadline', async () => {
    let now = 0;
    vi.stubGlobal('performance', { now: () => now });
    const { client, calls } = makeClient(completeOk, { timeoutMs: 10 });
    const req = {
      ChallengeId: 'ch-1',
      Credential: REGISTRATION_CREDENTIAL,
      get Description() { now = 10; return 'late'; },
    };
    await expect(client.completeRegistration(req, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
    expect(calls).toHaveLength(0);
  });

  it('clears the request timer on success and failure', async () => {
    const schedule = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    for (const handler of [beginOk, () => new Response(null, { status: 500 })]) {
      const { client } = makeClient(handler, { timeoutMs: 12345 });
      const pending = client.beginRegistration({}, ORIGIN_CTX);
      const timer = schedule.mock.results.at(-1)?.value;
      await pending.catch(() => undefined);
      expect(clear).toHaveBeenCalledWith(timer);
    }
  });

  it('rejects expired headers before inspecting status even without timer dispatch', async () => {
    let now = 0;
    vi.stubGlobal('performance', { now: () => now });
    const cancel = vi.fn();
    const { client } = makeClient(() => {
      now = 10;
      return new Response(new ReadableStream({ cancel }), { status: 302 });
    }, { timeoutMs: 10 });
    const error = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(error).toBeInstanceOf(KmsTimeoutError);
    expect(error.cause).toMatchObject({ name: 'TimeoutError' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('retains a late rejection as the cause if the timer has not fired', async () => {
    const { signal } = mockController();
    let now = 0;
    vi.stubGlobal('performance', { now: () => now });
    const cause = new TypeError('terminated');
    const { client } = makeClient(async () => {
      now = 10;
      throw cause;
    }, { timeoutMs: 10 });
    const error = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(error).toBeInstanceOf(KmsTimeoutError);
    expect(error.cause).toBe(cause);
    expect(signal.aborted).toBe(false);
  });

  it('checks elapsed time before decoding a fulfilled read', async () => {
    let now = 0;
    vi.stubGlobal('performance', { now: () => now });
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        now = 10;
        c.enqueue(new Uint8Array(65537));
      },
    }, { highWaterMark: 0 });
    const { client } = makeClient(() => new Response(stream), { timeoutMs: 10 });
    const error = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(error).toBeInstanceOf(KmsTimeoutError);
    expect(error.cause).toMatchObject({ name: 'TimeoutError' });
    expect(stream.locked).toBe(false);
  });

  it('rejects valid JSON when abort closes a pending read at EOF', async () => {
    const { client } = makeClient(({ init }) => new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(JSON.stringify({ ChallengeId: 'ok', Options: registrationOptions })));
        init.signal!.addEventListener('abort', () => c.close());
      },
    })), { timeoutMs: 20 });
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
  });

  it('checks for abort after releasing the reader and before parsing', async () => {
    const controller = mockController();
    const release = ReadableStreamDefaultReader.prototype.releaseLock;
    vi.spyOn(ReadableStreamDefaultReader.prototype, 'releaseLock').mockImplementationOnce(function (
      this: ReadableStreamDefaultReader
    ) {
      release.call(this);
      controller.abort();
    });
    const { client } = makeClient(beginOk);
    const parse = vi.spyOn(JSON, 'parse');
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
    expect(parse.mock.calls.some(([text]) => text.includes('ch-1'))).toBe(false);
  });

  it('checks for abort during JSON processing before returning success', async () => {
    const controller = mockController();
    const { client } = makeClient(beginOk);
    const parse = JSON.parse;
    vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
      const result = parse(text, reviver);
      if (text.includes('ch-1')) controller.abort();
      return result;
    });
    const error = await client.beginRegistration({}, ORIGIN_CTX).catch((e) => e);
    expect(error).toBeInstanceOf(KmsTimeoutError);
    expect(error.cause).toBe(controller.signal.reason);
  });

  it('cancels a live late response once and handles rejected cancellation', async () => {
    let fulfill!: (response: Response) => void;
    const cancel = vi.fn(async () => { throw new Error('cleanup failed'); });
    const { client } = makeClient(() => new Promise<Response>((resolve) => { fulfill = resolve; }), { timeoutMs: 10 });
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
    fulfill(new Response(new ReadableStream({ cancel })));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('handles a synchronous abort inside fetch before subscription', async () => {
    const controller = mockController();
    const { client } = makeClient(() => {
      controller.abort();
      return new Promise<Response>(() => {});
    });
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
  }, 1000);

  it('times out when fetch ignores the signal before headers', async () => {
    const { client } = makeClient(() => new Promise<Response>(() => {}), { timeoutMs: 10 });
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
  }, 1000);

  it.each([
    [200, 0, KmsTimeoutError],
    [200, 65537, KmsHttpError],
    [500, 500, KmsHttpError],
    [500, 2000, KmsHttpError],
  ] as const)('does not await cancellation for status %i and %i bytes', async (status, size, expected) => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (size) controller.enqueue(new Uint8Array(size));
      },
      cancel,
    });
    const { client } = makeClient(() => new Response(stream, { status }), { timeoutMs: 10 });
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(expected);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  }, 1000);

  it('does not start an already-aborted read or leak late rejections', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const late = new TypeError('late');
      const controller = mockController();
      const stream = new ReadableStream<Uint8Array>({ start(c) { c.error(late); } });
      const response = new Response(stream);
      const acquire = stream.getReader.bind(stream);
      const read = vi.spyOn(ReadableStreamDefaultReader.prototype, 'read');
      Object.defineProperty(stream, 'getReader', { value() {
        const reader = acquire();
        controller.abort();
        return reader;
      } });
      const { client } = makeClient(() => response);
      await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
      expect(read).not.toHaveBeenCalled();
      expect(stream.locked).toBe(false);

      let rejectFetch!: (reason: unknown) => void;
      const stalled = makeClient(() => new Promise<Response>((_, reject) => { rejectFetch = reject; }), { timeoutMs: 10 });
      await expect(stalled.client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
      rejectFetch(late);

      let resolveFetch!: (response: Response) => void;
      const delayed = makeClient(() => new Promise<Response>((resolve) => { resolveFetch = resolve; }), { timeoutMs: 10 });
      await expect(delayed.client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsTimeoutError);
      resolveFetch(new Response(new ReadableStream({ start(c) { c.error(late); } })));
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(read).not.toHaveBeenCalled();

      const rejecting = new ReadableStream<Uint8Array>({
        start(c) { c.enqueue(new Uint8Array(65537)); },
        cancel() { return Promise.reject(late); },
      });
      const oversized = makeClient(() => new Response(rejecting));
      await expect(oversized.client.beginRegistration({}, ORIGIN_CTX)).rejects.toThrow(/response too large/);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  }, 1000);

  it('uses one abort listener for a fragmented request and removes it on completion', async () => {
    const { signal } = mockController();
    const add = vi.spyOn(signal, 'addEventListener');
    const bytes = new TextEncoder().encode(JSON.stringify({ ChallengeId: '🌐', Options: registrationOptions }));
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < 2048; i++) c.enqueue(new Uint8Array());
        c.enqueue(bytes.subarray(0, 1));
        for (let i = 0; i < 2048; i++) c.enqueue(new Uint8Array());
        for (const byte of bytes.subarray(1)) c.enqueue(Uint8Array.of(byte));
        c.close();
      },
    });
    const { client } = makeClient(() => new Response(stream));
    await expect(client.beginRegistration({}, ORIGIN_CTX)).resolves.toMatchObject({ ChallengeId: '🌐' });
    expect(add.mock.calls.filter(([type]) => type === 'abort')).toHaveLength(1);
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it.each([[200, 3], [500, 2000]])('limits bytes before decoding a giant chunk at status %i', async (status, expected) => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(3));
        c.enqueue(new Uint8Array(4 * 1024 * 1024));
        c.close();
      },
    });
    const { client } = makeClient(() => new Response(stream, { status }));
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toBeInstanceOf(KmsHttpError);
    expect(decode.mock.calls.reduce((total, [input]) => total + (input?.byteLength ?? 0), 0)).toBe(expected);
  });

  it('stops at the diagnostic byte limit even when the BOM consumes part of the budget', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode('\ufeff' + '🌐'.repeat(500))); },
      cancel,
    });
    const { client } = makeClient(() => new Response(stream, { status: 500 }), { timeoutMs: 50 });
    await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toMatchObject({ body: '🌐'.repeat(499) });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([200, 500])('keeps 500 complete code points in diagnostics at status %i', async (status) => {
    for (const prefix of ['x'.repeat(499) + '🌐', '🌐'.repeat(500)]) {
      const bytes = new TextEncoder().encode(prefix + 'tail');
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes.subarray(0, 501));
          c.enqueue(bytes.subarray(501, 1000));
          c.enqueue(bytes.subarray(1000));
          c.close();
        },
      });
      const { client } = makeClient(() => new Response(stream, { status }));
      await expect(client.beginRegistration({}, ORIGIN_CTX)).rejects.toMatchObject({ body: prefix });
    }
  });

  it('accepts exactly 64 KiB of success JSON', async () => {
    const body = JSON.stringify({ ChallengeId: '🌐', Options: registrationOptions });
    const size = new TextEncoder().encode(body).byteLength;
    const { client } = makeClient(() => new Response(' '.repeat(65536 - size) + body));
    await expect(client.beginRegistration({}, ORIGIN_CTX)).resolves.toMatchObject({ ChallengeId: '🌐' });
  });
});

describe('kms-ceremony-client.ts: no runtime import at all (#490 M5)', () => {
  it('every import statement is `import type`; there is no require() and no dynamic import()', () => {
    const src = readFileSync(new URL('../services/kms-ceremony-client.ts', import.meta.url), 'utf8');
    const importStatements = src.match(/^\s*import\s[^\n]*$/gm) ?? [];
    for (const stmt of importStatements) {
      expect(stmt.trimStart().startsWith('import type'), `runtime import found: ${stmt}`).toBe(true);
    }
    expect(/\brequire\s*\(/.test(src)).toBe(false);
    expect(/\bimport\s*\(/.test(src)).toBe(false);
  });
});
