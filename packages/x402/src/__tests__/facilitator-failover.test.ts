import { describe, it, expect, vi, afterEach } from 'vitest';
import { FacilitatorClient } from '../facilitator.js';
import type { PaymentPayload, PaymentRequirements } from '../types.js';

const U1 = 'https://dvt1.example.com/x402';
const U2 = 'https://dvt2.example.com/x402';

const requirements = {
    scheme: 'exact',
    network: 'eip155:11155111',
    asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    amount: '1000',
    payTo: '0x1111111111111111111111111111111111111111',
    maxTimeoutSeconds: 60,
    extra: { name: 'USDC', version: '2' },
} as PaymentRequirements;

const payload = {
    x402Version: 2,
    accepted: requirements,
    payload: {
        signature: '0x1234',
        authorization: {
            from: '0x2222222222222222222222222222222222222222',
            to: '0x1111111111111111111111111111111111111111',
            value: '1000',
            validAfter: '0',
            validBefore: '9999999999',
            nonce: '0x0000000000000000000000000000000000000000000000000000000000000001',
        },
    },
} as PaymentPayload;

const okVerify = () => new Response(JSON.stringify({ isValid: true }), { status: 200 });
const okSettle = () => new Response(JSON.stringify({ success: true, transaction: '0xabc' }), { status: 200 });
const okSupported = () =>
    new Response(JSON.stringify({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:11155111' }], extensions: [] }), { status: 200 });

function codedError(code: string, depth = 0): Error {
    let err: unknown = Object.assign(new Error(`connect failed: ${code}`), { code });
    for (let i = 0; i < depth; i++) err = new Error('fetch failed', { cause: err });
    return err as Error;
}

afterEach(() => {
    vi.unstubAllGlobals();
});


type Call = { url: string; init: RequestInit };
function stub(...answers: Array<Response | Error | (() => Response | Promise<Response>)>) {
    const calls: Call[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        const a = answers[calls.length - 1];
        if (a === undefined) throw new Error(`unexpected fetch #${calls.length}`);
        if (a instanceof Error) throw a;
        return typeof a === 'function' ? a() : a;
    });
    vi.stubGlobal('fetch', fetchMock);
    return { calls, fetchMock };
}
const status = (n: number, text = 'x') => new Response(text, { status: n });
const badJson = () => new Response('not json', { status: 200 });

describe('FacilitatorClient config', () => {
    it('refuses both url and urls, neither, and an empty urls', () => {
        expect(() => new FacilitatorClient({ url: U1, urls: [U2] } as any)).toThrow('not both');
        expect(() => new FacilitatorClient({} as any)).toThrow('provide either');
        expect(() => new FacilitatorClient({ urls: [] })).toThrow('at least one');
    });
    it('refuses a urls value that is not an array', () => {
        for (const urls of [{}, 42, { length: -1 }]) {
            expect(() => new FacilitatorClient({ urls } as any)).toThrow('FacilitatorConfig: urls must be an array');
        }
    });
    it('refuses a base URL with a query or fragment, a non-http(s) URL, and a malformed one', () => {
        expect(() => new FacilitatorClient({ url: `${U1}?route=settle` })).toThrow('url may not carry a query or fragment');
        expect(() => new FacilitatorClient({ urls: [U1, `${U2}#frag`] })).toThrow('urls[1] may not carry a query or fragment');
        expect(() => new FacilitatorClient({ url: `${U1}?` })).toThrow('query or fragment');
        expect(() => new FacilitatorClient({ url: 'ftp://dvt1.example.com/x402' })).toThrow('must be http(s)');
        expect(() => new FacilitatorClient({ url: 'https://user:pw@dvt1.example.com/x402' })).toThrow('may not embed credentials');
        expect(() => new FacilitatorClient({ url: `${U1} ` })).toThrow('without surrounding whitespace');
        expect(() => new FacilitatorClient({ urls: Array(1) as string[] })).toThrow('urls[0] must be a non-empty URL string');
        expect(() => new FacilitatorClient({ urls: [U1, , U2] as string[] })).toThrow('urls[1] must be');
    });
    it('a malformed URL error names the field, never the raw value (it may carry a token)', () => {
        const err = (() => { try { new FacilitatorClient({ urls: [U1, 'https://h.example:99999/x402?key=SECRET'] }); } catch (e) { return e as Error; } })();
        expect(err?.message).toBe('FacilitatorConfig: urls[1] is not a valid URL');
        expect(err?.message).not.toContain('SECRET');
    });
    it('the single url form sends to that url (trailing slash stripped)', async () => {
        const { calls } = stub(okVerify());
        await expect(new FacilitatorClient({ url: U1 + '/' }).verify(payload, requirements)).resolves.toEqual({ isValid: true });
        expect(calls.map((c) => c.url)).toEqual([`${U1}/verify`]);
    });
});

describe('FacilitatorClient /verify and /supported fail over in order', () => {
    it('verify: 503 → next URL', async () => {
        const { calls } = stub(status(503), okVerify());
        await expect(new FacilitatorClient({ urls: [U1, U2] }).verify(payload, requirements)).resolves.toEqual({ isValid: true });
        expect(calls.map((c) => c.url)).toEqual([`${U1}/verify`, `${U2}/verify`]);
    });
    it('verify: a thrown network error (with or without a code) → next URL', async () => {
        for (const err of [codedError('ECONNRESET', 1), new Error('no code')]) {
            const { calls } = stub(err, okVerify());
            await expect(new FacilitatorClient({ urls: [U1, U2] }).verify(payload, requirements)).resolves.toEqual({ isValid: true });
            expect(calls).toHaveLength(2);
        }
    });
    it('verify: a readable 200 with isValid false is returned as is and does not call the next URL', async () => {
        const answer = { isValid: false, invalidReason: 'insufficient_funds', payer: '0x2222222222222222222222222222222222222222' };
        const { calls } = stub(new Response(JSON.stringify(answer), { status: 200 }), okVerify());
        await expect(new FacilitatorClient({ urls: [U1, U2] }).verify(payload, requirements)).resolves.toEqual(answer);
        expect(calls.map((c) => c.url)).toEqual([`${U1}/verify`]);
    });
    it('verify: a 2xx with an unreadable body → next URL', async () => {
        const { calls } = stub(badJson(), okVerify());
        await expect(new FacilitatorClient({ urls: [U1, U2] }).verify(payload, requirements)).resolves.toEqual({ isValid: true });
        expect(calls).toHaveLength(2);
    });
    it('verify: a 4xx is final and keeps earlier attempts in the message', async () => {
        const { calls } = stub(status(503), status(400, 'bad payload'), okVerify());
        const err = await new FacilitatorClient({ urls: [U1, U2, U1] }).verify(payload, requirements).catch((e) => e);
        expect(calls).toHaveLength(2);
        expect(err.message).toBe('Facilitator /verify failed: 400 bad payload (dvt2.example.com; after dvt1.example.com: 503)');
        expect(err.cause).toEqual([{ host: 'dvt1.example.com', status: 503 }, { host: 'dvt2.example.com', status: 400 }]);
    });
    it('supported: 502 → next URL, as GET', async () => {
        const { calls } = stub(status(502), okSupported());
        await new FacilitatorClient({ urls: [U1, U2] }).supported();
        expect(calls.map((c) => [c.url, c.init.method])).toEqual([[`${U1}/supported`, 'GET'], [`${U2}/supported`, 'GET']]);
    });
    it('all URLs failing: a TypeError whose code is on cause (one level) names that code, not TypeError', async () => {
        const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), { code: 'ECONNREFUSED' });
        const e1 = new TypeError('fetch failed', { cause });
        stub(e1, status(500));
        const err = await new FacilitatorClient({ urls: [U1, U2] }).verify(payload, requirements).catch((e) => e);
        expect(err.message).toBe('Facilitator /verify failed: all 2 URLs failed: dvt1.example.com: ECONNREFUSED; dvt2.example.com: 500');
        expect(err.message).not.toContain('TypeError');
    });
    it('all URLs failing: one error listing every host, with the causes', async () => {
        const e1 = codedError('ECONNREFUSED');
        stub(e1, status(500));
        const err = await new FacilitatorClient({ urls: [U1, U2] }).verify(payload, requirements).catch((e) => e);
        expect(err.message).toBe('Facilitator /verify failed: all 2 URLs failed: dvt1.example.com: ECONNREFUSED; dvt2.example.com: 500');
        expect(err.cause).toEqual([{ host: 'dvt1.example.com', error: e1 }, { host: 'dvt2.example.com', status: 500 }]);
        expect(err.cause[0].error).toBe(e1);
    });
    it('a single url keeps its failure detail and the original error as cause', async () => {
        const e1 = codedError('ENOTFOUND');
        stub(e1);
        const err = await new FacilitatorClient({ url: U1 }).verify(payload, requirements).catch((e) => e);
        expect(err.message).toBe('Facilitator /verify failed: dvt1.example.com: ENOTFOUND');
        expect(err.cause).toEqual([{ host: 'dvt1.example.com', error: e1 }]);
    });
    it('a 5xx body is cancelled, not awaited, before moving on', async () => {
        let cancelled = false;
        // cancel() stays pending forever: awaiting it would hang the request, so this only passes if it is not awaited.
        const hanging = () => new Response(new ReadableStream({ cancel() { cancelled = true; return new Promise<void>(() => {}); } }), { status: 503 });
        stub(hanging, okVerify());
        await expect(new FacilitatorClient({ urls: [U1, U2] }).verify(payload, requirements)).resolves.toEqual({ isValid: true });
        expect(cancelled).toBe(true);
    });
});

