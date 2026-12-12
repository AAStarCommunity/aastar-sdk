/**
 * Fetch-based KMS ceremony client (#490, part A) — runs on Cloudflare Workers and in browsers.
 *
 * The existing KmsManager / KmsHttpClient stack is axios + node:crypto + viem, which
 * cannot run on Cloudflare Workers. This module is the Workers-safe replacement for
 * the three WebAuthn ceremony endpoints (`/BeginRegistration`, `/CompleteRegistration`,
 * `/BeginAuthentication`): plain `fetch`, `AbortController`, no `node:*`, no axios,
 * no viem. Its whole import closure is empty — it imports nothing at runtime (every import,
 * if any, must be `import type`).
 *
 * Hardening rules (all enforced before or around the single fetch call):
 *  - `baseUrl` must be https (plain http only for loopback) and is validated on the RAW
 *    string (no backslashes, whitespace, control characters, `@`, dot segments, empty port, or a scheme
 *    separator other than exactly `://`) before WHATWG normalization can repair it, then
 *    normalized once at construction; credentials, query and fragment are rejected.
 *  - `ctx.origin` is required on every call and must be a bare CANONICAL origin: the raw
 *    string must match `^(https?://)host[:port]/?$` with no control characters, and must
 *    equal `${url.protocol}//${url.host}` after parsing — uppercase hosts and explicit
 *    default ports are rejected; pass the canonical origin (e.g. `location.origin`).
 *    Browser windows and browser workers require the execution origin and leave the
 *    Origin header to fetch. Only trusted server runtimes (including Cloudflare Workers)
 *    can opt into forwarding with transport: 'trusted-server'.
 *  - AirAccount bundles /server and /kms-fetch independently. For instanceof, import
 *    the factory and error classes from the same entry and module format.
 *  - Every request uses `redirect: 'manual'`; any 3xx or `opaqueredirect` throws
 *    {@link KmsRedirectRefusedError} and is never followed, so the API key and the
 *    ceremony body reach only `baseUrl`. The reported redirect location is sanitized to
 *    scheme + host + path (query, fragment and userinfo stripped).
 *  - The response body is read through a reader with a hard cap: a success body over
 *    64 KiB throws `KmsHttpError` ("response too large"); a non-2xx body is read at most
 *    2000 bytes (500 Unicode code points) and then cancelled. One timeout covers
 *    both fetch and every body read: an abort mid-read cancels the body and throws
 *    {@link KmsTimeoutError}, even if the body stream ignores the signal or rejects
 *    with a non-abort error (e.g. TypeError) after the signal fired.
 *  - Non-2xx and non-JSON 2xx responses throw {@link KmsHttpError}; timeouts/aborts are
 *    wrapped in {@link KmsTimeoutError} with `cause` set.
 *  - Exception messages name the field only — no raw URL, origin, API key or response
 *    body text is ever interpolated into a message. `KmsHttpError.body` keeps the raw
 *    (truncated) body as a non-enumerable property. `toJSON()` on all error classes omits `body`,
 *    `location` and `cause`, so `JSON.stringify(err)` is safe to log.
 *
 * Types note: `typeof fetch` / `Response` / `AbortSignal` need the DOM or WebWorker lib
 * (standard for any fetch-based code); compile with `lib: ["ES2020", "WebWorker"]` (or DOM)
 * if your consumer targets an ES-only lib set.
 */

// ── JSON WebAuthn types ────────────────────────────────────────────
// Same structure as @simplewebauthn/browser 13.x, but declared locally with no DOM lib
// types, so this module stays Workers/browser-safe on its own. The unions are the finite
// SimpleWebAuthn unions (no open-ended `(string & {})` member) and the extension types
// mirror the interfaces without requiring a string index signature
// (see kms-ceremony-client.test-d.ts).

/** A base64url-encoded string (no padding), as used on the WebAuthn JSON wire format. */
export type Base64URLString = string;

export type AuthenticatorAttachment = 'platform' | 'cross-platform';
export type ResidentKeyRequirement = 'discouraged' | 'preferred' | 'required';
export type UserVerificationRequirement = 'discouraged' | 'preferred' | 'required';
export type AttestationConveyancePreference = 'none' | 'indirect' | 'direct' | 'enterprise';
export type PublicKeyCredentialTypeJSON = 'public-key';

