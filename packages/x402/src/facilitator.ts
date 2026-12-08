import type {
    PaymentPayload,
    PaymentRequirements,
    VerifyResponse,
    SettleResponse,
    FacilitatorSupported,
    FacilitatorConfig,
} from './types.js';

type Endpoint = 'verify' | 'settle' | 'supported';

function hostOf(url: string): string {
    try {
        return new URL(url).host;
    } catch {
        return url;
    }
}

/** A string `code` on an error-like value, or undefined. */
function stringCode(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null) return undefined;
    const code = (value as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
}

/**
 * Short detail for a thrown error: its string `code`, else `cause.code` one level down (Node's `fetch` throws
 * `TypeError: fetch failed` with the syscall code on `cause`), else its name or message.
 */
function describeError(err: unknown): string {
    const code = stringCode(err) ?? (typeof err === 'object' && err !== null ? stringCode((err as { cause?: unknown }).cause) : undefined);
    if (code !== undefined) return code;
    if (err instanceof Error) return err.name === 'Error' ? err.message : err.name;
    return String(err);
}

/**
 * A facilitator base URL, rebuilt from its parsed form: http(s), no credentials, no query, no fragment, no surrounding
 * whitespace, trailing slash stripped. The endpoint is appended to the path, so a query or fragment would swallow it.
 * Errors name the config field, never the raw value (it may carry a token).
 */
function normalizeBaseUrl(raw: unknown, field: string): string {
    if (typeof raw !== 'string' || raw === '' || raw !== raw.trim()) {
        throw new Error(`FacilitatorConfig: ${field} must be a non-empty URL string without surrounding whitespace`);
    }
    let u: URL;
    try {
        u = new URL(raw);
    } catch {
        throw new Error(`FacilitatorConfig: ${field} is not a valid URL`);
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`FacilitatorConfig: ${field} must be http(s)`);
    if (u.username !== '' || u.password !== '') throw new Error(`FacilitatorConfig: ${field} may not embed credentials`);
    if (u.search !== '' || u.hash !== '' || raw.includes('?') || raw.includes('#')) {
        throw new Error(`FacilitatorConfig: ${field} may not carry a query or fragment`);
    }
    return `${u.origin}${u.pathname.replace(/\/$/, '')}`;
}

/** One failed attempt, for the error's `cause`. */
export interface FacilitatorAttempt {
    host: string;
    status?: number;
    error?: unknown;
}

/** Drop an unread body without waiting for it (a slow error body must not hold up the next URL). */
function discardBody(resp: Response): void {
    resp.body?.cancel().catch(() => undefined);
}

/**
 * HTTP Facilitator Client — standard x402 v2 facilitator API.
 * Compatible with Coinbase hosted facilitator and self-hosted instances.
 *
 * Several base URLs may be given (`urls`). They are tried in the given order, starting from the first on every
 * request; there is no load-balancing.
 * - `/verify` and `/supported` move to the next URL on a network error, a 5xx, or a 2xx whose body cannot be read
 *   as JSON. A 4xx is final.
 * - `/settle` makes one `fetch` call, to the first URL only: the SDK never retries it and never sends it to another
 *   URL. A generic `fetch` cannot prove that a failed request never reached the node, and a settle that did reach it
 *   may already be on chain. (Inside that one call, undici replays the request once on HTTP 421; the SDK cannot see
 *   or stop that. The settlement nonce is single-use on-chain, so a replay cannot pay twice.) Retrying is the
 *   caller's decision, after checking the chain. A `/verify` that passes on `urls[1]` does not mean `/settle` will
 *   succeed: `/settle` goes to `urls[0]` only, so while `urls[0]` is down verify can pass and settle fail — do not
 *   release goods on verify alone.
 *
 * This client sets `redirect: 'error'` on its requests: a redirect can forward the signed payload, and possibly the
 * auth headers, to another origin before the SDK sees a response.
 *
 * The auth hook receives the full request `url`, so credentials can be chosen per destination; a hook that returns
 * the same credential for every call sends it to every configured URL that is contacted. An error thrown by the hook
 * propagates as is: no request is made for that attempt and no later URL is tried.
 *
 * Not validated (inherited): a 2xx body is returned as parsed JSON without checking its fields, so a malformed answer
 * such as `{}` ends read failover; and a body that never completes holds the call (no read deadline).
 *
 * Checking the chain after a failed settle: do NOT rely on `X402Client.checkNonce` for this. It passes the raw nonce
 * to actions bound to `superPaymasterAddress`, while the contract keys settlements by `keccak256(asset, from, nonce)`
 * on the X402Facilitator, so it can report "unused" for a settled payment (fix tracked in aastar-sdk#484 R2).
 *
 * Ref: coinbase/x402 HTTPFacilitatorClient pattern
 */
export class FacilitatorClient {
    private readonly urls: readonly string[];
    private readonly createAuthHeaders: FacilitatorConfig['createAuthHeaders'];