describe('FacilitatorClient /settle: one SDK fetch call, to the first URL only, never failed over', () => {
    const expectOnce = async (answer: Response | Error, re: RegExp) => {
        const { calls } = stub(answer, okSettle());
        await expect(new FacilitatorClient({ urls: [U1, U2] }).settle(payload, requirements)).rejects.toThrow(re);
        expect(calls.map((c) => c.url)).toEqual([`${U1}/settle`]);
    };
    it.each([
        ['ECONNREFUSED (even a connect failure)', () => codedError('ECONNREFUSED', 1)],
        ['ENOTFOUND', () => codedError('ENOTFOUND')],
        ['ECONNRESET', () => codedError('ECONNRESET', 1)],
        ['AbortError', () => new DOMException('aborted', 'AbortError') as unknown as Error],
        ['a codeless error', () => new Error('fetch failed')],
    ])('a thrown %s is final and says the settle may be on chain', async (_n, mk) => {
        await expectOnce(mk(), /may already have been submitted by dvt1\.example\.com; check the chain/);
    });
    it.each([502, 503, 400])('HTTP %i is final', async (n) => {
        await expectOnce(status(n), new RegExp(`^Facilitator /settle failed: ${n} x — the settle may already`));
    });
    it('a 2xx with an unreadable body is final, names the host and keeps the warning', async () => {
        await expectOnce(badJson(), /200 with an unreadable body .*may already have been submitted by dvt1\.example\.com/);
    });
    it('a readable 200 with success false is returned as is, from the first URL only', async () => {
        const answer = { success: false, errorReason: 'invalid_signature', network: 'eip155:11155111' };
        const { calls } = stub(new Response(JSON.stringify(answer), { status: 200 }), okSettle());
        await expect(new FacilitatorClient({ urls: [U1, U2] }).settle(payload, requirements)).resolves.toEqual(answer);
        expect(calls.map((c) => c.url)).toEqual([`${U1}/settle`]);
    });
    it('success returns the first URL\'s answer', async () => {
        const { calls } = stub(okSettle());
        await expect(new FacilitatorClient({ urls: [U1, U2] }).settle(payload, requirements)).resolves.toEqual({ success: true, transaction: '0xabc' });
        expect(calls.map((c) => c.url)).toEqual([`${U1}/settle`]);
    });
});