/** Finite union matching @simplewebauthn/browser 13.x `AuthenticatorTransportFuture`. */
export type AuthenticatorTransportFuture =
  | 'usb'
  | 'nfc'
  | 'ble'
  | 'internal'
  | 'hybrid'
  | 'smart-card'
  | 'cable';

/** Matches @simplewebauthn/browser 13.x `PublicKeyCredentialHint`. */
export type PublicKeyCredentialHint = 'hybrid' | 'security-key' | 'client-device';

/** Matches @simplewebauthn/browser 13.x `AttestationFormat`. */
export type AttestationFormat =
  | 'fido-u2f'
  | 'packed'
  | 'android-safetynet'
  | 'android-key'
  | 'tpm'
  | 'apple'
  | 'none';

/**
 * Structural mirror of @simplewebauthn/browser 13.x `AuthenticationExtensionsClientInputs`.
 * Deliberately the matching interface (no index signature): interfaces have no implicit
 * index signature, so a target index signature would reject SimpleWebAuthn's interface
 * in the →ours direction, and `Record<string, unknown>` rejected it in the →theirs direction.
 */
export interface AuthenticationExtensionsClientInputsJSON {
  appid?: string;
  credProps?: boolean;
  hmacCreateSecret?: boolean;
  minPinLength?: boolean;
}

/** Matches @simplewebauthn/browser 13.x `CredentialPropertiesOutput`. */
export interface CredentialPropertiesOutputJSON {
  rk?: boolean;
}

/**
 * Structural mirror of @simplewebauthn/browser 13.x `AuthenticationExtensionsClientOutputs`
 * (see AuthenticationExtensionsClientInputsJSON for why this is the matching interface).
 */
export interface AuthenticationExtensionsClientOutputsJSON {
  appid?: boolean;
  credProps?: CredentialPropertiesOutputJSON;
  hmacCreateSecret?: boolean;
}

export interface PublicKeyCredentialDescriptorJSON {
  type: PublicKeyCredentialTypeJSON;
  id: Base64URLString;
  transports?: AuthenticatorTransportFuture[];
}

export interface AuthenticatorSelectionCriteriaJSON {
  authenticatorAttachment?: AuthenticatorAttachment;
  residentKey?: ResidentKeyRequirement;
  requireResidentKey?: boolean;
  userVerification?: UserVerificationRequirement;
}

export interface PublicKeyCredentialCreationOptionsJSON {
  rp: { id?: string; name: string };
  user: { id: Base64URLString; name: string; displayName: string };
  challenge: Base64URLString;
  pubKeyCredParams: Array<{ type: PublicKeyCredentialTypeJSON; alg: number }>;
  timeout?: number;
  excludeCredentials?: PublicKeyCredentialDescriptorJSON[];
  authenticatorSelection?: AuthenticatorSelectionCriteriaJSON;
  hints?: PublicKeyCredentialHint[];
  attestation?: AttestationConveyancePreference;
  attestationFormats?: AttestationFormat[];
  extensions?: AuthenticationExtensionsClientInputsJSON;
}

export interface PublicKeyCredentialRequestOptionsJSON {
  challenge: Base64URLString;
  timeout?: number;
  rpId?: string;
  allowCredentials?: PublicKeyCredentialDescriptorJSON[];
  userVerification?: UserVerificationRequirement;
  hints?: PublicKeyCredentialHint[];
  extensions?: AuthenticationExtensionsClientInputsJSON;
}

export interface RegistrationResponseJSON {
  id: Base64URLString;
  rawId: Base64URLString;
  response: {
    clientDataJSON: Base64URLString;
    attestationObject: Base64URLString;
    authenticatorData?: Base64URLString;
    transports?: AuthenticatorTransportFuture[];
    publicKeyAlgorithm?: number;
    publicKey?: Base64URLString;
  };
  type: PublicKeyCredentialTypeJSON;
  clientExtensionResults: AuthenticationExtensionsClientOutputsJSON;
  authenticatorAttachment?: AuthenticatorAttachment;
}

// ── Ceremony request / response wire types ─────────────────────────
// PascalCase fields match the KMS serde wire format. The response interfaces declare only
// the fields the SDK reads; unknown fields are kept on the returned object as-is.

export interface KmsCeremonyBeginRegistrationRequest {
  Description?: string;
  UserName?: string;
  UserDisplayName?: string;
}

export interface KmsCeremonyBeginRegistrationResponse {
  ChallengeId: string;
  Options: PublicKeyCredentialCreationOptionsJSON;
}