    constructor(config: FacilitatorConfig) {
        const { url, urls } = config as { url?: string; urls?: readonly string[] };
        if (url !== undefined && urls !== undefined) {
            throw new Error('FacilitatorConfig: pass either `url` or `urls`, not both');
        }
        if (url !== undefined) {
            this.urls = [normalizeBaseUrl(url, 'url')];
        } else if (urls !== undefined) {
            if (!Array.isArray(urls)) throw new Error('FacilitatorConfig: urls must be an array');
            if (urls.length === 0) throw new Error('FacilitatorConfig: `urls` must contain at least one URL');
            // An index loop, not map(): map() skips holes in a sparse array, which would leave `undefined` as a URL.
            const out: string[] = [];
            for (let i = 0; i < urls.length; i++) out.push(normalizeBaseUrl(urls[i], `urls[${i}]`));
            this.urls = out;
        } else {
            throw new Error('FacilitatorConfig: provide either `url` or `urls`');
        }
        this.createAuthHeaders = config.createAuthHeaders;
    }

    /** Headers for a request, signing the EXACT `body` bytes (so the §4 HMAC matches what's sent). */
    private async getHeaders(endpoint: Endpoint, body: string, url: string): Promise<Record<string, string>> {
        const base: Record<string, string> = { 'Content-Type': 'application/json' };
        if (!this.createAuthHeaders) return base;
        return { ...base, ...(await this.createAuthHeaders({ endpoint, body, url })) };
    }

    /**
     * A read-only request (`/verify`, `/supported`) over the URLs in order. Auth headers are created afresh per
     * attempt. When every URL fails, the error lists each attempt (host and status or error), and `cause` is the list
     * of attempts ({@link FacilitatorAttempt}), one per URL tried.
     */
    private async readOnly<T>(endpoint: 'verify' | 'supported', method: 'GET' | 'POST', body: string): Promise<T> {
        const failures: string[] = [];
        const attempts: FacilitatorAttempt[] = [];
        for (const baseUrl of this.urls) {
            const host = hostOf(baseUrl);
            const target = `${baseUrl}/${endpoint}`;
            const headers = await this.getHeaders(endpoint, body, target);
            let resp: Response;
            try {
                resp = await fetch(target, { method, headers, redirect: 'error', ...(method === 'POST' ? { body } : {}) });
            } catch (err) {
                failures.push(`${host}: ${describeError(err)}`);
                attempts.push({ host, error: err });
                continue;
            }
            if (resp.ok) {
                try {
                    return (await resp.json()) as T;
                } catch (err) {
                    failures.push(`${host}: ${resp.status} with an unreadable body (${describeError(err)})`);
                    attempts.push({ host, status: resp.status, error: err });
                    continue;
                }
            }
            if (resp.status >= 500) {
                discardBody(resp);
                failures.push(`${host}: ${resp.status}`);
                attempts.push({ host, status: resp.status });
                continue;
            }
            // A 4xx is final: no other URL is tried. The host and the earlier attempts are kept.
            const text = await resp.text().catch(() => '');
            attempts.push({ host, status: resp.status });
            const earlier = failures.length ? `; after ${failures.join('; ')}` : '';
            throw new Error(`Facilitator /${endpoint} failed: ${resp.status} ${text} (${host}${earlier})`, { cause: attempts });
        }
        const detail = this.urls.length === 1 ? failures[0] : `all ${this.urls.length} URLs failed: ${failures.join('; ')}`;
        throw new Error(`Facilitator /${endpoint} failed: ${detail}`, { cause: attempts });
    }

    /**
     * POST /verify — validate payment signature off-chain (~100ms).
     */
    async verify(
        paymentPayload: PaymentPayload,
        paymentRequirements: PaymentRequirements,
    ): Promise<VerifyResponse> {
        const body = JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements });
        return this.readOnly<VerifyResponse>('verify', 'POST', body);
    }

    /**
     * POST /settle — execute on-chain settlement (~2s on Base). One `fetch` call, to the first URL only (see the class
     * doc). A network error, a non-2xx status or an unreadable 2xx body throws an error that names the host and says
     * the settle may already be on chain. A readable answer, including `success: false`, is returned as is.
     */
    async settle(
        paymentPayload: PaymentPayload,
        paymentRequirements: PaymentRequirements,
    ): Promise<SettleResponse> {
        const body = JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements });
        const baseUrl = this.urls[0];
        const host = hostOf(baseUrl);
        const mayBeOnChain = `the settle may already have been submitted by ${host}; check the chain before retrying`;
        // The auth hook runs outside the network try: its error is the caller's and is thrown as is.
        const target = `${baseUrl}/settle`;
        const headers = await this.getHeaders('settle', body, target);
        let resp: Response;
        try {
            resp = await fetch(target, { method: 'POST', headers, redirect: 'error', body });
        } catch (err) {
            throw new Error(`Facilitator /settle failed: ${describeError(err)} — ${mayBeOnChain}`, { cause: err });
        }
        if (!resp.ok) {
            const text = await resp.text().catch(() => '');
            throw new Error(`Facilitator /settle failed: ${resp.status} ${text} — ${mayBeOnChain}`);
        }
        try {
            return (await resp.json()) as SettleResponse;
        } catch (err) {
            throw new Error(`Facilitator /settle failed: ${resp.status} with an unreadable body (${describeError(err)}) — ${mayBeOnChain}`, { cause: err });
        }
    }

    /**
     * GET /supported — query facilitator capabilities.
     */
    async supported(): Promise<FacilitatorSupported> {
        return this.readOnly<FacilitatorSupported>('supported', 'GET', '');
    }
}