describe('FacilitatorClient requests: redirects refused, headers per attempt', () => {
    it.each(['verify', 'settle', 'supported'] as const)('%s sends redirect: "error"', async (ep) => {
        const { calls } = stub(ep === 'settle' ? okSettle() : ep === 'verify' ? okVerify() : okSupported());
        const c = new FacilitatorClient({ url: U1 });
        await (ep === 'verify' ? c.verify(payload, requirements) : ep === 'settle' ? c.settle(payload, requirements) : c.supported());
        expect(calls[0].init.redirect).toBe('error');
    });
    it('each attempt gets its own headers from the hook, over the exact body', async () => {
        const { calls } = stub(status(503), okVerify());
        let n = 0;
        const bodies: string[] = [];
        const urls: string[] = [];
        const c = new FacilitatorClient({ urls: [U1, U2], createAuthHeaders: ({ body, url }) => { bodies.push(body); urls.push(String(url)); return { 'X-X402-Auth': `mac-${++n}` }; } });
        await c.verify(payload, requirements);
        expect(calls.map((x) => (x.init.headers as Record<string, string>)['X-X402-Auth'])).toEqual(['mac-1', 'mac-2']);
        expect(bodies).toEqual([calls[0].init.body, calls[1].init.body]);
        expect(urls).toEqual([`${U1}/verify`, `${U2}/verify`]); // the hook can pick a credential per destination
    });
    it.each(['verify', 'settle'] as const)('%s: a throwing auth hook propagates as is, with no fetch and no failover', async (ep) => {
        const { fetchMock } = stub(okVerify(), okVerify());
        const hookErr = Object.assign(new Error('hook broke'), { code: 'ECONNREFUSED' });
        const hook = vi.fn(() => { throw hookErr; });
        const c = new FacilitatorClient({ urls: [U1, U2], createAuthHeaders: hook });
        const err = await (ep === 'verify' ? c.verify(payload, requirements) : c.settle(payload, requirements)).catch((e) => e);
        expect(err).toBe(hookErr); // the same object, not a wrapped or re-created one
        expect(hook).toHaveBeenCalledTimes(1);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