export interface KmsCeremonyCompleteRegistrationRequest {
  ChallengeId: string;
  Credential: RegistrationResponseJSON;
  Description?: string;
}

export interface KmsCeremonyCompleteRegistrationResponse {
  KeyId: string;
  CredentialId: string;
  Status: string;
}

export interface KmsCeremonyBeginAuthenticationRequest {
  Address?: string;
  KeyId?: string;
}

export interface KmsCeremonyBeginAuthenticationResponse {
  ChallengeId: string;
  Options: PublicKeyCredentialRequestOptionsJSON;
}

export interface KmsCeremonyCallContext {
  /**
   * Bare canonical origin of the calling app (e.g. `https://passport.aastar.io`).
   * Sent as `Origin` with the trusted-server transport. By default it must match the execution origin
   * and the header is left to the browser. On a trusted server, supply only a page
   * origin verified by your application's origin policy. Syntax checks cannot authorize it.
   */
  origin: string;
}

// ── Errors ─────────────────────────────────────────────────────────
// Messages name the endpoint/field only — never a raw URL, origin, API key or body.
// toJSON() omits the sensitive properties so JSON.stringify(err) is safe to log.

/** A 3xx / opaqueredirect was refused; the redirect target is never fetched. */
export class KmsRedirectRefusedError extends Error {
  readonly status: number;
  readonly endpoint: string;
  /** Redirect target sanitized to scheme + host + path (query, fragment, userinfo stripped). */
  declare readonly location: string | null;

  constructor(status: number, endpoint: string, location: string | null) {
    super(`KMS ${endpoint} answered with a redirect (status ${status}) — refusing to follow it`);
    this.name = 'KmsRedirectRefusedError';
    this.status = status;
    this.endpoint = endpoint;
    Object.defineProperty(this, 'location', { value: sanitizeLocation(location) });
  }

  toJSON(): Record<string, unknown> {
    // `location` is omitted from serialization; it stays available as a property.
    return { name: this.name, message: this.message, status: this.status, endpoint: this.endpoint };
  }
}

/** A non-2xx response, a non-JSON 2xx body, an oversized body, or a response missing required fields. */
export class KmsHttpError extends Error {
  readonly status: number;
  readonly endpoint: string;
  /** Raw response body, cut to 500 Unicode code points. */
  declare readonly body: string;

  constructor(status: number, endpoint: string, body: string, message?: string) {
    super(message ?? `KMS ${endpoint} failed with status ${status}`);
    this.name = 'KmsHttpError';
    this.status = status;
    this.endpoint = endpoint;
    Object.defineProperty(this, 'body', { value: diagnosticPrefix(body) });
  }

  toJSON(): Record<string, unknown> {
    // `body` is omitted from serialization; it stays available as a property.
    return { name: this.name, message: this.message, status: this.status, endpoint: this.endpoint };
  }
}

/** The fetch timed out or was aborted; the original error is on `cause`. */
export class KmsTimeoutError extends Error {
  readonly endpoint: string;
  declare readonly cause: unknown;

  constructor(endpoint: string, cause: unknown) {
    super(`KMS ${endpoint} request timed out or was aborted`);
    this.name = 'KmsTimeoutError';
    this.endpoint = endpoint;
    Object.defineProperty(this, 'cause', { value: cause });
    // Node displays Error.cause even when it is non-enumerable.
    Object.defineProperty(this, Symbol.for('nodejs.util.inspect.custom'), { value: this.toJSON });
  }

  toJSON(): Record<string, unknown> {
    // `cause` is omitted from serialization; it stays available as a property.
    return { name: this.name, message: this.message, endpoint: this.endpoint };
  }
}

// ── URL helpers ────────────────────────────────────────────────────

const MAX_BODY_CHARS = 500;

function diagnosticPrefix(body: string): string {
  // At most two UTF-16 code units per code point, even for a large invalid 2xx body.
  return Array.from(body.slice(0, MAX_BODY_CHARS * 2)).slice(0, MAX_BODY_CHARS).join('');
}

/** A 500-character UTF-8 body is at most 2000 bytes; error bodies are capped at that. */
const MAX_ERROR_BODY_BYTES = MAX_BODY_CHARS * 4;
/** Success (ceremony JSON) bodies are capped at 64 KiB. */
const MAX_SUCCESS_BODY_BYTES = 64 * 1024;

/** Unicode C0 and C1 controls (including DEL) — checked on raw strings before WHATWG normalization. */
const CONTROL_CHARS = /[\x00-\x1f\x7f-\x9f]/;
/** Raw origin shape: scheme://host[:port] with an optional single trailing "/". */
const ORIGIN_RAW_RE = /^(https:\/\/|http:\/\/)[^\/?#@\\\s]+\/?$/;

/** Loopback hosts where plain http is allowed: localhost, 127.0.0.0/8, ::1. */
function isLoopbackHost(hostname: string): boolean {
  if (hostname === 'localhost') return true;
  if (hostname === '[::1]' || hostname === '::1') return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!m) return false;
  return Number(m[1]) <= 255 && Number(m[2]) <= 255 && Number(m[3]) <= 255;
}

function assertNoCredentialsQueryFragment(url: URL, what: string, raw: string): void {
  // The raw string too: an empty query or fragment ("https://h?") parses to "" but is still not a bare URL.
  if (raw.includes('?') || raw.includes('#')) {
    throw new TypeError(`${what} must not contain a query string or fragment`);
  }
  if (url.username || url.password) {
    throw new TypeError(`${what} must not embed credentials`);
  }
  if (url.search) {
    throw new TypeError(`${what} must not contain a query string`);
  }
  if (url.hash) {
    throw new TypeError(`${what} must not contain a fragment`);
  }
}

/**
 * Keep only scheme, host and path of a redirect `location` header. Query, fragment and
 * userinfo are stripped, so a reflected credential or query token never lands in an error.
 */
function sanitizeLocation(location: string | null): string | null {
  if (!location || CONTROL_CHARS.test(location) || /[\s\\]/.test(location)) return null;
  // Reject ambiguous separators and non-HTTP schemes before URL can repair them.
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(location);
  if (absolute && !/^https?:\/\/[^/?#]/i.test(location)) return null;
  if (/^\/\/(?:[/?#]|$)/.test(location)) return null;
  try {
    const url = new URL(location, 'https://kms.invalid/');
    if (absolute) return url.origin + url.pathname;
    if (location.startsWith('//')) return '//' + url.host + url.pathname;
    return url.pathname;
  } catch {
    return null;
  }
}

/**
 * Validate and normalize a baseUrl on the RAW string first — `new URL()` repairs malformed
 * input (`https:app.test`, `https:////h`, backslashes, empty ports…) before validation could
 * see it, so the raw syntax is checked before WHATWG normalization: no backslashes,
 * whitespace, control characters or `@`; the scheme must be followed by exactly `://`;
 * the authority must not have an empty port (`host:` with no digits). Then: https, or http
 * for a loopback host; no credentials, query or fragment; trailing slashes stripped.
 * Returns the stored base (no trailing slash).
 */
function normalizeBaseUrl(baseUrl: string): string {
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new TypeError('baseUrl must be a non-empty string');
  }
  if (CONTROL_CHARS.test(baseUrl) || /[\s\\@]/.test(baseUrl)) {
    throw new TypeError('baseUrl must not contain whitespace, control characters, backslashes or "@"');
  }
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^\/?#]+)/.exec(baseUrl);
  if (!schemeMatch) {
    throw new TypeError('baseUrl must have a scheme, exactly two slashes and a non-empty authority');
  }
  // Reject every dot segment WHATWG would remove from the configured prefix.
  if (/\/(?:\.|%2e){1,2}(?:\/|$)/i.test(baseUrl.slice(schemeMatch[0].length))) {
    throw new TypeError('baseUrl must not contain dot segments');
  }
  // Empty port: a ":" outside IPv6 brackets that is not followed by a digit.
  const authorityNoBrackets = schemeMatch[2].replace(/\[[^\]]*\]/g, '');
  if (/:(?!\d)/.test(authorityNoBrackets)) {
    throw new TypeError('baseUrl must not have an empty port');
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new TypeError('baseUrl is not a valid URL');
  }
  assertNoCredentialsQueryFragment(url, 'baseUrl', baseUrl);
  if (url.protocol === 'https:') {
    // any host is fine
  } else if (url.protocol === 'http:' && isLoopbackHost(url.hostname)) {
    // plain http allowed only for loopback
  } else {
    throw new TypeError('baseUrl must be https (plain http only for localhost/127.0.0.0/8/::1)');
  }
  // Rebuilt from the parsed URL, so what was validated is what requests use.
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

/**
 * Validate a bare CANONICAL origin: the raw string must match ORIGIN_RAW_RE (no control
 * characters, no path beyond an optional "/", no credentials/query/fragment) AND must equal
 * `${url.protocol}//${url.host}` after parsing — so uppercase hosts and explicit default
 * ports are rejected too; pass the canonical origin (e.g. `location.origin`). Throws
 * before any fetch when malformed.
 */
function normalizeOrigin(origin: string): string {
  if (typeof origin !== 'string' || origin.trim() === '') {
    throw new TypeError('ctx.origin must be a non-empty string');
  }
  if (CONTROL_CHARS.test(origin) || !ORIGIN_RAW_RE.test(origin)) {
    throw new TypeError(
      'ctx.origin must be a canonical origin (scheme://host[:port], optional single trailing "/") — pass the canonical origin (e.g. location.origin)'
    );
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new TypeError('ctx.origin is not a valid URL');
  }
  assertNoCredentialsQueryFragment(url, 'ctx.origin', origin);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    throw new TypeError('ctx.origin must be an https origin (http only for loopback)');
  }
  if (url.pathname !== '' && url.pathname !== '/') {
    throw new TypeError('ctx.origin must be a bare origin with no path');
  }
  // WHATWG normalization must not have changed the host: reject uppercase hosts and
  // explicit default ports by requiring the raw string to equal the parsed origin.
  if (origin.replace(/\/$/, '') !== `${url.protocol}//${url.host}`) {
    throw new TypeError('ctx.origin must be the canonical origin — pass url.origin (lowercase host, no explicit default port)');
  }
  return `${url.protocol}//${url.host}`;
}

// Transport choice is explicit. Worker globals, DOM shims and user agents say
// nothing about whether the supplied fetch can set Origin.
function browserOrigin(supplied: string): Record<string, string> {
  const g = globalThis as {
    origin?: string;
    location?: { origin?: string };
    self?: { origin?: string; location?: { origin?: string } };
  };
  // A sandboxed frame can have an opaque origin despite its HTTPS location.
  const actual = g.origin ?? g.self?.origin ?? g.location?.origin ?? g.self?.location?.origin;
  if (supplied !== actual) {
    throw new TypeError('ctx.origin must equal the browser execution origin (location.origin)');
  }
  return {};
}

function forwardOrigin(_supplied: string, origin: string): Record<string, string> {
  return { origin };
}

// ── Client ─────────────────────────────────────────────────────────

export interface KmsCeremonyClientOptions {
  /** KMS base URL, e.g. `https://kms.aastar.io`. https; plain http only for loopback. */
  baseUrl: string;
  /** Defaults to `globalThis.fetch` (bound). Tests and Workers inject their own. */
  fetch?: typeof fetch;
  /**
   * Defaults to 'browser', including for injected fetch. Select 'trusted-server'
   * only with a server fetch that can set Origin (e.g. Node or Cloudflare Workers).
   * Set it directly on the options object. Never let untrusted input select the transport.
   */
  transport?: 'browser' | 'trusted-server';
  /** Sent as `x-api-key` to baseUrl only — redirects are never followed. Must be visible ASCII. */
  apiKey?: string;
  /** Per-request timeout in ms. Default 15000. Integer from 1 to 2147483647. */
  timeoutMs?: number;
}

export interface KmsCeremonyClient {
  beginRegistration(
    req: KmsCeremonyBeginRegistrationRequest,
    ctx: KmsCeremonyCallContext
  ): Promise<KmsCeremonyBeginRegistrationResponse>;
  completeRegistration(
    req: KmsCeremonyCompleteRegistrationRequest,
    ctx: KmsCeremonyCallContext
  ): Promise<KmsCeremonyCompleteRegistrationResponse>;
  beginAuthentication(
    req: KmsCeremonyBeginAuthenticationRequest,
    ctx: KmsCeremonyCallContext
  ): Promise<KmsCeremonyBeginAuthenticationResponse>;
}

function requireString(
  endpoint: string,
  status: number,
  body: string,
  obj: Record<string, unknown>,
  field: string
): void {
  if (typeof obj[field] !== 'string') {
    throw new KmsHttpError(status, endpoint, body);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireOptions(
  endpoint: '/BeginRegistration' | '/BeginAuthentication',
  status: number,
  body: string,
  options: unknown
): void {
  if (!isObject(options) || typeof options.challenge !== 'string') {
    throw new KmsHttpError(status, endpoint, body);
  }
  if (endpoint === '/BeginAuthentication') return;

  const { rp, user, pubKeyCredParams } = options;
  if (
    !isObject(rp) || typeof rp.name !== 'string' ||
    !isObject(user) || typeof user.id !== 'string' ||
    typeof user.name !== 'string' || typeof user.displayName !== 'string' ||
    !Array.isArray(pubKeyCredParams) ||
    !pubKeyCredParams.every((param) =>
      isObject(param) && param.type === 'public-key' && typeof param.alg === 'number'
    )
  ) {
    throw new KmsHttpError(status, endpoint, body);
  }
}

function isAbortError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError';
}

// Only one operation is pending at a time. Reusing a pending promise with
// Promise.race per chunk would retain every completed read until the timeout.
function requestDeadline(timeoutMs: number) {
  const expires = performance.now() + timeoutMs;
  const controller = new AbortController();
  const { signal } = controller;
  // Unlike AbortSignal.timeout, this keeps Node alive even if fetch has no active handles.
  const timer = setTimeout(() => controller.abort(new DOMException('Deadline exceeded', 'TimeoutError')), timeoutMs);
  const elapsed = () => performance.now() >= expires;
  function check(): void {
    if (signal.aborted) throw signal.reason;
    if (elapsed()) throw new DOMException('Deadline exceeded', 'TimeoutError');
  }

  let rejectPending: (reason: unknown) => void;
  const abort = () => {
    // Let an underlying read that failed on this abort supply its original cause.
    const reject = rejectPending;
    queueMicrotask(() => reject(signal.reason));
  };
  return {
    signal,
    check,
    elapsed,
    wait<T>(start: () => Promise<T>, discard?: (value: T) => void): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        check();
        const first = !rejectPending;
        rejectPending = reject;
        // A transport can fulfill after the abort race has already rejected.
        start().then((value) => {
          if (discard && signal.aborted) {
            discard(value);
            reject(signal.reason);
          } else {
            resolve(value);
          }
        }, reject);
        if (first) {
          signal.addEventListener('abort', abort, { once: true });
          if (signal.aborted) abort();
        }
      });
    },
    dispose() {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    },
  };
}

function cancelResponse(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

const MAX_EMPTY_READS = 2048;
const YIELD_CHECK_INTERVAL = 256;
const MAX_READS_PER_TASK = 2048;
const YIELD_AFTER_MS = 8;

async function readBodyCapped(
  res: Response,
  deadline: ReturnType<typeof requestDeadline>,
  endpoint: string,
  isError: boolean
): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let remaining = isError ? MAX_ERROR_BODY_BYTES : MAX_SUCCESS_BODY_BYTES;
  let points = 0;
  let text = '';
  let done = false;
  let emptyReads = 0;
  let reads = 0;
  let lastYield = performance.now();
  try {
    for (;;) {
      // Bound the work even on runtimes whose clock stands still between I/O events.
      if (reads === MAX_READS_PER_TASK ||
          (reads && reads % YIELD_CHECK_INTERVAL === 0 && performance.now() - lastYield >= YIELD_AFTER_MS)) {
        await deadline.wait(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
        lastYield = performance.now();
        reads = 0;
      }
      reads++;
      // wait checks the deadline before starting the next read, including after a yield.
      const chunk = await deadline.wait(() => reader.read());
      deadline.check();
      if (chunk.done) {
        done = true;
        break;
      }
      const value = chunk.value;
      if (value.byteLength === 0) {
        if (++emptyReads > MAX_EMPTY_READS) {
          throw new KmsHttpError(res.status, endpoint, '', `KMS ${endpoint} too many empty response chunks`);
        }
        continue;
      }
      emptyReads = 0;
      if (!isError && value.byteLength > remaining) {
        throw new KmsHttpError(res.status, endpoint, '',
          `KMS ${endpoint} response too large (over ${MAX_SUCCESS_BODY_BYTES} bytes)`);
      }
      const bytes = value.subarray(0, remaining);
      remaining -= bytes.byteLength;
      const decoded = decoder.decode(bytes, { stream: true });
      text += decoded;
      if (isError) {
        points += Array.from(decoded).length;
        if (remaining === 0 || points >= MAX_BODY_CHARS) break;
      }
    }
    // At the byte cap the next code point may be incomplete. Only flush at EOF.
    return done ? text + decoder.decode() : text;
  } finally {
    // A tee branch can wait forever for its sibling. Never await cleanup or
    // allow its rejection to replace the original read error.
    if (!done) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function createKmsCeremonyClient(opts: KmsCeremonyClientOptions): KmsCeremonyClient {
  if (!opts || typeof opts !== 'object') {
    throw new TypeError('createKmsCeremonyClient: opts is required');
  }
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const timeoutMs = opts.timeoutMs ?? 15_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new TypeError('timeoutMs must be an integer from 1 to 2147483647 milliseconds');
  }
  const apiKey = opts.apiKey;
  if (apiKey !== undefined) {
    // Header values must be visible ASCII; validated without echoing the value.
    if (typeof apiKey !== 'string' || !/^[\x21-\x7e]+$/.test(apiKey)) {
      throw new TypeError('apiKey must be a non-empty visible-ASCII string (no control characters or spaces)');
    }
  }
  // Bind so a Workers `fetch` is never called with the wrong `this`.
  const resolvedFetch: typeof fetch | undefined =
    opts.fetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
  if (!resolvedFetch) {
    throw new TypeError('createKmsCeremonyClient: no fetch available — pass opts.fetch');
  }
  const fetchFn = resolvedFetch;
  const trusted = Object.prototype.hasOwnProperty.call(opts, 'transport') && opts.transport === 'trusted-server';
  const originHeaders = trusted ? forwardOrigin : browserOrigin;

  async function post<T>(
    endpoint: string,
    req: unknown,
    ctx: KmsCeremonyCallContext,
    validate: (obj: Record<string, unknown>, status: number, body: string) => void
  ): Promise<T> {
    const supplied = ctx?.origin;
    const origin = normalizeOrigin(supplied);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
      ...originHeaders(supplied, origin),
    };
    if (apiKey !== undefined) {
      headers['x-api-key'] = apiKey;
    }

    const deadline = requestDeadline(timeoutMs);
    const { signal } = deadline;
    try {
      // Serialization can exhaust the budget before the abort timer gets a turn.
      const body = JSON.stringify(req);
      const res = await deadline.wait(() => fetchFn(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal,
      }), cancelResponse);
      try {
        deadline.check();
      } catch (error) {
        cancelResponse(res);
        throw error;
      }
      if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') {
        cancelResponse(res);
        throw new KmsRedirectRefusedError(res.status, endpoint, res.headers.get('location'));
      }
      const isError = res.status < 200 || res.status >= 300;
      const text = await readBodyCapped(res, deadline, endpoint, isError);
      deadline.check();
      if (isError) throw new KmsHttpError(res.status, endpoint, text);

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new KmsHttpError(res.status, endpoint, text);
      }
      if (!isObject(parsed)) {
        throw new KmsHttpError(res.status, endpoint, text);
      }
      validate(parsed, res.status, text);
      deadline.check();
      // The parsed object is returned as-is: unknown fields are kept, not stripped.
      return parsed as T;
    } catch (err) {
      if (signal.aborted || deadline.elapsed() || isAbortError(err)) throw new KmsTimeoutError(endpoint, err);
      throw err;
    } finally {
      deadline.dispose();
    }
  }

  return {
    beginRegistration: (req, ctx) =>
      post<KmsCeremonyBeginRegistrationResponse>('/BeginRegistration', req, ctx, (obj, status, body) => {
        requireString('/BeginRegistration', status, body, obj, 'ChallengeId');
        requireOptions('/BeginRegistration', status, body, obj.Options);
      }),
    completeRegistration: (req, ctx) =>
      post<KmsCeremonyCompleteRegistrationResponse>('/CompleteRegistration', req, ctx, (obj, status, body) => {
        requireString('/CompleteRegistration', status, body, obj, 'KeyId');
        requireString('/CompleteRegistration', status, body, obj, 'CredentialId');
        requireString('/CompleteRegistration', status, body, obj, 'Status');
      }),
    beginAuthentication: (req, ctx) =>
      post<KmsCeremonyBeginAuthenticationResponse>('/BeginAuthentication', req, ctx, (obj, status, body) => {
        requireString('/BeginAuthentication', status, body, obj, 'ChallengeId');
        requireOptions('/BeginAuthentication', status, body, obj.Options);
      }),
  };
}
