# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### `@aastar/airaccount`: injectable PreparedCreateStore for two-phase passkey create (#490, part B)

- Pass `{ preparedCreateStore }` as the last `AccountManager` argument to share prepared creates across Workers isolates. The default store stays in memory.
- The server entry point exports `PreparedCreateStore`, `createInMemoryPreparedCreateStore`, `encodePreparedCreate` and `decodePreparedCreate`. The versioned JSON codec preserves nested bigints and enumerable account record fields.
- Prepare requests a 300-second TTL. Submit checks the entry’s age even if the store still returns it.
- Submit deletes the ID before sending, so a failed send requires a fresh prepare. KV get-then-delete is not atomic, so two concurrent submits of one createId can both be attempted. The factory nonce makes the second deploy revert.
- Create IDs use Web Crypto’s `randomUUID` with a dynamically imported Node fallback.
- Both inline create and prepare compare the local digest with the factory’s `hashCreateAccount` before signing or starting a ceremony (#494).

### `@aastar/sdk/kms-fetch` adds a fetch-based KMS ceremony client for Workers (#490, part A)

- `createKmsCeremonyClient({ baseUrl, transport?, fetch?, apiKey?, timeoutMs? })` exposes `beginRegistration`, `completeRegistration` and `beginAuthentication`. It uses native or injected fetch and leaves `KmsManager` unchanged. The JSON types interoperate with SimpleWebAuthn 13.x. Include DOM or WebWorker types for fetch.
- Every request validates `ctx.origin` as a canonical HTTPS origin, allowing HTTP on loopback. The default `'browser'` transport requires an exact match with the execution origin and lets fetch set the header. Missing and opaque origins fail closed. **On Node, Cloudflare Workers and other trusted servers**, set `transport: 'trusted-server'` directly on the options object to forward Origin. Inherited values are ignored. Use this only when the transport controls the header and your page-origin policy has verified and authorized `ctx.origin`.
- Both begin methods require a string challenge. Registration also checks the required relying party and user fields and each public key credential parameter. A malformed success response throws `KmsHttpError` naming the endpoint. Unknown fields are preserved.
- The client checks the raw base URL before parsing. It requires HTTPS except on loopback and rejects empty authorities or ports, extra scheme slashes, whitespace, C0 and C1 controls, DEL, backslashes, `@`, queries, fragments and literal or percent-encoded dot segments.
- Requests use manual redirects even with an API key. A 300–399 or opaque redirect throws `KmsRedirectRefusedError`. The diagnostic location strips userinfo, query and fragment and drops malformed targets. Error messages omit credentials. Treat the non-enumerable `body`, `location` and `cause` properties as sensitive.
- One deadline covers serialization, fetch, body reads and response validation. The client checks it after serialization before dispatch. A per-request timer keeps Node alive through timeout even if an injected fetch stalls. `timeoutMs` accepts integers from 1 through 2,147,483,647 and defaults to 15,000.
- The reader checks elapsed time and aborts on every read. Every 256 reads it yields if 8 ms have elapsed, with a maximum of 2,048 reads between yields. More than 2,048 consecutive empty chunks throw `KmsHttpError`. Late responses are cancelled without waiting for cleanup. Success bodies are capped at 64 KiB before decoding. Diagnostics decode at most 2,000 bytes of error responses and keep up to 500 Unicode code points.
- AirAccount keeps its bundles independent, preserving entry-local passkey defaults. For `instanceof`, import the factory and errors from **the same AirAccount entry and module format**. An error from `/server` fails `instanceof` against the corresponding `/kms-fetch` constructor and vice versa.
- The SDK ships standalone declarations for ESM and CommonJS, including legacy resolution via `typesVersions`. Tests compile isolated WebWorker consumers, check both source files and exercise the public factory and bundled dependency graph through both `import` and `require`. AirAccount inlines the Core types it exposes, avoiding TypeScript 5.3 import attributes in published declarations.
- On TypeScript 5.7.2, strict Node16 fixtures exercise all seven AirAccount entries. One fixture uses a test-only `abitype` bridge. The unmodified compilation separately tracks known `viem` and `ox` diagnostics for their CommonJS imports of ESM `abitype` and fails on any other diagnostic.

## [0.46.0-rc.3] - 2026-12-12
**SDK Code Integrity Hash**: `ad653edaf17574efafbe3e742d99792ea5025a35965e773df00272ba8baf2853`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

Pre-release, published under the npm `rc` dist-tag only; `latest` stays at 0.45.0. The author decided (2026-12-12) to cut it
now because the fix below has been on `main` since #395 but no installable version carried it.

**Why now (aastar-sdk#494):** `@aastar/sdk@0.45.0` encodes 8 `InitConfig` fields in `configHashFromInitConfig`, while
the AirAccount factories encode 10, including `tier1Limit` and `tier2Limit` from airaccount-contract #161. As a result,
every relay-mode KMS `createAccount` built with 0.45.0 reverts with `InvalidOwnerSignature`. `main` fixed this in #395.
Verified read-only on Sepolia: `getConfigHash` and `hashCreateAccount` match the SDK's local digest, for three
`approvedAlgIds` sets, on both the v0.33.0 factory `0x2A5cf40c…` and the old 0.31.0 factory `0x25C1E9F9…`.

Also since 0.46.0-rc.2 (100 commits, #385–#489; details in the sections below):
- AirAccount canonical on Sepolia is the v0.33.0 stack (#332 was already in rc.2; listed here because 0.45.0 still has
  the old one).
- SuperPaymaster 5.5.0 cutover tooling:
  - pins schema v2, pin-fill, read-back gate;
  - the `sepolia-rc8` and `op-sepolia-rc8` coexisting stacks;
  - the live E2E runner with its keystore-only signer.
  Nothing switches a chain-level default to 5.5.0 yet.
- OP Mainnet (chain 10):
  - the release hold is lifted;
  - an approved live signer is added;
  - scripts refuse zero contract addresses (#488);
  - the address book no longer names the sunset SuperPaymaster 3.2.2: its SP-owned keys are zero until 5.5.0 is
    pinned (#489). Chain-10 callers must pass addresses explicitly for now.
- `@aastar/x402`:
  - EIP-712 domains are read from the chain ("USD Coin" on OP Mainnet);
  - facilitator URL failover for reads, with `/settle` sent once (#485, #487).
- Gasless sends from repo scripts on non-test chains need a per-UserOp cost ceiling (#471).
- Guardian audit API (#449–#451).


- The codec reads bigints from the holder object, so a host's `BigInt.prototype.toJSON` (common on servers that return `PreparedPasskeyCreate` as JSON) does not turn them into strings.

### OP Mainnet (chain 10): the address book no longer names the sunset SuperPaymaster 3.2.2

Merge after the PR that makes the scripts refuse a zero contract address. That PR covers
`collect_paymaster_baselines`, `l4-gasless-op-mainnet` and `fund_aa_account`; zeroing the book before it would expose
them.

- `packages/core/src/addresses.ts`: the 15 SP-owned keys of `CANONICAL_ADDRESSES[10]` are now the zero address:
  registry, gToken, staking, sbt, reputationSystem, superPaymaster, paymasterFactory, paymasterV4, paymasterV4Impl,
  aPNTsPaymasterV4, xPNTsFactory, blsAggregator, blsValidator, dvtValidator, aPNTs.
  - `entryPoint`, `priceFeed` and `simpleAccountFactory` are unchanged.
  - A block comment above the `10: {` block records the 2026-11-29 sunset, the 5.5.0 pin-fill path and the planned
    `op-mainnet-rc8` coexisting entry. It also records the 3.2.2 contract `0xA2c9A6e95f19f5D2a364CBCbB5f0b32B1B4d140E`
    (deployed without a proxy; for history reads only).
- `config.op-mainnet.json`: the same keys are zeroed, so `check:addresses` keeps passing.
- `SP550_RETIRED_STACK_ADDRESSES[10]` keeps the 14 retired 3.2.2 addresses.
  - `sp550ForbiddenStackAddresses` adds them to the shipped book's non-zero SP-owned entries. It is the one definition
    used by both the pin-overlap check and the cutover gate's getter scan.
  - As a result, a coexisting stack on chain 10 is still refused if it reuses or points at a 3.2.2 contract. Before
    this, both checks read the forbidden set from the book alone, and zeroing would have emptied it.
- Chain-10 clients now get zero SP addresses until 5.5.0 is deployed, read back from two RPCs and pinned by
  `scripts/sp550-pin-fill.ts --write --network op-mainnet`.
  - Clients built by the `@aastar/sdk` factories refuse a write whose destination is zero (`zeroDestinationGuard`).
    Actions that sign are refused before signing; `sendRawTransaction` is refused before broadcast.
  - Not covered: reads, encoded fields such as `paymasterAndData` or an approve spender, and clients built outside
    those factories. These are FU-137.
  - What the 5.5.0 switch must change together is FU-138.
- Tests:
  - Every non-external chain-10 key is zero, and no former 3.2.2 value remains in the book or in the config.
  - A coexisting stack's overlaid book is identical before and after this change. This is checked with
    `sp550OverlayBook`, using the real `op-sepolia-rc8` pins, and again with `absent` emptied.
  - The retired set is forbidden on chain 10, and other chains' forbidden sets are unchanged.
  - `pin-fill`'s `switchBook`, run on the real `addresses.ts`, replaces the zeroed chain-10 entries in place with a
    5.5.0 set. It leaves the external entries and the other chains untouched.
- Breaking for callers: code that relied on the chain-10 defaults must pass the contract addresses explicitly for now,
  for example the sunset 3.2.2 contract for history reads. Once 5.5.0 is pinned, the book is filled again line by line.

### Scripts refuse a zero contract address before they send or select anything (OP Mainnet prep)

A zero entry in a contracts config means "not deployed". The chain-10 address book is about to zero the sunset SP 3.2.2
stack, and these paths would have treated zero as a real contract.

- `packages/analytics/scripts/collect_paymaster_baselines.ts` refuses a zero EntryPoint or paymaster before any RPC.
  As a paymaster topic, zero would have selected unsponsored operations as sponsored. The `--enrich-receipt-gas` mode
  uses neither address and is unaffected.
- `scripts/l4-gasless-op-mainnet.ts` checks the contracts its discovery and its UserOps use at runner entry
  (`assertContractsDeployed`, new in `tests/regression/config.ts`). This happens before the output file, the gas wait,
  keystore decryption, any account lookup, deployment or UserOp. A failed run now exits non-zero; before, the error was
  logged and the run exited 0.
- `scripts/fund_aa_account.ts` reads GTOKEN, APNTS, SBT and REGISTRY from `CANONICAL_ADDRESSES[10]` through
  `requireDeployedAddress` instead of hardcoding them, so a zero entry refuses.
- Tests: `scripts/op-mainnet-zero-guards.test.ts`. It covers the collector (zero refused before any output, and the
  enrichment mode not blocked), the guard ordering and the failing exit status in the runner, and `assertContractsDeployed`.

### `@aastar/x402`: follow-ups from the #485 review

- Tests: a readable `/verify` 200 with `isValid: false` is returned as that object and does not call the next URL; a readable `/settle` 200 with `success: false` is returned as that object from `urls[0]` only.
- The constructor throws `FacilitatorConfig: urls must be an array` when `urls` is given and is not an array.
- A thrown error with no string `code` is described by `cause.code` one level down, so a Node `TypeError: fetch failed` (`cause.code = 'ECONNREFUSED'`) shows up as `ECONNREFUSED` in the all-failed message.
- A `/verify` that passes on `urls[1]` does not mean `/settle` will succeed: `/settle` goes to `urls[0]` only, so while `urls[0]` is down verify can pass and settle fail. Do not release goods on verify alone. The `urls` docs also note that an unreadable 2xx fails over. The exclusive union means `interface X extends FacilitatorConfig` no longer compiles; use a type intersection instead.

### `@aastar/x402`: facilitator URL failover for reads; one `/settle` call, never failed over (#484 R6, R4)

- `FacilitatorConfig` takes exactly one of `url` or `urls` (an ordered list).
  - The type rejects both or neither, and the constructor also checks this at runtime.
  - An empty `urls` throws.
  - A base URL must be http(s), with no embedded credentials, no query, no fragment and no surrounding whitespace.
    The endpoint is appended to the path, so a query would swallow it and send the request to the base route.
  - Every position of `urls` is checked, including the holes of a sparse array.
  - The stored URL is rebuilt from its parsed form.
  - Errors name the field (`url`, `urls[i]`), never its value.
  - Code that read `config.url` as a definite `string` must now narrow it.
- `/verify` and `/supported` try the URLs in order; they are not load-balanced.
  - Moves to the next URL on: a network error, a 5xx, or a 2xx whose body cannot be read. An unread 5xx body is
    cancelled without being awaited.
  - A 4xx is final. Its message names the host and the earlier attempts.
  - When every URL fails, the message lists each host.
  - Every error the read path itself raises carries `cause`, the list of attempts (`FacilitatorAttempt`: host,
    status and/or error). An auth-hook error is the exception: it propagates as is.
  - Not validated (inherited): a 2xx body is returned as parsed JSON without checking its fields, so `{}` ends read
    failover. A body that never completes holds the call, because there is no read deadline.
- `/settle` makes one `fetch` call, to the first URL only. The SDK never retries it and never sends it to another URL.
  - Why: a generic `fetch` cannot prove that a failed request never reached the node (Codex: redirects, and error
    codes say nothing about which hop failed). A settle that reached the node may already be on chain.
  - A network error, a non-2xx status, or an unreadable 2xx body throws an error that names the host and says to check
    the chain before retrying. The network and body errors carry the original exception as `cause`.
  - `X402Client.checkNonce` cannot be used for that check yet. It passes the raw nonce to the SuperPaymaster-bound
    actions, while the contract keys settlements by `keccak256(asset, from, nonce)` on the X402Facilitator. A `false`
    from it does not mean the payment is unsettled. Its JSDoc now says so; the fix is #484 R2.
  - A readable answer, including `success: false`, is returned as is.
- Requests and auth:
  - `FacilitatorClient` sets `redirect: 'error'`, so a redirect cannot carry the signed payload or the auth headers to
    another origin.
  - Auth headers are built afresh for each attempt.
  - The auth hook now also receives the request `url`, so credentials can be chosen per destination. A hook that
    returns one credential for every call sends it to each configured URL that is contacted.
  - An auth-hook error propagates as the same object. No request is made for that attempt, and no later URL is tried.
- Known limit: inside one `fetch` call, undici replays the request once on HTTP 421. This was already true before
  this change, and the SDK cannot see it or stop it. The settlement nonce is single-use on-chain, so a replayed settle
  cannot pay twice; it can still cost a second submission attempt.
- The comment on `DEFAULT_X402_FACILITATORS` claimed "load-balanced + fail over on 5xx", which was never implemented.
  It now describes the real behaviour. Pass `urls: getX402FacilitatorUrls(chainId)` to get read failover.
- Tests:
  - The `/settle` and `/verify` bodies carry `extra.name` / `extra.version` from the asset's on-chain domain ("USD Coin"
    / "2" for OP Mainnet USDC), even when the server's requirements say "USDC".
  - A second domain, sent through both HTTP methods, shows the values are not hardcoded.
- `X402Client` JSDoc tells integrators not to hand-build envelopes.

### `sp550-live-e2e`: an approved live signer for OP Mainnet (chain 10)

- `SP550_LIVE_APPROVED_SIGNERS[10]` = `0x8f4bE1bAf8AF775d3c033C10FCd2918019E0DdBA`, the author's new deployer, named by
  the author on 2026-11-29 for the op-mainnet-rc8 paper cells. Until now a live run on chain 10 refused with "no approved
  signer for chain 10". The Sepolia / OP Sepolia owner `0x51Ac…b8A3` is not approved on chain 10 (asserted).
- The row is chain-wide: it approves this EOA for every chain-10 deployment the resolver accepts (today only
  `op-mainnet`), not for one entry.
- This adds one signer EOA and no deployment pins, and lifts no hold: the gate still refuses chain 10 until it has
  complete pins and no release hold applies.

### SP 5.5.0: the OP Mainnet (chain 10) release hold is lifted

- `SP550_RELEASE_HOLDS` is now empty. Its only entry held chain 10 because OP Mainnet SuperPaymaster-3.2.2 still had an
  EntryPoint deposit and stake; the author sunset 3.2.2 and withdrew its deposit on 2026-11-29. The hold mechanism is
  unchanged and still tested with an injected hold.
- This pins nothing: `SP550_FRESH_DEPLOY_PINS[10]` stays empty, so a caller that validates the committed chain-10 5.5.0
  pins still fails closed. The published `CANONICAL_ADDRESSES[10]` is unchanged and still names the 3.2.2 stack, as
  before this change.
- `requireSp550UpgradePins` (and its alias `requireSp550CutoverPins`) now refuses a chain that `SP550_NETWORKS`
  registers only as a fresh deploy (OP Mainnet, OP Sepolia). The chain-10 hold used to be what stopped caller-supplied
  upgrade-format pins for OP Mainnet; neither chain has an in-place upgrade. A chain with no entry keeps the
  field-level rules alone.

### `op-sepolia-rc8` pins: the rc.8 rehearsal stack on OP Sepolia is pinned

- `SP550_COEXIST_PINS['op-sepolia-rc8']` now holds SP's read-back of the OP Sepolia DeployLive (SP 99a38d8d, read-back
  block 51714812). It is hand-written from the `sp550-pin-fill` preview, verbatim, under DSR's one-time ruling; `--write`
  stays refused. The source was SP's `pins.op-sepolia-rc8.v2.json` (sha256 `3c8b50e0…db65`), and the gate passed on two
  providers at finalized block 51718521. `sp550AddressSet('op-sepolia-rc8')` now resolves;
  `CANONICAL_ADDRESSES[11155420]` and `sepolia-rc8` (still empty) are unchanged.
- The three Lows from #477: FU-136 also removes the 11155420 signer row; the quiet-period rule is written out where the
  signer table names it (defined in SP's DEPLOYLIVE_HANDOFF, not here); direct assertions for the pins check, the rc.8
  scan ABIs and `allowRc`.

### `sp550-live-e2e`: optional `feePolicy`, `skipS3b` for OP networks, and each op's charged price from its receipt

- `feePolicy` (`{ priorityFeePercentile, feeHistoryBlocks }`, optional) is passed as is to PaymasterClient's
  `options.feePolicy` for S1, S1r and S3b. Omitted, the submit options are exactly as before (asserted). No floor, no
  retry. The `op-sepolia-rc8` config uses p75 / 20 blocks, the SP planner's rule (DSR 2026-11-21). C12
  (`createEndUserClient().executeGasless`) takes no fee policy and keeps the SDK default (p50 / 10); its row says so.
- `skipS3b` (`{ reason }`, a non-empty reason required; refused outside OP Mainnet / OP Sepolia): S3b, its setup op included, is not sent and is reported
  `NOT RUN (skipS3b: <reason>)`, never as a pass. Omitted, S3b runs as before. DSR ruled (B) for OP networks: the SP
  allowance floor (250 aPNTs) is about 6,000 default-fee ops away there; the numbers, labelled as a calculation, are in
  `docs/onchain-evidence/op-sepolia-s3b-renewal-reachability.md`.
- Every sponsored op and C12 now records what it was charged per gas, `min(maxFee, baseFee + priority)` at its inclusion
  block (read by the receipt's block hash; a missing block or base fee fails the run), and the run fails unless
  `UserOperationEvent.actualGasCost == actualGasUsed × that price`.

### SP 5.5.0 gate: X402Facilitator and GTokenAuthorization are held to the 3.x xPNTsFactory (`xPNTsFactoryV1`)

- A fresh stack keeps two factories (SP `D5-deploy-migration.md` §1, `DeployLive.s.sol:467/479`): SuperPaymaster uses
  `xPNTsFactoryV2` (the book's `xPNTsFactory`), while the 3.x factory is bound into GTokenAuthorization's `factory` and
  X402Facilitator's `XPNTS_FACTORY`. The gate held the facilitator to the V2 factory,
  which a correct rc.8 deploy fails (the op-sepolia-rc8 preview, DSR 2026-11-21: expectation wrong, not the deploy).
- New pin `xPNTsFactoryV1` (top level, with `codehashes.xPNTsFactoryV1`): required for every fresh network
  (`sepolia-rc8`, `op-sepolia-rc8`, `op-sepolia`, `op-mainnet`), not accepted in an upgrade manifest. The gate checks
  `X402Facilitator.XPNTS_FACTORY()`, `GTokenAuthorization.factory()`, its `REGISTRY()` and `SUPERPAYMASTER()`, its codehash,
  and scans its address getters; it may not share an address with the V2 factory.
- Scope note (DSR 2026-11-21): X402 direct payment is treated as not enabled in 5.5.0. Its asset whitelist is
  `XPNTS_FACTORY.isXPNTs(asset)`, i.e. tokens issued by the 3.x factory, and a production DeployLive issues none (aPNTs is
  APNTsCapped, deployed directly, `DeployLive.s.sol:214-216`); on OP Sepolia the 3.x factory's `getDeployedCount()` is 0
  and `isXPNTs(aPNTs)` is false. A community's V2 xPNTs is not on it either. The path needs both a token issued through
  the 3.x factory and an approved facilitator before it can be used. The EIP-3009 `settleX402Payment` path was not
  checked.
- SP's read-back names this contract `contracts.xPNTsFactory`; the comparator and the `--write` cross-check map the pin
  to that key (`TOP_LEVEL_CONTRACT_KEYS`).

### `op-sepolia-rc8`: the rc.8 rehearsal moves to OP Sepolia, next to its existing stack

- New SP 5.5.0 network `op-sepolia-rc8` (chain 11155420, `fresh`, `coexist: true`, `allowRc: true`), the same way
  `sepolia-rc8` sits on Sepolia (DSR 2026-11-21). Its pins live in `SP550_COEXIST_PINS['op-sepolia-rc8']`, empty until
  the post-deploy read-back, so every consumer fails closed. It never enters `CANONICAL_ADDRESSES`: OP Sepolia's default
  book, and every caller of it, is unchanged.
- It reads the same rc.8 contracts as `sepolia-rc8`: the rc.8 release-version table and the rc.8 Registry and
  GTokenAuthorization ABIs (no BLSValidator). It reuses none of the shipped OP Sepolia stack's SP-owned addresses.
- The live E2E's approved-signer table lists chain 11155420 with the same single signer as Sepolia.
- `sepolia-rc8` is unchanged (pins still empty).
- **Behaviour change:** `requireSp550FreshDeployPins(11155420)` now throws "chain 11155420 has no chain-keyed fresh
  SP 5.5.0 stack", because the chain hosts a coexisting stack, instead of naming the empty pins. Both refuse. A
  chain-keyed OP Sepolia release needs this entry removed first (FU-136).

### The ERC-8004 agent registries are optional in a fresh 5.5.0 pin set

- `agentIdentityRegistry`, `agentReputationRegistry` and `agentValidationRegistry` move from `sp` to `sp-optional` in
  `SP550_ADDRESS_OWNER`. The Sepolia rc.8 release deploys none of them (DeployLive `ENABLE_AGENT_REGISTRIES=0`, SP wired
  to zero), so before this a complete pin set for `sepolia-rc8` could not be written and the gate failed it.
- A pin set must still name each one or declare it in `absent`. Declared absent, the gate holds `SP.agentIdentityRegistry()`
  and `SP.agentReputationRegistry()` to the zero address. Pinned, the check is unchanged. SP 5.5.x has no
  `agentValidationRegistry` getter, so that key's absence is accounted for only by the pins.
- The DeployLive fork rehearsal treats a zero registry as not deployed instead of missing.

### A sponsored op can commit to an exchange-rate ceiling; the live runner commits the plan's rate

- `PaymasterClient.submitGaslessUserOperation` / `estimateUserOperationGas*` and `createEndUserClient().executeGasless`
  take an optional `maxRate`. It is written into the maxRate word of both the estimated and the signed op's
  paymasterAndData, and SuperPaymaster rejects the op at validation if `token.exchangeRate() > maxRate`
  (SuperPaymaster.sol 324-336 @ rc.8), so the rate is enforced on chain, after signing too. Unset: type(uint256).max,
  no rate commitment, and the bytes are exactly as before.
- `scripts/sp550-live-e2e.ts` passes the plan's exchangeRate as `maxRate` for S1, S1r, S3b and C12
  (`maxRateFromPlan`); a plan without a usable exchangeRate refuses the run. The off-chain check at the key stays.
### SP's DeployLive read-back tooling data, vendored with its provenance (Part B1)

- `packages/core/src/sp550-tooling/`: SP's readback policy, artifacts, non-contracts and providers, the runtime and
  creation pins for chains 10 / 11155111 / 31337, the external deps, the 22-key release table and the spec. Each is the
  git blob at SP main 12b5ef80 (the merge of #657), byte for byte. The contracts stay pinned to tag v5.5.0-rc.8
  (5a150f6a).
- `sp550Tooling.ts` (core, browser-safe): the pins, the agreed policy `rule` text, and structural checks. The release
  key → config key map is derived from `readback-artifacts.json`, not written by hand, and a test holds it equal to the
  mapping SP stated. A key that maps nowhere must be listed absent with a reason (GToken).
- `pnpm run check:sp550-tooling` (`--strict` needs an SP checkout):
  - offline: the blob ids, the spec sha256, the three chains' runtime and creation pins byte-identical, and
    `creationPinsSha256`;
  - upstream: the tag still resolves to the contracts commit, and `contracts/src` / `foundry.toml` are the same tree /
    blob at both pins, so the two pins are about the same contracts.
- Nothing reads a chain yet, and the pin-fill `--write` stays refused (`SP550_WIRING_ALLOWLIST_ENFORCED` unchanged);
  that unlocks only in B4.

### No UserOperation from a repo script on a real-money chain without a per-UserOp cost ceiling

- The chain is the one the endpoints REPORT, not a network name or a constant in the script, and only an explicit
  allow-list (anvil 31337, Sepolia, OP Sepolia) counts as free: an unknown chain counts as real money.
  `tests/regression/userop-chain-gate.ts` (no side effects on import): `reportedChainId` asks the RPC and the bundler
  for `eth_chainId` and refuses a mismatch; `resolveUserOpCostCap` reads `--max-userop-cost-wei <wei>` or
  `AASTAR_MAX_USEROP_COST_WEI` (no default) and requires it outside the test chains; `refuseMainnetUserOps` refuses
  any non-test chain; `verifiedTestChainEndpoints` asks every fail-over RPC at startup (refusing a non-test or
  disagreeing one, or none answering) and `testChainHttp` — viem's `http`, used for every RPC client of these scripts
  — verifies its endpoint before serving its first request, so an endpoint that was down at startup rejoins the
  fail-over order, in the configured order, once it answers, and one on another chain never serves a request.
  `eth_chainId` has a 15 s timeout.
- `loadGaslessNetworkConfig(network)` (async, tests/regression/config.ts): loads `.env.<network>` first, checks the
  reported chain against the network, then resolves the ceiling; a script that picks its own bundler checks THAT one.
  `assertGaslessNetworkConfig` repeats the checks at the top of the two exported runners that take a config, so a
  hand-built `{ ...loadNetworkConfig('op-mainnet'), maxUserOpCostWei: undefined }` is refused there too. The 15 scripts / tests / examples that send through
  the SDK use it and pass `maxUserOpCostWei: config.maxUserOpCostWei` on every send call; the two for-iri examples do
  the same through their own `gaslessCostCapFromEnv`.
- The ~30 scripts that sign or submit UserOperations by hand (raw `eth_sendUserOperation`, `handleOps`, hashes from the
  EntryPoint, `UserOpScenarioBuilder`) cannot hold an op to a ceiling, so they now call `refuseMainnetUserOps` before
  anything else. `l4-alchemy-controlled-op-mainnet.ts`, which does run on OP Mainnet, instead checks the chain is 10,
  requires the ceiling, and runs `guardUserOpSignature` before its one signature.
- `UserClient.executeGasless` and `UserLifecycle.executeGaslessTx` (@aastar/enduser) forward `maxUserOpCostWei` and
  `beforeSignUserOp` to the signing site; they used to drop them.
- `pnpm run check:gasless-cost-cap` (CI hard gate) parses every script with the TypeScript compiler: any file that
  references a UserOp primitive, or imports a local module that does, must reach every hand-signing use only after an awaited
  chain gate (earlier in the same function, at every call site of a local helper; exported functions, default
  exports and class methods need their own), or send only through the SDK with the ceiling in every call's options
  argument (resolved lexically to a `const` from the loader, never written to afterwards), or guard each signature
  with a resolved ceiling, or be a reviewed exception with its reason (an entry that stops sending fails). It also fails on any gasless / submit-named function in `packages/*/src` that is in neither the
  send-API list nor the reviewed non-sender list. Smart-account clients count as senders (permissionless and `@aastar/dapp` imports, viem `to…SmartAccount` /
  `getUserOperationHash`); `.mjs` / `.cjs` and `packages/*/tests`, `packages/*/examples` are scanned; and every send-API
  call in `packages/*/src` must forward `maxUserOpCostWei` (`TrafficGenerator` used to drop it). The AirAccount server
  send paths are outside it (FU-130), `UserOpScenarioBuilder` in the library still signs unguarded (FU-131), and moving
  the "ceiling required off the test chains" default into the SDK itself is for the author to decide (FU-132).

### A cost ceiling on every UserOperation the SDK signs (the missing upper bound at the signing boundary)

- Until now nothing bounded what the SDK signed: gas limits were the bundler's estimate × 1.5 with no clamp, and fees
  next base fee × 2 + priority with no ceiling, so a live key would sign an arbitrarily expensive UserOp (paid from
  the operator's deposit and the user's xPNTs). New options on `PaymasterClient.submitGaslessUserOperation` and
  `createEndUserClient().executeGasless`:
  - `maxUserOpCostWei`: refuse, **before signing**, an op whose (preVerificationGas + verificationGasLimit +
    callGasLimit + paymasterVerificationGasLimit + paymasterPostOpGasLimit) × maxFeePerGas exceeds it
    (`UserOpCostCapError`); default off, so existing callers are unchanged.
  - `beforeSignUserOp(op)`: sees the exact op about to be signed — before EVERY signature, retries included — and
    refuses it by throwing.
- `superPaymasterLock()`: SuperPaymaster 5.5.0's reservation and the X the token locks, in the contract's integer
  rounding (SuperPaymaster.sol:339-344, xPNTsTokenV2.sol:214); shared test vector with SP's planner.
- `scripts/sp550-live-e2e.ts`: `opMaxCostWei` is required and always on; live runs require SP's frozen plan
  (`taskPlan`, by sha256): `opMaxCostWei` must equal `shared.sdkLive.maxCostPerOpWei`, and before each signature the
  op's X lock **at the plan's priceCap** must be ≤ the plan's Xmax_sdk. **That bound holds iff, at validation,
  cachedPrice ≤ priceCap, and aPNTsPriceUSD, protocolFeeBPS, the validation buffer and exchangeRate are the values the
  plan recorded** (a lower aPNTsPriceUSD raises the lock; all five are checked inside the signer at the block of the
  last wiring re-check, and the head may be at most 1 block past it when the key is used). The plan is required in
  fork mode too (the rehearsal runs the same checks; only the live clearance is live-only). Signing also needs today's price
  within the plan's headroom: cachedPrice × 10000 ≤ priceCap × (10000 − priceHeadroomBPS), in integers (required plan
  field, 0..9999). A price that crosses priceCap after signing is a funding residual, not a safety one (FU-129). The signer signs only a hash the check approved; a live run needs the plan's status to be exactly
  `"cleared"` and this checkout to contain its `sdkCostCapCommit`; the plan's operator / X must be this run's and the
  account one of `shared.extraEndUsers`; the task token may not be the operator's xPNTs.
- `SuperPaymasterClient.submitGaslessTransaction` forwards `maxUserOpCostWei` / `beforeSignUserOp`. The library
  ceiling stays opt-in for existing callers (DSR); the live runner always sets it.
- Live runner: SP's plan is parsed losslessly (integers above 2^53 as BigInt; a lossy parse is refused) and the cap
  must be the digit string in the plan's bytes; the pricing check runs AT the key, at the block of the last wiring
  re-check (a price update between the hook and the signature cannot slip through), and a signature without that
  re-check is refused.
- Doc fix: `onGasDecided` reports after signing (it always did).

### SP 5.5.0 live E2E for the paper cells (S1, S1r, S3b, C12) on the coexisting rc.8 stack (#434)

- `scripts/sp550-live-e2e.ts` selects its stack by network (`sp550PinsFor`; `--network sepolia-rc8` reads the
  coexisting entry) and takes every address it signs, sends or encodes through `requireDeployedAddress`.
- Preconditions are checked, never performed: ENDUSER role, SBT, xPNTs and task-token (T) balances, renewalMode,
  `operators(operator).minTxInterval == expectMinTxInterval` (required; the paper cells use 60), ETH on the user's EOA
  (C12 sends its own handleOps), and the account the SDK derives == `config.account`. A live run refuses a public
  anvil / hardhat test key as its signer (a second line; the approved table is the guarantee).
- Every row records the gas decision (five limits with their source, coefficients, fees and their source), the
  actualGasUsed and the efficiency actual / sum of limits (the bundler 0.4 check); a bundler rejection is recorded with
  its reason and the gas decision. `frozenGas` (all five, for a data collection) is asserted to be used verbatim.
- S1r: a second op straight after S1, inside minTxInterval, must be refused as not yet valid (-32503) with one send and
  one signature (the SDK neither waits nor retries). C12: `createEndUserClient().executeGasless`, self-bundled handleOps
  from the user's EOA; asserted success, sender = the EOA, one signature, xPNTs charged.
- C12's `executeGasless` gas policy: see the `executeGasless` entry below (#467).
- Daybreak #468: a live signer must be in the committed approved table (`scripts/sp550-live-approved-signers.ts`, by
  chain id); C12's handleOps transaction is checked field by field before the key signs it (`c12Caps` required);
  `SP.gasParams()` is in the signing snapshot, held to the required `expectGasParams` release tuple (replaces
  `expectMinPostOpGas`) and re-read in each inclusion block; no configured URL reaches the output; the fork source
  is taken and unset before any child runs (the read-back reads it on stdin; anvil's `--fork-url` argv is FU-127); S1r names any signed op before it can stop.
- Fork mode for the joint rehearsal: `gate.deployLiveConfig` (fork only) holds a DeployLive config's addresses to fork
  checks (anvil client on the network's chain id, code at every address, SuperPaymaster's wiring) instead of the
  read-back gate, and `taskPlan` (SP's three-arm plan, pinned by sha256) supplies T and must match the run's chain,
  SuperPaymaster and call bytes.

### Pin writing refused until the getter allow-list exists; the zero-destination guard covers the Sync and signing actions

- `scripts/sp550-pin-fill.ts --write` refuses (exit 2, before anything is read) on every network while
  `SP550_WIRING_EXPECTED` (the FU-124 getter allow-list) is empty — `sp550WiringAllowListReady()`. The ordering rule
  "FU-124 before any write" (DSR 2026-11-19) is a code check, not a document. Preview without `--write` still works.
- `zeroDestinationGuard` also refuses `writeContractSync`, `sendTransactionSync`, `sendCallsSync`, `signTransaction`,
  `prepareTransactionRequest` and `fillTransaction` to the zero address before signing (clestons on #465). A contract
  write carrying an own `to` key is refused whatever its value (viem builds `{ to: address, ...request }`, so even
  `to: undefined` would overwrite the checked `address`), and so is a
  `deployContract` carrying one (viem spreads it into a direct send). `sendRawTransaction(Sync)` decodes the bytes and refuses a zero
  destination. Requests must be plain objects — prototype `Object.prototype` or `null` and every own field enumerable (a class
  instance, an `Object.create(...)` request or a non-enumerable field is refused: copying it would drop fields viem
  reads and turn a call into a contract creation; an object from another realm, e.g. `node:vm`, is refused too); for a plain
  object the one copy that is checked is the one passed on. **One destination rule** (DSR on #466): every destination —
  a contract write's `address`, an own top-level `to`, each batch call's `to` — must pass viem's `isAddress` in strict
  mode (the rule viem's own `assertRequest` applies: mixed case needs a valid checksum) before the zero check, else it is
  refused as `invalid-address`; that covers missing, `null`, `''`, `'0x'`, numbers and malformed hex alike. A send
  without any `to` field is a deployment and stays allowed; an own `to: null` is refused on purpose (in this SDK it
  comes from a missing book entry — deploy by omitting `to`, or with `deployContract`). Each refusal names its reason; only a zero destination is worded as a
  contract the deployment does not include. Raw transactions viem's generic parser cannot read (e.g. ZKsync 0x71) are refused, not sent. Trusted, not guarded: the client's chain configuration (a custom
  `chain.prepareTransactionRequest` can rewrite a request), and `signAuthorization` (EIP-7702; zero means revoke).
- Readiness needs `SP550_WIRING_ALLOWLIST_ENFORCED` (set only by the change that makes the gate compare every getter
  with the table) and a non-empty, frozen `SP550_WIRING_EXPECTED`; `--write=<value>` is refused before anything is read.

### `executeGasless` (self-bundled) takes its gas from an estimate or the caller, never constants; PaymasterClient strict options

- `createEndUserClient().executeGasless` has no gas literals left (it signed VGL / callGas 100k, 2 gwei fees, PVG 50k,
  pmVGL 250k, postOp 300k): limits are the caller's `gas`, else the usable fields of `estimateBundlerUrl`'s estimate ×
  `gasLimitCoefficientBps` (preVerificationGas × 1.0), merged field by field; with a field neither gives it refuses
  before signing. The estimate is requested for the op that is signed (same nonce, same fees, flags 0). The chain's
  minPostOpGas raises an estimated postOp; an explicit one below it is refused (never silently rewritten). Fees come
  from eth_feeHistory unless given. The handleOps transaction's gas is the node's eth_estimateGas × the coefficient.
  An unreadable EntryPoint nonce is refused (it used to fall back to 0). `onGasDecided` receives a detached copy of the
  decision, with PaymasterClient's field names and source labels plus `handleOps: { estimate, gasLimit }`.
- `PaymasterClient.submitGaslessUserOperation`: `requireEstimate` refuses the local defaults when the endpoint cannot
  estimate; `noDirectSendFallback` refuses to send handleOps from the wallet itself when the endpoint has no
  eth_sendUserOperation (that fallback pays from the wallet's own balance). `estimateUserOperationGasFields` returns
  only the bundler's usable fields and throws when the endpoint cannot estimate; `estimateUserOperationGas` takes
  `requireEstimate` too.

### SuperPaymaster 5.5.0 ABIs re-pinned to tag v5.5.0-rc.8 (commit 5a150f6a)

- The seven vendored 5.5.0 files are the SP blobs at 5a150f6a, each equal to the union of its compiled ABIs
  (`check:sp550-abis --strict`; CI pins the commit, never the tag object). The paper-path fixture is refreshed to it.
- Version expectations come from SP's own `deployments/release-versions.rc8.json` (vendored byte-identical): a
  coexisting rc.8 stack's pinned `spVersion` and every listed contract's `version()` must match it.
- rc.8 appended `by` to eight SuperPaymaster events (and a `reason` to OperatorPaused / OperatorUnpaused), so their
  topic0 changed. The default `SuperPaymasterABI` lists the eight 5.4.2 forms first, then the 5.5.0 union: a filter or
  topic built by `eventName` stays the 5.4.2 one for those eight (unchanged for 5.4.2 users), and `decodeEventLog` /
  `parseEventLogs` decode both generations. **To filter rc.8 logs of those eight, use `SuperPaymasterV550ABI`** (the
  pure union).
- Analytics accepts the release table's SuperPaymaster version (rc.8: `SuperPaymaster-5.5.3`) for its price reads.
- Proof for what was not replaced: every entry the read-back gate and the live cells use outside the seven files is
  compared with the rc.8 compiled artifacts (`scripts/coexist-stack-abi-pin.ts`,
  docs/onchain-evidence/coexist-stack-abi-equality.md). It found two gaps — rc.8 Registry's `pendingOwner()` and the
  book gToken being GTokenAuthorization (`factory()`, `mySBT()`) — so the rc.8 stack reads those two through a coexist
  set (`RegistryRc8ABI`, `GTokenAuthorizationRc8ABI`); the SDK-wide Registry / GToken ABIs are unchanged for 5.4.2.
  rc.8 deploys no BLSValidator, so the rc.8 gate fails a non-zero `addresses.blsValidator` pin. A test records every
  read a passing rc.8 gate makes and requires each to be covered; CI re-derives the fixture from a fresh forge build.
- The pin-write ban is enforced where files are touched: `writeAll` checks the FU-124 gate itself before any file
  operation (not only the CLI wrapper), and `sp550-pin-fill.ts` parses its arguments exactly (`pinFillPreflightRefusal`:
  unknown switches such as `--WRITE`, a bare `--`, repeats and missing values exit 2 instead of running a preview).

### UserOperation gas limits and fees are taken from the chain (PaymasterClient.submitGaslessUserOperation)

- Limits: the bundler's estimate (eth_estimateUserOperationGas on the target chain) × `gasLimitCoefficientBps`
  (default 15000 = 1.5x, the coefficient of SuperPaymaster's three-arm collector). The SDK-side compression
  (`tuneGasLimit`) and the fixed 250k SuperPaymaster verification floor are no longer applied; the contract's
  `gasParams().minPostOpGas` still raises postOp. `superPaymasterVerificationGasFloor` stays as an explicit floor.
  `estimateUserOperationGas` now returns the bundler's estimate unscaled.
- **preVerificationGas is not a limit and is not scaled by that coefficient**: EntryPoint v0.7 charges it in full (it
  is added to preOpGas whole), so a margin on it is paid on every op. It has its own
  `preVerificationGasCoefficientBps`, default 10000 (1.0, the estimate as is); a bundler that wants more answers
  "must be at least" and the submit retry raises it (+5%). (Before this change it was × 1.5: 50,695 → 76,043 on the
  local evidence, 25,348 gas paid per op.) `onGasDecided` reports `pvgCoefficientBps`.
- Fees: both caller values given → used as they are; otherwise eth_feeHistory (priority = median of the 50th-percentile
  rewards over 10 blocks, maxFee = next base fee × 2 + priority; `feePolicy` overrides). **No testnet priority floor**
  (it used to replace even explicit fees on 31337 / Sepolia / OP Sepolia).
- `frozenGas`: all five limits used exactly as given, for a data collection; refused instead of raised when below the
  on-chain minPostOpGas or `superPaymasterVerificationGasFloor`, or when a bundler says preVerificationGas is too low.
- `onGasDecided`: the sent limits with a per-field source (frozen / explicit / tuned / estimate / floor / default /
  computed / bundler-retry), the fees and their source, and whether a bundler's explicit requirement raised the fees.
  It runs after the op is accepted; a throwing callback is reported and does not change the outcome.
- Estimation now runs whenever any of the five limits is missing (unless `autoEstimate: false`), filling only the
  missing ones; before, giving verificationGasLimit and callGasLimit skipped it and the paymaster limits got defaults.
- Fees the caller gives are a price limit, per field: the retry loop never raises an explicit field; a generated
  field is still raised to a bundler's explicit requirement, within an explicit maxFeePerGas.
- A bundler answer that is not an estimate is not used as one: a field left out or a sentinel (≤ 1, e.g. a postOp it
  did not simulate) is filled only by an explicit value, a contract floor read from the chain, or — for a V4
  paymaster's postOp, which bundlers such as Alchemy do not estimate — `V4_DEFAULT_POSTOP_GAS` (200,000, the
  pre-change value; labelled `default`, never a scaled sentinel); otherwise the op is refused before signing. An
  endpoint without eth_estimateUserOperationGas gives the old local defaults, labelled `default` and not scaled.
  `estimateUserOperationGas` itself still returns all five fields or throws.
- `UserClient.executeGasless({ …, gas })`: explicit gas limits for either paymaster type, used instead of the estimate.
- A replacement answer whose fee fields are null falls back to the 15% bump (as before); a named fee that is not a
  number is a named bundler error (it was a raw TypeError).
- Paymaster prefund and per-op cap move with the limits and fees: a V4 paymaster checks
  `maxCost <= maxGasCostCap` (`Paymaster__GasCostExceedsCap`) and pre-charges `token(maxCost)` from the sender's
  balance, refunding the difference in postOp. With limits at estimate × 1.5 (preVerificationGas × 1.0) and maxFee = 2 × base + priority, maxCost
  can rise on chains where it used to be bounded by tuned limits, and fall on testnets that lost the 1 gwei maxFee
  floor. Bundler efficiency checks: Alchemy rejects an op whose actual/limit ratio is below 0.4, which a 1.5x
  coefficient passes only while the estimate is within ~1.67x of actual use; SuperPaymaster's postOp floor (500,000 on
  rc.8 against ~100,000 used) is a known risk there, to be measured on a real Sepolia submission (#434 B5).
  `gasLimitCoefficientBps` is the knob.
- `tuneEstimate` now receives the bundler's raw estimate (it used to get the SDK-tuned values), and is refused with a
  partial estimate instead of being skipped. An unusable preVerificationGas estimate is refused like the others (the
  SDK's local calculation has no L1 data fee); it is computed locally only without an estimation endpoint.
- A replacement answer is recognised by its message (not by code -32602 alone) and handled per field: an explicit fee
  that already meets the requirement stays, one that does not is refused, a generated one is raised.
- `EstimateGasOptions`: the named options type of `estimateUserOperationGas`.
- eth_feeHistory priority: the median of the per-block rewards (mean of the two middle values for an even count).
- `SuperPaymasterClient` and `UserClient.executeGasless` (Super) no longer pass their own `tuneEstimate` (it capped
  paymasterVerificationGasLimit near 133k, below what SuperPaymaster 5.5.x validation needs); they use the policy above.
- What the gas values change in the charge (EntryPoint v0.7), measured one at a time from the same state: **three
  things** — the unused part of the two execution limits (callGasLimit, paymasterPostOpGasLimit) at 10% (+200k each
  → +20,000; v0.7 has no threshold, `PENALTY_GAS_THRESHOLD = 40000` is v0.8's), and preVerificationGas in full
  (+20,000 → +20,000); verificationGasLimit and paymasterVerificationGasLimit do not (+0).
- Evidence: `docs/onchain-evidence/gas-policy-local.md` (local SuperPaymaster DeployLive stack: credit branch, balance
  branch, frozen limits giving identical actualGas, and the one-at-a-time variants above). `docs/onchain-evidence/paper-path-abi-equality.md`
  with `packages/core/src/abis/paperPathAbi.test.ts`: the 32 ABI entries the paper paths use are identical in the vendored
  files and SuperPaymaster cf8b1068. FU-122 lists the gas literals left outside this path.
### `sepolia-rc8`: SuperPaymaster rc.8 as a fresh stack next to Sepolia's 5.4.2 one

- New SP 5.5.0 network `sepolia-rc8` (chain 11155111, `fresh`, `coexist: true`). Its pins live in
  `SP550_COEXIST_PINS['sepolia-rc8']` (empty until the post-deploy read-back, so every consumer fails closed); it never
  switches `CANONICAL_ADDRESSES`, which stays the 5.4.2 stack. `sepolia` (the in-place upgrade entry) is unchanged.
- `sp550AddressSet('sepolia-rc8')`: the stack's complete address set after the full fresh-deploy validation — what
  a caller passes as a client's `addresses`. Every book key is present: SP entries and the client aliases
  (`gTokenStaking`, `mySBT`) from the pins, external ones from the shipped book, declared-absent ones as the zero
  address, so a client's `{ ...chainDefaults, ...addresses }` merge cannot fall back to the 5.4.2 stack.
  `sp550PinsFor(network)` names the table entry a network reads; `sp550OverlayBook` builds the set.
- `requireDeployedAddress(set, key, deployment)`: the address of a key, or a named `Sp550NotDeployedError` when it is
  zero (not deployed), missing or malformed — for every path that signs, sends or encodes an address (the rc.8 live
  cells route their keys through it).
- `zeroDestinationGuard` (viem client extension, `ZeroAddressDestinationError`): `createOperatorClient` /
  `createAdminClient` / `createEndUserClient` / `createCommunityClient` refuse a `writeContract` / `sendTransaction`
  to the zero address before signing (and `sendCalls` with any zero call), so an action bound to a declared-absent
  entry cannot burn value there. The account actions `execute` / `executeBatch` refuse a zero inner target.
  `executeGasless` (SDK EndUserClient and `@aastar/enduser` UserClient) refuses a zero call target, which sits inside
  the UserOp past that guard. AdminClient's DVT / BLS actions are bound to the resolved `dvtValidator` /
  `blsAggregator` (they were bound to a zero placeholder).
- The cutover gate also reads the wiring of a fresh stack against the pins: Registry.GTOKEN_STAKING / MYSBT,
  GTokenStaking.REGISTRY / GTOKEN, MySBT.REGISTRY / GTOKEN_STAKING / GTOKEN, xPNTsFactoryV2.REGISTRY,
  PaymasterFactory.registry, X402Facilitator.REGISTRY / XPNTS_FACTORY, the PaymasterV4 implementation's registry,
  GlobalTierSource.REGISTRY, and each deployed V4 paymaster's registry / entryPoint / ethUsdPriceFeed.
  It also reads every no-argument view that returns an address anywhere (address, address[], tuples) of every pinned
  contract on every RPC
  (`SP550_WIRING_SCAN_ABI`; an entry without an ABI needs a reasoned `SP550_WIRING_SCAN_EXEMPT`): a disagreement, a
  failed call or a non-address fails (a revert only where `SP550_WIRING_SCAN_UNSUPPORTED` lists it for the release),
  and for a coexisting stack no getter may name an SP-owned contract of the chain's shipped stack.
- The read-back comparator refuses a context without a network on a chain that hosts more than one stack, and a
  network that does not match the context's chain and mode.
- One network-aware validation (`sp550NetworkPinProblems`: tag policy, coexist overlap, hold) for the gate, the
  read-back comparator and `sp550AddressSet`; `requireSp550FreshDeployPins(chainId)` refuses a chain that hosts a
  coexisting stack.
- `addresses.paymasterV4 = addresses.aPNTsPaymasterV4` is a declared pin alias (one contract, one codehash), as in the
  shipped books.
- A coexisting stack may not reuse an SP-owned address of the chain's shipped stack (`sp550CoexistOverlapProblems`;
  a deliberate share is a reviewed `SP550_COEXIST_SHARED_KEYS` entry). Its release holds are its own
  (`SP550_COEXIST_HOLDS`, `sp550HoldFor`), so holding one Sepolia deployment never holds or releases the other.
- A network's release-tag policy (`allowRc`) applies alike to the writer, the gate, the read-back comparator and `sp550AddressSet`; only
  `sepolia-rc8` accepts `v5.5.0-rc.N` without `--allow-rc`. `resolveSp550Network` returns a discriminated union.
- Fresh pins (every fresh network): the book's `aPNTs` / `xPNTsFactory` must be the `aPNTsCapped` / `xPNTsFactoryV2`
  contracts (neither different nor declared absent), as an upgrade derives them. The gate accepts the zero address
  as "not deployed" for a declared-absent key in fresh mode too (as it already did for an upgrade).
- The cutover gate holds a coexisting stack against that overlay; `scripts/sp550-pin-fill.ts --network sepolia-rc8`
  fills only its pin table entry. Its input will be a DeployLive release archive (`--deploylive-archive`), which
  refuses until SP names the source of the expected runtime codehashes.

### ROLE_ENDUSER registration sends the role data Registry decodes, through `registerRole`

- Registry decodes `EndUserRoleData { address community; uint256 stakeAmount; }` (since SP 5.3.3; Registry-5.8.0 on
  Sepolia and 5.10.x in rc.8). The SDK encoded five fields `(account, community, avatarURI, ensName, stakeAmount)`, so
  Registry read the account (or a tuple offset) as the community and every such registration reverted `InvalidParam`.
  Measured read-only on Sepolia: docs/onchain-evidence/enduser-roledata-sepolia.md.
- New in `@aastar/core`: `encodeEndUserRoleData({ community, stakeAmount? })` and `decodeEndUserRoleData`.
  `stakeAmount` 0 means the role's minStake.
- `RoleDataFactory.endUser` encodes those two fields; `community` is required (typed, and checked at run time instead
  of encoding the zero address). `account`, `avatarURI` and `ensName` are deprecated and ignored (they never reached the
  chain). **Breaking:** `RoleDataFactory.decodeEndUser` / `decodeEndUserRoleData` return `{ community, stakeAmount }`
  and refuse any payload that is not the canonical 64 bytes, so an old five-field payload throws instead of decoding
  into a wrong community.
- `createEndUserClient().joinAndActivate` and `UserClient.registerAsEndUser` called `registerRoleSelf`, which no
  deployed Registry has; both now call `registerRole(roleId, self, roleData)` (Registry requires `msg.sender == user`).
  `joinAndActivate` throws if the registration reverts instead of going on to report an SBT, and reads the credit of the
  account it registered (it used to prefer a separately set `aaAddress`, which this call does not register).
- `UserClient.registerAsEndUser` approves what Registry will pull, read from `getRoleConfig`: the ticket plus the stake
  Registry locks (none when the role's minStake is 0, minStake when the stake passed is 0), instead of comparing the
  allowance with the literal stake and approving a fixed 1000 GT. A stake below minStake is refused before anything is
  sent, and either transaction reverting throws.
- `createOperatorClient().onboardOperator` checks `hasRole` first: a role already held sends nothing (it used to send an
  approval anyway), and ENDUSER without `roleData` throws before any transaction. It read the entry burn through
  `roleConfigs`, which the deployed Registry ABI does not have, so a first registration failed before approving; it now
  reads `getRoleConfig().ticketPrice`. For ENDUSER it approves the stake Registry will lock for the roleData being sent
  (not the separate `stakeAmount`), refusing a disagreeing `stakeAmount` or a below-minimum encoded stake before sending.
  A reverted approval, registration or deposit now throws instead of moving to the next step.
  Role ids are compared case-insensitively.

### EIP-712 domains of MicroPaymentChannel and X402Facilitator are checked on the chain; KMS payment signatures are pre-checked

- New in `@aastar/core`: `resolveReportedEip712Domain` (a contract's `eip712Domain()`, checked against
  `DOMAIN_SEPARATOR()`; only a caller that declares the contract may lack it (`mayLackSeparator`, used for
  MicroPaymentChannel) accepts a missing selector, i.e. an execution revert with no data).
  Reads are pinned to one block hash (EIP-1898), which it returns for follow-up reads.
- `ChannelClient.signVoucherOffline` signs under the domain MicroPaymentChannel reports and refuses when the channel's
  `VOUCHER_TYPEHASH` (read at the same block hash) is not the type the SDK signs. MicroPaymentChannel has no `DOMAIN_SEPARATOR()`, so its
  `eip712Domain()` report is the source (SP plans to add the view). It now reads the chain; it still sends nothing.
  `getVoucherDomain` is deprecated; `signVoucher` takes the domain.
- `X402Client` direct path: the facilitator has no domain getter, so its verifier is asked
  (`verifyFacilitatorDomain`, `@aastar/x402`): two simulated `settleX402PaymentDirect` calls at one block hash with a
  probe key generated in memory and distinct from/to/asset addresses. The probe signed under a deliberately wrong
  domain must revert `InvalidX402Signature`, and the probe signed under { "X402Facilitator", "1", chainId,
  facilitator } must reach SP's role check that follows the signature (`Unauthorized`). Anything else, including a
  non-execution error, and the payment is not signed. Nothing is sent. This is a behavioural check of SP's
  X402Facilitator implementation (signature verified before roles), not discovery of an arbitrary contract's domain.
- `KmsPaymentSigner(http, { publicClient })` pre-checks before any KMS call or ceremony:
  - micropayment voucher: refused while the KMS host signs `uint256 cumulativeAmount` and MicroPaymentChannel verifies
    `uint128` (the digests differ; FU-118). Then the channel's domain is checked.
  - GToken authorization: the token's `DOMAIN_SEPARATOR()` must equal the separator of the exact KMS domain
    GToken/1 for that chain and address (a salted domain fails), and `TRANSFER_WITH_AUTHORIZATION_TYPEHASH` must be
    the type the KMS signs, both at one block hash. **Behaviour change:** without `publicClient` this refuses.
  - x402 `PaymentPayload` ("SuperPaymaster"/"1"): always refused, nothing on chain verifies it (FU-119).
- Evidence: `docs/onchain-evidence/eip712-domains-sepolia.md`.

### EIP-712 domains for USDC and BuyHelper are read from the chain (they were hard-coded)

USDC's domain name is "USDC" on Sepolia / OP Sepolia but "USD Coin" on OP Mainnet. The SDK hard-coded
`{ name: 'USDC', version: '2' }`, so its EIP-3009 authorizations were accepted on testnets and rejected on OP
Mainnet (`FiatTokenV2: invalid signature`; see `docs/onchain-evidence/usdc-domain-op-fork.md`).

- New `resolveEip712Domain(publicClient, contract, { getters?, expected? })` in `@aastar/core`. It uses
  `eip712Domain()` (EIP-5267) when the contract has it, otherwise the name and version getters with the live
  `eth_chainId`, and always requires the result to match the contract's `DOMAIN_SEPARATOR()`. A mismatch or an
  unreadable getter throws; there is no default value. Checked results are cached per client and (chainId, contract),
  and every use reads `DOMAIN_SEPARATOR()` again: a changed separator re-resolves, an unreadable one throws.
- `X402Client.createPayment` with `settlement: 'eip-3009'` reads the asset's domain this way. **Behaviour change on
  that path:** `tokenName` / `tokenVersion` no longer default to `'USDC'` / `'2'`; when set they are expected values,
  and a difference from the chain throws. A config `chainId` other than the RPC's throws. The `'direct'` path is
  unchanged: the asset is not its verifying contract (the facilitator is, FU-117).
- `TokenSaleClient.buyGasless` reads the USDC domain (`name()`/`version()`) and the BuyHelper domain
  (`NAME()`/`VERSION()`) from the chain, each checked against `DOMAIN_SEPARATOR()`.
- Bridged USDC.e on OP Mainnet (`0x7F5c…1607`) has no `version()` and no `DOMAIN_SEPARATOR()`; signing for it is
  refused.
- `GTOKEN_EIP712_DOMAIN` (`@aastar/x402`) is deprecated in favour of `resolveEip712Domain`.
- Not in this change (FU-117): the MicroPaymentChannel voucher domain, the X402Facilitator domain (and so the
  `'direct'` x402 path), the three KMS payment digests, and the exported `sign*Authorization` helpers in
  `@aastar/x402`, which sign under whatever name/version the caller passes.
### No cross-chain defaults for the ETH/USD feed and the account factory; both are checked on the chain

- `PaymasterOperatorClient.deployAndRegisterPaymasterV4` wrote Sepolia's Chainlink ETH/USD feed (`0x694A…5306`) into
  a new PaymasterV4's `initialize()` on any chain when `ethUsdPriceFeedAddress` was not given; that address has no code
  on OP Mainnet. The feed now comes from the caller or the address book for the live chain, and before deploying it
  must have code, `decimals() == 8`, `description() == "ETH / USD"`, a positive answer and `updatedAt` within 7200 s
  of the latest block. Otherwise nothing is deployed. **Behaviour change:** a chain outside the address book needs
  `ethUsdPriceFeedAddress`; `ethUsdPriceFeed` is now `undefined` unless configured.
- The account factory default `0x9406…6454` is the **EntryPoint v0.6** SimpleAccountFactory (its implementation's
  `entryPoint()` is `0x5FF1…2789`) while the SDK uses v0.7. `createEndUserClient().createSmartAccount` /
  `deploySmartAccount` and `UserClient.deployAccount` now take the factory from the caller or the address book, and
  check that its `accountImplementation().entryPoint()` equals the EntryPoint in use; a v0.6 factory is refused,
  including one passed explicitly. `UserClient.deployAccount` takes an optional `entryPointAddress`.
- Address book fix: OP Sepolia's `simpleAccountFactory` was `0x91E6060613…8985`, which has no code on any chain; it is
  now the v0.7 factory `0x91E60e0613…8985`, as on OP Mainnet and Sepolia (same in `config.op-sepolia.json`).
- The checks run on the chain the transaction is sent on: the reading and the signing client must report the same
  chain id (`assertSameChain`), and `createEndUserClient` / `createOperatorClient` compare the RPC's chain id with the
  configured `chain`. Feed reads are pinned to one block, that block must be within 600 s of the wall clock, and
  the feed must be fresh under the staleness threshold the new paymaster will enforce (3600 s).
- `createOperatorClient().deployPaymasterV4` now decodes `initData` as `initialize(...)` and checks its price feed
  before sending; `initData` that is not an `initialize()` call (including the old default `'0x'`, which the factory
  rejects anyway) throws. `paymasterFactoryActions().deployPaymaster*` stay unchecked primitives (documented).
- `UserClient.deployAccount` checks the factory unless `accountType` names a non-simple account; passing
  `customAbi` alone no longer skips the check.
- New in `@aastar/core`: `resolveEthUsdFeedAddress`, `verifyEthUsdFeed`, `resolveAccountFactoryAddress`,
  `verifyAccountFactory`, `assertSameChain`. Evidence: `docs/onchain-evidence/deploy-inputs-op-fork.md`.
- **Migration:** `ethUsdPriceFeed` is optional; a chain outside the address book needs `ethUsdPriceFeedAddress` and
  a factory address. A different factory gives a different counterfactual account address for the same owner and
  salt: an integration that already has accounts from a factory should keep passing that factory explicitly (it is
  still checked against the EntryPoint). On OP Sepolia nothing changes for existing accounts: the old book entry had
  no code, so no account was ever created through it.
- **Signer (behaviour change):** the two paymaster deploy paths (`deployAndRegisterPaymasterV4`, also through
  `OperatorLifecycle.setupNode`, and `createOperatorClient().deployPaymasterV4`) accept a local account (private key /
  keystore) by default and refuse a JSON-RPC account with an error naming `allowJsonRpcAccount`. Passing
  `allowJsonRpcAccount: true` accepts it and logs a one-time warning. The account-creation paths keep accepting
  JSON-RPC wallets.
- **Every send is confirmed before the next step:** deploy, approve, registration, account creation and funding. The
  receipt must be found through the client of the checked chain, that client must still report the checked chain, the
  receipt must be for exactly that hash (a replacement or cancellation stops the flow), successful and in the
  canonical block, and the transaction must carry the checked chain's signed `chainId` (`confirmSentOnChain`);
  otherwise the flow stops with "may have been sent on another chain" (or "replaced or cancelled") and nothing
  further is sent. `deploySmartAccount` funds only after the deploy is
  confirmed and only an address that has code on that chain. `UserClient.deployAccount` now waits for that receipt.
- **Remaining window, stated as it is:** viem 2.43.3 sends `eth_sendTransaction` without a chainId. A JSON-RPC wallet
  that switches chains between viem's chain-id read and the send puts that one transaction on the new chain. The
  post-send confirmation detects this and stops the flow, but cannot prevent that transaction. A local account is not
  affected (the chain id is signed into the transaction).
- **On OP:** the feed freshness check is not a sequencer-uptime check; the SDK does not read Chainlink's L2 sequencer
  uptime feed.
- Not covered (FU-120): L2 sequencer health, the identity of a caller-supplied feed or factory, binding a JSON-RPC
  send to the chain, and the unchecked primitives `paymasterFactoryActions().deployPaymaster*`,
  `toSimpleSmartAccount`, `accountFactoryActions`.

### PaymasterV4 deploys are checked before the SDK registers them

- New `verifyPaymasterDeployment(publicClient, { factory, operator, deployHash?, confirmations? })` in `@aastar/core`.
  It takes the paymaster address only from the factory's `PaymasterDeployed` log in a successful receipt (exactly one
  emitted by `factory` for `operator`), or, without `deployHash`, from the factory mapping. It then requires
  `paymasterByOperator`, `operatorByPaymaster` and the clone's `owner()` to all name `operator`, and throws otherwise.
  Every read is an `eth_call` pinned to one block hash with EIP-1898 `requireCanonical: true` (the receipt's block, or
  the latest block read once), and the hash at that height is read again afterwards. A node that does not serve that
  block's state or EIP-1898 calls fails the check, with the block and the deploy hash in the error (canonicality relies on
  the RPC honouring `requireCanonical`). `confirmations`
  applies only to the deploy receipt wait; a reused deploy is checked at the latest block without waiting. It is a
  client-side check at that block: ownership can change later, and a reorg deeper than `confirmations` after the check
  can replace the deploy.
- `PaymasterOperatorClient.deployAndRegisterPaymasterV4` runs it on a new deploy and on a reused earlier deploy, before
  any approve or role registration, and now throws when the approve or the registration reverts instead of returning
  the hash as a success. `createOperatorClient().deployPaymasterV4` runs it after the receipt and throws on a mismatch,
  so it no longer returns a hash for a reverted deploy. Both take an optional `confirmations` for the deploy receipt.
- `deployAndRegisterPaymasterV4` still deploys before it registers `ROLE_PAYMASTER_AOA`; a factory with a Registry
  configured requires that role first, so a new operator's deploy reverts there (FU-116).
- Scope: the SDK's two deploy flows act only on a checked paymaster. In both, the only paymaster address used after the
  deploy is the one `verifyPaymasterDeployment` returned; neither uses a caller-supplied, mapping-read or `simulate()`
  address. (`deployAndRegisterPaymasterV4` sends no funds to the paymaster: its approve goes to GTokenStaking and its
  registration is the caller's own role.) The generic deposit methods (`addDeposit`, `addStake`, `depositFor`,
  `setupPaymasterDeposit`) send to the address the caller gives or configures and do not run this check (FU-116).
- Removed `scripts/01_prepare_all.ts` (it deposited to a `simulate()`-predicted address before the deploy confirmed)
  and `scripts/deploy_paymaster_v4.ts` (it used a factory function that does not exist, an unresolved import, and env
  private keys). Use `PaymasterOperatorClient`.

### Breaking: the price keeper needs an explicit, dedicated signer (#452)

The keeper no longer falls back to any signer. Before, a keeper started without its own key signed with whatever
`.env.<network>` held, which on Sepolia is the deployer EOA.

- privateKey mode: `KEEPER_PRIVATE_KEY` is required (except `--dry-run`). `PRIVATE_KEY` (read by `run-keeper.sh`) and
  `PRIVATE_KEY_SUPPLIER` (read by `keeper.ts`) are no longer used.
- cast mode: `--keystore` or `--cast-account` is required. `DEPLOYER_ACCOUNT` is no longer used.
- `run-keeper-main.sh` (OP Mainnet) requires `KEEPER_CAST_ACCOUNT`; its hard-coded `--cast-account optimism-deployer`
  default is gone. **An OP Mainnet price keeper started from this script without `KEEPER_CAST_ACCOUNT` now refuses to
  start.** That is intended: give it the keeper's own account, not the deployer's.
- A refused start exits 1 before any network request and without a Telegram notification.

## [0.46.0-rc.2] - 2026-09-05 — first INSTALLABLE release candidate

**SDK Code Integrity Hash**: `b8953258d0572badc75680733df33af7fb4092d34d1de46288d25ce1ff9a3b6d`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

Published to npm under the **`rc` dist-tag only**. `latest` stays on 0.45.0.

### Why an rc.2 exists at all

`v0.46.0-rc.1` is a **git tag and nothing else**. Its tree still carries
`packages/sdk/package.json` at `0.45.0`, so it was never publishable and npm never received it —
`@aastar/sdk` stopped at 0.45.0. A tag is a coordinate for a *checkout*; a consumer that can only
`npm install` cannot reach it.

That distinction had a downstream cost. `YetAnotherAA-Validator` installs the npm package, and the
published 0.45.0 address book is the **pre-`v0.33.0` batch**. Measured against the 0.45.0 tarball
(`dist/core.js`) versus this tree:

| key | published 0.45.0 | this release |
|---|---|---|
| `blsAggregator` (Sepolia) | `0xF51c0298…` (BLSAggregator-4.1.0) | `0xEaeC2F51…` (4.11.0) |
| `aaStarValidator` (router) | `0xA15127e8…` | `0xA97A7527…` (v0.33.0) |
| `airAccountFactoryV7` | `0x25C1E9F9…` | `0x2A5cf40c…` (v0.33.0) |

So installing 0.45.0 to exercise the CC-115 B3 stack fails every stack assertion — and fails in the
way that is hardest to read, because the SDK answers confidently with addresses that were correct
two deployments ago.

**No code changed in this release.** It is the 0.46.0 tree at a version number npm can serve. The
three "old" addresses still appear in `packages/core/src/addresses.ts` — all three inside
`SUPERSEDED:` / `was 0x…` comments recording the move, none as a live value; that was checked rather
than assumed, because a grep hit is not a fact about which value the code returns.

### What this is NOT

- **Not 0.46.0.** The `[Unreleased]` note below still governs what is and is not settled for the
  final release, including the BLSAggregator 4.11.0-deployed vs 4.12.0-source struct gap.
- **Not a `latest` promotion.** `npm i @aastar/sdk` keeps resolving 0.45.0 until 0.46.0 ships.
- **Not evidence that the release gate passed.** RELEASE-CHECKLIST §4 (full on-chain
  business-scenario set) is still running at the time of this tag. An rc exists precisely so
  downstream can start integrating *before* that finishes; it is not a claim that it finished.

## [Unreleased] — targeting SDK 0.46.0 (minor)

> ⛔️ **0.46.0 IS NOT RELEASED.** `latest` on npm is 0.45.0.
>
> Amended 2026-09-05: this line used to read "NOT RELEASED, NOT PUBLISHED, NOT TAGGED".
> Two of those three are now false — `v0.46.0-rc.1` is tagged and `0.46.0-rc.2` is published
> under the `rc` dist-tag. The one that matters is the one kept above.
>
> **This note was rewritten 2026-09-05 because every concrete fact in it had gone stale.** What it
> used to say, and what is measurable now:
>
> | 它说的 | 实测 |
> |---|---|
> | `upstream-abi-pin.json` pins `03713feb` | pin is **`d651646a`** (`scripts/upstream-abi-pin.json`) |
> | that pin is "reachable only from `codex/repcredit-e2e-evidence-20260823`, from **no `main` commit and no deployed chain**" | `d651646a` resolves on GitHub, and CI's `abi-provenance` job checks it out and `forge build`s it **on every run** — measured 5/5 `success`, ~3m36s–4m21s each, including on `main` |
> | upstream candidate `e8a8ac5b` is 4.10.0, reshaping `guardianSlashCases` 5 outputs → 7 | the pinned source `d651646a` self-declares **`BLSAggregator-4.12.0`** and that struct is now **8 fields** |
>
> **The caution itself still stands — for a different revision and a different delta.** The pinned
> source is ahead of what is deployed: Sepolia `blsAggregator` (`0xEaeC2F51…`) reads
> `BLSAggregator-4.11.0` and returns **224 bytes = 7 words** from `guardianSlashCases`, while the
> pinned 4.12.0 source declares 8 fields — `uint16 slashBps` **inserted before** `verifier`
> (`contracts/src/modules/monitoring/BLSAggregator.sol:143`), not appended. Same selector, so a
> 7-parameter decode of a 4.12.0 return does not revert; it reads `slashBps` as `verifier` and drops
> the real one. `guardianSlashCase()` in `@aastar/core` fails closed on that (`ABI_SHAPE_MISMATCH`).
>
> **That struct has now changed twice in two minor versions** (5 → 7 at 4.10.0 per the note this
> replaces, 7 → 8 at 4.12.0 measured here). Treat its width as version-specific, never as settled.
>
> Also open, and NOT claimed resolved here: `abi:sync` currently reports 5 undelivered
> `BLSAggregator` items (`GUARDIAN_SLASH_BPS_MAX/MIN()`, `guardianSlashBps()`,
> `setGuardianSlashBps(uint16)`, `GuardianSlashBpsUpdated`) — all 4.12.0-only, none present on the
> deployed 4.11.0 (checked on chain). See FU-52.
>
> **可发布性：已裁决（2026-09-05，#383）。** 上一版把这一条记为「本次改写未核实」。现在核了，
> 判据全部可复跑：
>
> | 问题 | 读数 |
> |---|---|
> | CI 对着 pin 的 provenance 门禁 | `abi-provenance` 在 `main` 上**连续 4 次 success**（`584ee246` / `3627ab1e` / `ca7b7f1d` / `055edd59`） |
> | SDK ABI 与 pin 的差距 | `abi:sync` = **`0 missing · 1 drifted`**，唯一那条是 `BLSAggregator` |
> | 那条 drift 的内容 | 5 个 4.12.0-only 新增项 + `guardianSlashCases` 的 `SAME SELECTOR, DIFFERENT RETURN` |
> | 「已部署的是 4.11.0」靠什么成立 | **链上直读**：`0xEaeC2F51…`.`version()` 返回 `BLSAggregator-4.11.0`。注意是**小写 `version()`** —— 该合约没有 `VERSION()`（selector `0xffa1ad74` 不在它的 23667 字节里，`0x54fd4d50` 在）。`cc103-committee-probe` 原来问的是大写那个，于是打印 `X … reverted`，**把「我问错了」写成了「合约有问题」**，同时丢掉了本裁决唯一真正需要的那个读数。已修。 |
> | 那条 drift 的处置 | 4.12.0 **由作者拍板暂不部署**（4.11 满足论文）；SDK 对齐的是**已部署的 4.11.0**；唯一危险面 `guardianSlashCase()` **fail-closed**（`ABI_SHAPE_MISMATCH`），不会返回一个貌似合理的错值 |
> | 那道 fail-closed 今天被什么钉住 | **只有单测。** 部署的 `0xEaeC2F51…`(4.11.0) 对 `guardianSlashCase(0)` **revert，data `0x`** —— 链上一个 case 都没排过队，所以 7 字误解码此刻**不可达**（#383 评审实测）。这让结论更强（现在不可能出错）**也更窄**（守卫从没在链上响过）。**第一个真 case 落链时，要拿真实返回跑一次，确认它走的是正常解码而不是守卫。** |
> | 全量回归 | 15 个包全绿；链上套件 27 passed / 2 skipped（两条 skip 卡在 FU-38 的 CI archive RPC secret） |
>
> **结论：就 SDK 自身的交付面而言，本版可发布。** 缺的那 5 项不是遗漏，是对一个
> **尚未部署**的上游版本的刻意不跟进（FU-52）——跟进它反而会让 SDK 领先于链。
>
> **这条裁决不解决 CC-50 的 B2。** B2 是「开发机上的上游工作树跑到 pin 前面」这个跨仓条件，
> 归属在别处；而它对本仓的影响是**本地** `check:abi-drift:strict` 变红，**不是 CI**——
> CI 自己 checkout 并 `forge build` 那个 pin。**把「我这台机器上红」读成「这个版本不能发」，
> 正是本文件上一版留下的那种停在半路的判断。**

### 2026-09-05 round — DVT node onboarding, guardian slash reads, and four fictional call sites

> Ordering note: the `@aastar/paymaster` / `@aastar/tokens` / `@aastar/identity` entries below land
> with **#382**; everything else is already on `main`. This section merges after it.

#### Added

- **`@aastar/core`**
  - `parseDvtNodeState(raw)` — validate a node's `node_state.json` and derive `nodeId`. Takes a
    **parsed object, not a path**: the bytes arrive from a CLI, a portal paste, or a KMS over HTTP,
    and only one of those has a filesystem — and `core` must stay browser-safe. (#367)
  - `getAccountDvtValidator(client, account)` — resolve the DVT validator an ACCOUNT consults, via
    `account.validatorRouter()` → `router.getAlgorithm(0x01)`. (#377)
  - Guardian-slash read surface: `GuardianSlashStatus`, `GuardianSlashCase`, and ten view wrappers
    (`guardianSlashCase`, exit-cooldown family). (#362)
  - `ErrorCode.ABI_SHAPE_MISMATCH` (`E4004`) — the chain answered, but the answer cannot be
    trusted. Distinct from a revert **and not retryable**. (#362)
  - `dvtOperatorActions()` gains `owner()` / `registry()` / `roleDvt()`. (#367)
- **`@aastar/operator`** — `onboardDvtNode({ router })` (#367) and `onboardDvtNode({ account })`
  (#377) resolve the validator instead of trusting an address.
- **`@aastar/paymaster`** — `PaymasterOperator.removeToken` / `.withdrawTo`, the real entry points.
  **`withdrawTo` is on all three supported deployments; `removeToken` needs PaymasterV4 4.5.0 and
  today only Sepolia runs it** — chain 10 and 11155420 run 4.3.0, whose implementation declares
  neither `removeToken` nor `isTokenSupported`. Positive controls (`tokenPrices`,
  `setServiceFeeRate`, `withdrawTo`) are green on all three, so those ❌ are facts about the
  functions, not a broken probe. (#382, qualified in #383 review) 
- **`@aastar/dapp`** — `DVTClient.registerWithProof(wallet, validator, proof)`. The PoP is an
  input: a browser holds no BLS secret, and on the recommended KMS-TEE deployment the secret never
  leaves the enclave. (#381)

#### Changed / Removed — **breaking, and every one of these could not work before**

Each removed or throwing method named a contract function that **exists on no deployed contract**,
verified against bytecode on Sepolia. They are listed as breaking because they are API surface, not
because working behaviour was withdrawn.

- **`@aastar/dapp`** — `DVTClient.registerValidator` **removed**. It called
  `registerValidator(bytes)`, declared by no contract in this repo — and the DVT validator it
  targeted is a **zero address** in the canonical book for chain 10 and 11155420, so the method had
  no reachable target on two of the three supported chains at all. (#381)
- **`@aastar/paymaster`** — `addGasToken` / `removeGasToken` / `withdrawPNT` now **throw**, naming
  their replacements. All three were absent from the deployed PaymasterV4 implementation, and all
  five methods in that group passed a raw human-readable string array as `abi:`, which viem
  rejects outright — so they threw locally and never reached a node. (#382)
- **`@aastar/tokens`** — `FinanceClient.stakeGToken` now **throws**. `stake(uint256)` is on no
  deployed `GTokenStaking`, on **any** of the three supported chains (two positive controls green
  on each). Of the two candidates the wrapper could have pointed at, **`topUpStake` is on all three
  chains and `lockStakeWithTicket` is Sepolia-only** — they are not the same operation, so the
  wrapper does not choose for you. (Scope, since the first wording here was a universal claim:
  27 of `GTokenStaking`'s 29 functions are on all three chains; exactly `lockStakeWithTicket` and
  `MAX_TOTAL_STAKE()` are not.) (#382, chain matrix added in #383 review)
- **`@aastar/identity`** — `ReputationClient.submitProof` now **throws**. Its own comment called
  the signature "generic for now" — and it broadcast a transaction. A stub that throws and a stub
  that broadcasts are very different things. (#382)
- **`@aastar/operator`** — `onboardDvtNode`'s three anchors (`account` / `router` / `validator`)
  are mutually exclusive, **enforced** rather than documented. A wrong DVT validator does not
  revert, so nothing downstream would tell you which anchor won. (#377)

#### Fixed

- **`encodeG1Point`** — the 128-byte path validated zero padding only, while its own comment
  claimed a mis-shaped blob was rejected. It now runs `assertValidity()` plus an
  infinity check, which also rejects on-curve points **outside the prime-order subgroup** — the
  dimension small-subgroup and rogue-key attacks live in. (#367)
- **`guardianSlashCase`** — fails closed instead of decoding a longer return. Deployed
  `BLSAggregator-4.11.0` returns 7 words; the pinned 4.12.0 source declares 8 with `uint16
  slashBps` **inserted before** `verifier` — **same selector**, so a 7-word decode does not revert;
  it reads `slashBps` as `verifier`. (#362)
- **`abi:sync`** — compared `name(inputs)` only and **never outputs**, so it reported green against
  the drift above. Blast radius measured before shipping: 646 same-signature functions, exactly one
  mismatch, zero false positives. (#366)

#### Known limits, stated rather than implied

- **`@aastar/analytics`** — `getSupplyMetrics` reads `totalLifetimeBurned()`, which the deployed
  GToken does not have; the `catch` computes `cap - totalSupply - remainingMintable` and **that is
  the only path this code has ever taken**. The value is right. The two branches are **not**
  interchangeable if a future GToken adds the counter: one measures burns, the other measures what
  the cap no longer accounts for. Behaviour unchanged. (#382)
- **`getSupportedTokens()`** exists on the deployed PaymasterV4 and the SDK does not wrap it —
  a missing capability, not a defect.

**RepCredit evidence orchestrator, and the retirement of the three Paper7 scripts.**

### Added

- **`scripts/repcredit-e2e.ts`** — the RepCredit paper evidence orchestrator. Deploys a fresh
  Prague Anvil chain or an isolated Sepolia stack, starts real YAAA validators, and runs the true
  cross-repository path (YAAA structured BLS co-signing → DVT → Registry → AirAccount
  UserOperation → EntryPoint → SuperPaymaster → xPNTs burn or debt/auto-repayment), freezing the
  evidence with a per-file `materialPassport` (bytes + sha256).
  **Not a production API**, not exported from any package, and not in the npm bundle.
- **`scripts/repcredit/negative-control.ts`** + reverse tests — falsifiable negative controls
  (see Fixed/H1). New CI step `pnpm run repcredit:test`.
- **`scripts/repcredit/sync-fixture-abis.ts`** + `pnpm run repcredit:abi:sync` /
  `repcredit:abi:check` — generates the experiment ABI fixtures from the sibling foundry artifacts
  and pins each by sha256 + upstream commit, with an `upstreamMerged` flag. The runner verifies the
  pins before it touches a chain.

### Second round (CC-50 / CC-49 `[from:docs]`) — YAAA auth sync, strict drift gate, RPC off argv

**The ABI drift gate could still pass vacuously.** Its only hard-failure mode for missing inputs
was "no upstream `out/` directory at all". An upstream that had been `forge clean`ed still leaves
`out/` present for the OTHER repos, so `Registry` / `BLSAggregator` dropped into `skipped` and the
gate printed PASS after checking 12 ABIs where a good run checks 30.

- New strict mode: `pnpm run check:abi-drift:strict` (also `--strict` / `STRICT_ABI_DRIFT=1`, and
  the existing `REQUIRE_UPSTREAM=1` now implies it). It fails **per expected contract**: any SDK
  ABI whose contract is declared in an upstream `src/` tree but has no `out/` artifact is a
  failure, not a skip. Sources are the right oracle — `forge clean` removes `out/`, never `src/`.
- A `MUST_VERIFY` list (`Registry`, `BLSAggregator`, `DVTValidator`, `SuperPaymaster`) fails strict
  mode when any of them was not actually compared, for any reason.
- Both modes now print the full **checked / skipped-with-reason inventory** and a must-verify
  table. A lenient run that skipped an expected artifact says so instead of printing a bare PASS.

**YAAA 840bfdc made the experiment endpoints mandatory-auth; the runner had to follow.** Every
`/repcredit/*` call now goes through `scripts/repcredit/experiment-auth.ts`:

- one **CSPRNG secret per validator** (not per run — a shared secret would let a co-sign request
  captured at one node be replayed at its peers), injected through the child process
  **environment**, never argv;
- HMAC over the **exact bytes sent**: the body is serialised once and that same string is both
  signed and transmitted;
- **every retry mints a new timestamp + token**, because the node accepts each token exactly once;
  retries are limited to transport failures and 502/504 (a 4xx is a decision, and the gate's 503
  cases do not heal on retry);
- secrets are excluded from argv, manifest, evidence and errors, and are now redacted from the
  output tree in **both** network modes (`logs/` holds each node's stdout; the previous redaction
  ran only on Sepolia).
- `assertHttpRejections` now rejects a **guard-level** refusal. With mandatory auth, an
  unauthenticated control gets a 4xx from the admission guard without the service ever validating
  it — under the old "any 4xx is a rejection" rule an entire negative-control suite could pass
  while proving nothing.

**RPC URL off the command line (CC-50 L1).** All three `forge script` invocations pass the endpoint
through `FOUNDRY_ETH_RPC_URL` instead of `--rpc-url`, so a provider-keyed URL is no longer visible
to every local user via `ps`. It must be `FOUNDRY_ETH_RPC_URL`: verified on foundry 1.7.1 that with
only `ETH_RPC_URL` set, `forge script --broadcast` prints "If you wish to simulate on-chain
transactions pass a RPC URL", writes no broadcast file and **exits 0** — a silent downgrade to a
dry run. Each forge step is still followed by a hard existence check on its output.

**Tests** — `scripts/repcredit/experiment-auth.test.ts` (19): client behaviour with the expected
HMAC recomputed independently from `node:crypto`; a pin on the upstream guard's header names and
`${timestamp}.${rawBody}` preimage; and a **real YAAA HTTP integration suite** that boots the
actual `dist/main.js` against a throwaway anvil and exercises the live guard — unsigned (401),
wrong secret (403), stale timestamp (401), body mutated after signing (403), replay (403), the
happy path, and `ps` inspection proving the secret never reaches the command line. It skips loudly
when the sibling checkout is absent; `REPCREDIT_YAAA_HTTP_TEST=1` turns that skip into a failure.

**New optional env var** — `REPCREDIT_AUDIT_BLS_AGGREGATOR_ADDRESS` is forwarded to each node as
`AUDIT_BLS_AGGREGATOR_ADDRESS`. YAAA's in-flight CC-49 round 2 refuses to arm without it. Never
defaulted here: guessing it is the exact failure DVT closed.

> ⛔️ **Still deferred, deliberately:** the SuperPaymaster aggregator **domain tag / hash schema**
> (CC-49 HIGH-A) is not final, and the announced change will alter the on-chain slash preimage and
> therefore the YAAA hash builder. No ABI, hash builder or domain constant is synced ahead of it.

### Third round (CC-50 `[from:docs]` on 1e512187) — rejection taxonomy, revert selectors, upstream pin

**A negative control was still allowed to pass on a failure that proved nothing.** An independent
reviewer showed with a probe that YAAA's RepCredit *service* raises `ForbiddenException` (403)
before it inspects a single caller field — for an unarmed node, an inactive validator slot, and
(per request, transiently) for either of two RPC failures inside its audit-slot scan. Under the
previous "any non-guard 4xx is a rejection" rule, five controls firing during a moment of RPC
turbulence would all have been written into the evidence as "chain-id binding / message rebinding
/ threshold / duplicate slot / bad signature verified", while the service validated nothing.

- HTTP controls are now judged **positively and default-deny**. `classifyHttpRejection` sorts every
  response into a stable taxonomy — `SERVICE_VALIDATION` (the only evidence-bearing class),
  `GUARD_AUTH`, `SERVICE_PREREQUISITE`, `INFRASTRUCTURE`, `SERVER_FAULT`, `ACCEPTED`, `UNKNOWN` —
  and each control declares the class **and the specific rule** it must produce. Anything else,
  including anything unclassifiable, fails the run.
  The structural half of the classification is the HTTP status, which upstream assigns by exception
  type (validation → 400, prerequisite/admission → 403, guard → 401/403/413/503), so "403 is never
  evidence" holds independently of message wording; prose only sharpens the failure message, and
  message drift degrades to `UNKNOWN` (a failure) rather than to a false pass. `upstreamCode` is
  wired for the structured error code YAAA has been asked to emit, and takes precedence when present.
- The reviewer's four real 403 bodies are pinned as regressions, alongside a **mutation baseline**
  that re-runs the old predicate and demonstrates it accepted all four.
- **All four on-chain controls now assert the revert they exist to demonstrate**, by 4-byte
  selector: `Registry.AggregateCreditUpliftExceeded`, `BLSAggregator.SignatureVerificationFailed`,
  `BLSAggregator.GuardianExitBlockedBySlash`, and — for the post-slash liveness view — an explicit
  `false` or one of the reverts that mean the signer set is no longer a valid quorum. Selectors are
  **derived from the vendored ABI** (`errorSelector`), never hand-typed, so a renamed or removed
  upstream error is a loud startup failure. This matters precisely because CC-50 **B2** is open: a
  stale ABI also produces a revert, and "any revert counts" would have recorded that as the rule
  firing. An undecodable revert, an unknown selector and an out-of-gas failure all fail.

**The upstream contract pin read another repository's working tree.** It `readFileSync`-ed the
sibling checkout's live copy of the YAAA guard, so the gate flipped red the moment DVT began its
next round, and when green could not say which revision it was green against.

- The pin now reads the guard **out of git at a committed revision** (`git show <rev>:<path>`),
  prints that revision, and refuses a dirty upstream checkout. `REPCREDIT_YAAA_REV` declares the
  expected commit and fails on a mismatch. The real-HTTP suite additionally refuses a `dist/` that
  predates the pinned revision — a stale artifact runs an older guard than the one just verified.
- CI gained a dedicated **`repcredit-yaaa-http`** job that checks out the pinned upstream ref,
  builds it, and runs the suite with `REPCREDIT_YAAA_HTTP_TEST=1`: a missing checkout, a missing or
  stale artifact, or a node that will not boot now **fail** instead of skipping. `docs/RELEASE-CHECKLIST.md`
  requires the same command pre-release.

**Synced to YAAA `df9c8a35`: the auth preimage is now v2.** Upstream binds the method and the
request target into the HMAC and versions the scheme header; there is no v1 fallback. The client
sends `X-RepCredit-Scheme: v2` and signs `v2\nMETHOD\nREQUEST-TARGET\nTIMESTAMP\nRAW-BODY`,
byte-for-byte with `buildRepCreditAuthPreimage`. The preimage field order is pinned against the
committed upstream source, and the real-node suite proves the client gets through the live v2 guard
(including a token minted for a different endpoint being refused). Nothing here was anticipated
ahead of upstream: the SDK does not invent schema versions.

Also picked up upstream's **devnet escape** for key isolation: local Prague runs pass
`REPCREDIT_NO_PRODUCTION_AGGREGATOR=true` (upstream refuses it on any chain carrying real
deployments), while Sepolia now **hard-fails at startup** unless
`REPCREDIT_AUDIT_BLS_AGGREGATOR_ADDRESS` is set — guessing that address is the failure mode DVT
just closed. `REPCREDIT_FORBIDDEN_AGGREGATORS` is forwarded when set.

Smaller items from the same round:

- `sanitizeError` now scrubs the per-node experiment secrets explicitly. They are bare 64-character
  hex with no `0x` prefix, so the existing `0x`-anchored rule never matched them.
- `failure.json` is written **before** the redaction sweep instead of after — it was the one file
  on the failure path the redactor never saw.
- Retry tokens no longer depend on `Date.now()` advancing: two attempts inside the same millisecond
  over the same body produced an identical preimage, hence an identical token, which the node
  rejects as a replay — a retry that could never succeed.
- `check:abi-drift` now prints, for every verified contract, the upstream artifact path and the
  **sha256 of its normalised ABI**. "checked 30" only means something if the run can name its inputs.
- The `MUST_VERIFY` failure is **no longer gated on strict mode**. `check:abi-drift` — the command
  people actually type — could exit 0 with `Registry`, `BLSAggregator`, `DVTValidator` and
  `SuperPaymaster` all uncompared, which is the same false signal strict mode exists to remove.
  There is no acceptable state in which those four go unverified.

### Tenth round (CC-50 `[from:docs]` on a73c8ec7) — measure the returndata, do not ask the ABI

**The named decode could not see the hazard it documented (HIGH).** Round nine replaced the bare
array in `security-controls.json` with a named object, but it still obtained the value through
`publicClient.readContract(<old vendored ABI>)` and then checked what viem had *already* decoded.
An independent reviewer measured that this is structurally blind to the 5 → 7 reshape it was
written for:

* the ABI-shape check compares the OLD vendored ABI against the OLD reviewed names — and they
  match, because the ABI is exactly what this repo reviewed. It is the *contract* that changed;
* the arity check compares viem's already-truncated 5-member result against 5 — and that matches
  too, because viem decodes seven static words as five without erroring.

Both guards passed, and the evidence file received `fraudProofHash`'s bytes under the name
`deadline`, `deadline`'s under `status`, and so on — worse than the bare array, because the wrong
values now carry authoritative names. Not hypothetical either: the runner deploys with
`forge script` from the sibling `../SuperPaymaster` working tree, which already carries the
7-output struct.

`scripts/repcredit/evidence-structs.ts` (replacing `guardian-slash-case.ts`) stops asking the ABI
what shape the answer was and measures the answer instead — `encodeFunctionData` +
`publicClient.call` for RAW returndata, then, **before any decoding**:

1. the returndata must be a whole number of 32-byte words;
2. the vendored ABI's outputs must still be exactly the reviewed **names AND types**, in order
   (round nine compared names only, so a `uint64 deadline` → `uint256 deadline` widening was
   invisible to it);
3. when every reviewed output is statically sized, the word count must **exactly equal** the
   declared output count. Five declared against seven received aborts the whole runner;
4. only then `decodeFunctionResult`, mapped by name, with every member checked against its
   declared type and value domain.

Step 3 is the load-bearing one, and it is the only claim that holds with certainty: the ABI
encoding of N static outputs *is* N words. For a tuple with a dynamic member no such equality
exists, so `roleLocks` (whose `metadata` is `bytes`) is covered by steps 2 and 4 only — stated
here rather than implied.

**The same treatment for the two neighbours in that evidence section (LOW).**
`guardianExitRequests` and `roleLocks` no longer land in the JSON as positional arrays, and the
post-slash negative control reads `lock.amount` instead of `lock[0]` — a positional read of a
*negative control* silently checks the wrong member the moment the struct is reordered.
`roleLocks.amount` is asserted to be a `uint128`-domain bigint and `metadata` even-length hex.

**Regressions, including a real-chain one (26 tests in 2 new files; the provenance suite grows
33 -> 38).** The round-9 decoder shipped broken
precisely because it was only ever exercised with hand-built JS values, and the bug lives in what
*viem* does with returndata the ABI does not describe. So `evidence-structs.anvil.test.ts` installs,
via `anvil_setCode` on a real chain, a contract that always returns the seven static words of the
4.8.0 struct, and drives real viem at it:

* `readContract` with this repo's 5-output ABI is **shown to succeed** and to hand back
  `fraudProofHash` in the `deadline` slot — the bypass, measured rather than described. If viem ever
  starts rejecting it, that assertion fails and this paragraph stops being true;
* `readNamedStruct` on the same address with the same ABI **throws** before decoding;
* a matched 7-output ABI + 7-field reviewed constant reads the right values off that same contract,
  so the refusal is about the mismatch and not about strictness — that is the positive case B2's
  re-vendor will land, proved now rather than promised;
* the shipped ABI still reads a real 5-word contract correctly (no false positive), and a codeless
  address is a failure rather than an all-zero struct.

**Mutation-verified** (repo file restored byte-identical, sha256 re-checked): disabling the word
count turns 6 tests red including the real-chain one; disabling the name/type comparison turns
exactly 3 red; disabling the per-member domain check turns exactly 1 red. Each is independently
load-bearing. Note that the domain check *also* happens to catch this particular 5 → 7 payload (a
`bytes32` landing in a `uint64` slot overflows), so the test that pins the failure asserts the
word-count message specifically — a shifted value that still fits its slot would sail past the
domain check.

**Three gate-honesty fixes (LOW / INFO).**

- `--strict` together with `REPCREDIT_UPSTREAM_ARTIFACTS=absent` now **exits 1 immediately**. Those
  two assert opposite things — the variable *declares* that an environment has no sibling upstream
  checkouts, strict mode *requires* every must-verify ABI to be compared against one from a clean
  pinned checkout. A reviewer measured that the combination could not produce a false green today
  (strict already fails on the missing `out/` dirs), which is exactly why it was worth fixing: the
  exclusion was a property of the current control flow, enforced for release by one line of prose.
  It is now an impossible state.
- **CI runs `lint:repcredit` directly** as a required step. `pnpm run lint` wraps `pnpm -r lint`
  first, which is a **no-op** in this monorepo, so wiring the wrapper in would have added a green
  step that ran no linter. The scope now also includes `scripts/repcredit-e2e.ts` itself (16 files,
  0/0). Two rules are enabled, so read the green as "these two rules hold".
- The **realpath escape check** and the `mustVerifyFullyAttributed` guard are recorded as redundant
  defense-in-depth, not as load-bearing links. A reviewer's mutation matrix showed neither is ever
  the *only* failing check in any constructible shape — reverting the round-9 `lstat` fix back to
  `stat` still leaves both symlink shapes fail-closed. The chain that carries the guarantee is:
  pinned-and-clean checkout → the path is a regular blob in that revision → the working-tree bytes
  equal that blob → the artifact's sole compilation target is that path.

**CI now runs the strict provenance gate against a real pinned upstream.** The right fix was not to
add `check:abi-drift` to the existing job — with no sibling checkouts it compares nothing and exits
0, the misleading green the gate exists to remove — but to give it its inputs. The new
`abi-provenance` job checks `AAStarCommunity/SuperPaymaster` out at the reviewed revision
`03713feb`, initialises the `contracts/lib` submodules, `forge build`s it, asserts the checkout is
clean and at that exact sha, and runs `pnpm run check:abi-drift:strict` with the SDK as a sibling.
All four `MUST_VERIFY` contracts come from that one repo, so the must-verify chain is fully
exercised. It is a separate job for the same reason as `repcredit-yaaa-http`: an upstream outage
must read as "the upstream gate failed", never as "everything is green".

**What that job has and has not been measured to do.** An earlier, interrupted round-10 session
left a paragraph here claiming the job's steps had been reproduced locally against a fresh clone at
`03713feb` with a quoted exit code and output. That claim is **not carried forward**: it could not
be re-verified in this session, and reproducing it would have meant moving the sibling
`../SuperPaymaster` checkout off its current revision, which this round is not permitted to do. So,
precisely:

* the **gate** is exercised hard — `scripts/repcredit/abi-drift-provenance.test.ts` builds real git
  repos with real solc-shaped metadata and runs the real script against them, including a
  clean-and-pinned baseline that passes `--strict`;
* the **`ref` literal** is now bound to `scripts/upstream-abi-pin.json` by unit tests (below), in
  both the SuperPaymaster and the YAAA job;
* the **job itself has never run** — no `forge build` of `03713feb`, no GitHub-hosted execution. Its
  first run may well need fixing (toolchain versions, submodule paths, build time). A red first run
  should be read as this job being wrong, not as the pin being unattributable.

> **CORRECTION, 2026-09-05 (PR #364).** Scope: **every mention of `03713feb` anywhere in this
> `[Unreleased]` section**, not just the paragraph above — the narration is kept as written because
> it was an honest account of that round, but two of its statements must not be read as current, and
> one was never true. (The first draft of this block said "the narration above", which left the two
> later mentions at lines ~332 and ~415 outside its reach; #364 review caught that.)
>
> * **`03713feb` was already wrong when this was written.** The same commit that added this text
>   (`e4439dda`, PR #329) created `scripts/upstream-abi-pin.json` with
>   `d651646aee98e8b22c8abe5af079bd4bb0a35728`, and set the workflow `ref` to it. Every mention of
>   `03713feb` in this section names a revision the job never checked out.
> * **"the job itself has never run" was true then, and is not now.** Measured over the five most
>   recent CI runs that reached it (`main`, `chore/followups-*`, `feat/T1.2.1-*`, `feat/T2.1.1-*`):
>   **5/5 `success`, ~3m36s–4m21s each**, including on `main`.
> * **So the instruction it ends on has inverted.** "Read a red first run as this job being wrong"
>   followed correctly from a job with no track record. It now has one, so a red here is more likely
>   a real finding — and that advice would send the next person to debug the runner while the gate
>   reports an actual drift. Read a red as a finding first; suspect the job only after its own
>   inventory line shows it compared nothing.
>
> None of this changed by itself, nothing failed, and the advice quietly reversed. That is the point
> worth carrying forward: **a correct instruction does not announce itself when its premise expires.**

What *is* observable about B2 from here: the strict gate is red on a developer's machine because the
sibling working tree has moved ahead of the pin — `fc0ca825` in round 8, `fcc205ee` in round 9,
`e8a8ac5b` now, all within a day — and not because of anything this round added.

**Three unit tests bind the workflow to the pin file.** The `ref` literals in both checkout jobs
must equal `repos.SuperPaymaster.revision` and `services["YetAnotherAA-Validator"].revision`, and
the `abi-provenance` job must run the **strict** variant with no `REPCREDIT_UPSTREAM_ARTIFACTS` key.
The strict gate already refuses a checkout whose HEAD is not the pinned revision, so a drift could
never produce a false *green* — but it could only say so several minutes into a CI run, and the
natural fix under that pressure is to edit whichever of the two literals is easier to reach. These
make the disagreement local and immediate. Falsifiable, measured: pointing the workflow at
`e8a8ac5b` while the pin says `03713feb` turns the first red; downgrading `check:abi-drift:strict`
to the lenient script turns the third red.

**A disabled guard was found in the inherited working tree, restored, and given the regression it
never had.** `scripts/check-abi-drift.ts` carried `if (false && !stat.isFile())` — a mutation probe
from the interrupted session that was never reverted. It is restored byte-identical to the committed
form. The reason it survived is the part worth recording: **the entire 34-case provenance suite
still passed with that link disabled.** A symlink is refused one line earlier and a regular file
never reaches it, so no existing fixture could tell the guard was gone.

`worktree-source-is-directory` is the shape that reaches it: the pinned revision holds an ordinary
blob at the pinned path, and the working tree has a directory there. Note what the case actually
shows — with the link removed the run *still* exits 1, because the byte comparison further down
calls `readFileSync` on a directory, gets `EISDIR`, and reports `WORKTREE SOURCE MISSING`. So this
link is **redundant for the verdict and load-bearing for the diagnosis**, and the test asserts the
*label*, not the exit code. Measured: restoring the `false &&` turns that case, and only that case,
red. It belongs in the same honest category as the realpath check below — a fourth guard that
sharpens the message rather than a fourth independent way to fail closed.

### Ninth round (CC-50 `[from:docs]` on ed662994) — the pinned revision must actually CONTAIN those bytes

**"In the repo" was a string prefix, and the read followed symlinks (MEDIUM).** Round eight settled
WHICH path a must-verify artifact must have been compiled from. Whether the pinned *revision*
contains the bytes at that path was still decided by
`path.resolve(repoRoot, rel).startsWith(repoRoot + path.sep)`, after which `fs.readFileSync`
followed whatever the path pointed at. An independent reviewer committed
`contracts/src/core/Registry.sol` as a **symlink to a file outside the repo** and measured
`--strict` **exit 0**, the unconditional PASS, and
`Attributed to committed upstream revision(s): SuperPaymaster@…` — over a revision that contains
only the link. solc hashed the target, the gate re-hashed the same target, and every link in the
chain agreed.

Attribution is now **proved**, not inferred. For every source of a must-verify artifact:

1. `lstat` (never `stat` — following the link is the bypass): the working-tree entry must be a
   **regular file**. A symlink is refused for what it *is*, not for where it points, so the
   in-repo-target variant is refused too — a `realpath`-prefix mitigation alone would pass that one.
2. `realpath` of the file must be under `realpath` of the repo root, catching a link anywhere in
   the chain of parent directories.
3. `git ls-tree -r <pinnedRevision>` must record that path as a **regular blob** (mode
   `100644`/`100755`). Mode `120000` (symlink) and `160000` (submodule gitlink) are refused: `git
   show <rev>:<path>` prints a symlink's target text quite happily, so the mode has to be read
   explicitly rather than inferred from content.
4. `git cat-file blob <oid>` — what `git show <rev>:<path>` yields — must be **byte-identical** to
   the working-tree file this run read.

Only then is `metadata.sources[path].keccak256` compared, and it is compared against the **pinned
blob's** bytes rather than whatever the working tree handed over. Any failure keeps the entry out of
`verified`, so it never counts as coverage, the contract lands in `MUST-VERIFY PROVENANCE
INCOMPLETE`, `--strict` fails closed, and the `Attributed to committed upstream revision(s)`
sentence is not printed (`SOURCE NOT ATTRIBUTED TO PINNED REVISION: <label>`).

- **Submodules are followed, not refused.** Foundry dependencies live in submodules and `ls-tree -r`
  stops at the gitlink, so a direct-entry-only lookup would reject every artifact recording a
  `contracts/lib/**` source — 1 of `SuperPaymaster`'s 31. The superproject's pinned revision *does*
  fix those bytes, through the exact commit id in the gitlink, so the chain stays cryptographic:
  `superproject@rev -> gitlink oid -> blob`. What is still refused is a gitlink **at** the source
  path itself, which is not a file solc can compile.
- **Eight new regressions (33 total in this file).** Six negative: a committed symlink pointing
  outside the repo (the measured bypass); one pointing inside; a regular, correctly-hashing file the
  pinned revision does not track at all (gitignored — clean checkout, HEAD *is* the pin, so the new
  gate is provably the only failing link); a regular working-tree file whose pinned tree entry is a
  symlink; the same with a submodule gitlink; and working-tree bytes the artifact matches exactly
  but the pinned revision does not hold. Two positive: a regular tracked blob, and a source inside a
  pinned submodule. The last three negatives necessarily pin a commit behind HEAD — the only way a
  clean tree can disagree with its pinned tree — so `UNUSABLE CHECKOUT` legitimately co-fires there
  and the assertions name the new gap specifically; the first three have no companion gap at all.
- **Mutation-verified on a copy** (repo file untouched, sha256 re-checked after each round):
  disabling the symlink refusal turns exactly the two symlink cases red; dropping the tree-mode
  check turns exactly the symlink-in-tree and gitlink-in-tree cases red; dropping the byte
  comparison turns exactly the differing-bytes case red; making an absent path resolve turns exactly
  the untracked case red; restoring the old green tick in `--- must-verify ---` turns all six red.
- **Two of the guards are redundant defense-in-depth, not load-bearing links** — recorded as such
  rather than counted (round-10 INFO, from an independent reviewer's mutation matrix):
  * the `mustVerifyFullyAttributed` guard on the attribution sentence changes no test, because
    `--strict` already exits before reaching it. It is kept as a property of the sentence rather
    than of the control flow above it;
  * the **realpath escape check** was never the ONLY failing link in any shape either side could
    construct — including a directory-symlink in the middle of the path, which the byte/pin
    comparison catches anyway. Reverting the round-9 `lstat` fix back to `stat` still leaves both
    symlink shapes failing closed. That redundancy is welcome, but the chain that actually carries
    the guarantee is: pinned-and-clean checkout → the path is a regular blob in that revision →
    the working-tree bytes equal that blob → the artifact's sole compilation target is that path.
- **Measured on the real siblings** (SuperPaymaster `fcc205ee`, pinned `03713feb`; airaccount
  `29caffc7`): `SuperPaymaster` now attributes **31/31** sources (the chainlink submodule source was
  the 1 previously uncovered), `Registry` **17/17** and `DVTValidator` **7/7** — all against the
  pinned revision, not merely against the working tree. `BLSAggregator` reports
  `WORKTREE BYTES NOT IN PINNED REVISION` for its own source because repo:sp is mid-round on that
  file: that is B2, correctly fail-closed, not a false positive.

**Three report / gate honesty fixes.**

- `--- must-verify ---` printed `✅ <name>` for a contract that had merely been **compared**, in the
  same run whose `MUST-VERIFY PROVENANCE INCOMPLETE` block listed that same contract a few lines
  below. It now prints `⚠️  <name> — compared, provenance INCOMPLETE (N gap(s), listed below)`, and
  `❌ … — NOT COMPARED` when it was never checked (round-9 LOW-1). Same shape round-8 LOW-2 removed
  from the `checked` table; this section was missed.
- The **REAL** must-verify pin check `console.warn`-ed and continued on a missing sibling artifact,
  so a run with no upstream checkouts reported `0/4 measured` and stayed **green** — the one
  assertion in that file made against real data degrading into the vacuous PASS the gate exists to
  remove. A missing artifact is now a **failure**, and `measured` is asserted to be 4. An
  environment that genuinely has no upstreams must declare itself with
  `REPCREDIT_UPSTREAM_ARTIFACTS=absent`, which marks the test **skipped** (visible in the vitest
  summary) and never passed; `.github/workflows/ci.yml` sets it on both jobs, release runs do not
  (round-9 LOW).
- `scripts/check-abi-drift.ts` **belonged to no tsc project**, so the `tsc --noEmit --strict` pass
  reported for it in round 8 was not reproducible: under this repo's own `target/lib: ESNext` a Node
  `Buffer` is not assignable to viem's `Uint8Array` parameter and it errored. It is now in
  `scripts/tsconfig.repcredit.json`, so `pnpm run repcredit:typecheck` covers it with the repo
  settings, and the byte paths carry `Uint8Array` throughout (round-9 LOW).

**`guardianSlashCases` 5 → 7 tuple, decoded by name (B2 consumption point).** Upstream reshapes this
struct in BLSAggregator 4.8.0 — `fraudProofHash` inserted at index 1, `verifier` appended. Every
member is statically sized, so calling the new contract with the 5-output vendored ABI would **not**
revert: viem decodes seven words as five and `security-controls.json` records `deadline` where
`fraudProofHash` is. The runner wrote that raw array straight into the evidence file, where nothing
says what any slot meant. `scripts/repcredit/guardian-slash-case.ts` now decodes it into a **named**
object and fails closed on both the ABI shape (the vendored outputs must still be the reviewed names
in the reviewed order) and the returned arity, with five regressions including the exact 4.8.0
layout. This does not pre-empt B2 — no upstream ABI was synced — it makes the re-vendor a reviewed
edit in one file instead of a silent mislabelling.

> **Correction (round 10).** The "fails closed on the 5 → 7 pairing" claim above was **wrong**, and
> an independent reviewer measured it: both of those guards inspect the value viem has *already*
> decoded with the old ABI, so neither can observe that the chain sent seven words. What round nine
> actually delivered was the named object and a forced human review at re-vendor time — real, but
> not the fail-closed property claimed. The file was replaced by
> `scripts/repcredit/evidence-structs.ts`, which measures the raw returndata; see the tenth-round
> entry above.

**Honest note on `lint`.** `pnpm run lint` still runs `pnpm -r lint` first, which is a **no-op**
(`None of the selected packages has a "lint" script`). The real lint is `lint:repcredit`: 12 files,
0 errors, 0 warnings, and `--print-config` shows only **two** rules actually enabled
(`no-restricted-imports`, `@typescript-eslint/no-unused-vars`). Recorded as-is, per
[from:docs] round-9 — not widened in this round.

### Eighth round (CC-50 `[from:docs]` on a9172fd1) — the declaration's PATH must be one this repo reviewed

**Round seven forced the declaration's VALUE and never looked at its KEY (MEDIUM).** A must-verify
artifact had to declare exactly one compilation target whose value is the contract name — but which
FILE that key named was never compared with anything. An independent reviewer measured

```json
"compilationTarget": { "contracts/src/Unrelated.sol": "Registry" }
```

exiting 0 under `--strict` with the unconditional PASS, while `contracts/src/Registry.sol` was never
hashed and did not appear anywhere in the output. This is the same failure as round-6 and round-7 —
a green over zero verified bytes of the contract being released — entered from the key side instead
of the value side. It is not only theoretical: a contract that MOVES leaves exactly this artifact
behind, since the old path is still on disk, still hashes correctly, and now holds something else.
Three such stale shells already exist in the sibling `out/` (test stubs, outside `MUST_VERIFY`).

- `scripts/upstream-abi-pin.json` now pins the **canonical source** of every must-verify contract:
  `contracts[<name>].repo` + `contracts[<name>].sourcePath` — `Registry` →
  `contracts/src/core/Registry.sol`, `BLSAggregator` /`DVTValidator` →
  `contracts/src/modules/monitoring/…`, `SuperPaymaster` →
  `contracts/src/paymasters/superpaymaster/v3/SuperPaymaster.sol`.
- `--strict` requires the artifact's single compilation target to be **byte-exact** that path, its
  value to be the contract name, and the path to be in the **verified source set of that repo's
  clean, pinned checkout**. A missing pin, a pin that is absolute or can escape its repo (`..`), a
  pin whose repo declares no reviewed revision, and a pin belonging to a different checkout than the
  artifact came from all fail closed (`NO PINNED SOURCE PATH` / `PINNED SOURCE PATH INVALID` /
  `MAIN SOURCE PATH NOT PINNED` / `MAIN SOURCE REPO MISMATCH`).
- **Deliberately not** a basename match, not `sourceName`, and not a `contract <Name>` regex over
  the file: the first two are the guesses round seven removed, and a regex reads bytes the artifact
  itself chose — a comment or a string literal satisfies it. It is fine as a sanity check (the real
  positive test does run it) and unfit as the thing a release stands on. A human-reviewed constant
  has no such failure mode, and it turns moving a contract into a reviewable diff in THIS repo.
- **Seven new regressions (25 total).** Six synthetic: the right name on a wrong (but perfectly
  hashed) path; a missing pin; a wrong pin over a correct artifact; a traversal pin; an absolute pin;
  a pin belonging to another repo. Each keeps the whole rest of the chain intact, so the pin binding
  is provably the only thing that fails. One **real**: the four shipped pins are held against the
  actual sibling artifacts — same single target, byte-exact path, recorded source hash, and the file
  on disk really declaring that contract (4/4 measured). Mutation-verified: disabling the byte-exact
  compare turns exactly the three path cases red and restores the reported `--strict` exit 0 +
  unconditional PASS; dropping the pin-shape check turns exactly the missing/traversal/absolute
  cases red; dropping the repo check turns exactly that one red.
- Re-measured on the current sibling `out/` (SuperPaymaster `fc0ca825` + airaccount `29caffc7`):
  **996 of 996** artifacts carrying an object `compilationTarget` have exactly one entry, and the
  four must-verify pins bind with **zero** false positives (`✅ 8 / 7 / 17 / 31 source(s) verified`,
  no `MAIN SOURCE …` line on any of the 30 checked rows). The round-7 note's *915* was the count at
  that time; the total moves with every upstream rebuild, the distribution does not.

**Two report-honesty fixes.**

- A `checked` row whose next line reads `MAIN SOURCE UNDECLARED` used to still print `✅ N source(s)
  verified` — a green at war with its own report, the shape round-7 MEDIUM-2 removed from the PASS
  sentence. It now degrades to `⚠️  N source(s) verified, main source NOT attributed` (LOW-2).
- The `expectedMissing` lenient PASS — a run that already knows it verified less than it looks — was
  the one green path that did not print the `NOT RELEASE-SCOPE CAVEAT` line. All three PASS paths now
  name the non-must-verify gaps (LOW-3), pinned by its own regression.

### Seventh round (CC-50 `[from:docs]` on b2399ebf) — the artifact must DECLARE its own source; the PASS may only speak for what it enforced

**The main source was still guessable (MEDIUM-1).** Round six required a must-verify artifact to
prove *its own* source was verified, but resolved which file that was through a fallback chain:
`settings.compilationTarget` → a **single-key** target (whatever contract it names) → `sourceName`
→ an unambiguous `<Name>.sol`. An independent reviewer measured **four** artifact shapes in which
`--strict` exits 0 and prints the unconditional PASS while `contracts/src/Registry.sol` is never
hashed, because the chain walked past the one authoritative answer and landed on a correctly-hashed
but **unrelated** in-repo sibling:

1. `compilationTarget` has one entry and it names a **different** contract;
2. `compilationTarget` names several targets, **none** of them this contract, and `sourceName`
   points at a verified sibling;
3. no `compilationTarget` at all, `sourceName` points at a verified sibling;
4. `compilationTarget` is a **string** (malformed) — a broken declaration was *weaker* than none,
   since the whole block was skipped and `sourceName` took over.

An artifact that declares a compilation target and does not claim this contract has told us it is
not the artifact for it; guessing past that statement is the bypass.

- For a `MUST_VERIFY` contract the declaration is now the **only** accepted answer:
  `metadata.settings.compilationTarget` must be an object with **exactly one entry**, and that
  entry's value must equal the contract name. Missing, malformed, empty, a single entry naming a
  different contract, several entries, or the contract claimed twice each fail closed as
  `MAIN SOURCE UNDECLARED` / `MAIN SOURCE AMBIGUOUS`. Not "at least one entry that claims it":
  picking the matching entry out of several is the same guess in a smaller disguise, so **one
  correct claim beside an extra unrelated target also fails** (`[from:docs]` round-7 boundary
  correction). Measured across all **915** sibling artifacts on disk, every one has exactly one
  entry — this rejects nothing solc actually emits. The `sourceName` and `<Name>.sol` guesses are
  gone from that path; they survive only for contracts outside `MUST_VERIFY`, which never reach the
  release gate.
- **Six new synthetic regressions** (17 cases total), one per shape. Each keeps the rest of the
  chain intact — clean, committed, pinned upstream; every recorded source in-repo, on disk and
  correctly hashed — and asserts the run still prints `✅ N source(s) verified` with **no**
  `SOURCE HASHES INCOMPLETE` / `NO SOURCE HASHES` / mismatch, so the declaration gate is provably
  the only thing that fails. Mutation-verified: restoring the fallback chain turns exactly the five
  original declaration cases red and nothing else; relaxing "exactly one entry" back to "one
  matching claim" turns exactly the extra-target case red.

**The green sentence contradicted its own report (MEDIUM-2).** Source coverage is enforced for the
`MUST_VERIFY` set only — 26 of the 30 currently checked contracts are outside it — yet the
unconditional PASS claimed *"every artifact hash-matches the sources it records"*. The reviewer
reproduced a single run that printed `GasTokenFactory … ⚠️ 0 source(s) verified, 1 not covered` in
its own `checked` table and then that sentence, exiting 0.

- The unconditional PASS now says **`and all N must-verify artifacts hash-match every source they
  record`** — the claim the run actually enforced.
- Any **checked but non-must-verify** artifact with an unestablished artifact⇄source binding is
  named on its own line: `NOT RELEASE-SCOPE CAVEAT: N further checked artifact(s) … compared by ABI
  only`. It does not fail the gate (it never did), it is no longer swallowed by a blanket claim.
- Pinned by its own regression, and the retired sentence is asserted **absent** from every case
  including the baseline, so it cannot come back. Mutation-verified in both halves: restoring the
  old wording turns the baseline red, dropping only the caveat line turns the scope case red.

### Sixth round (CC-50 `[from:docs]` on 55979499) — source hashes are COVERAGE, not a count

**`sourceCount` counted entries; it did not prove the contract was verified.** Round five made
`sourceCount === 0` a hard failure, but any count `≥ 1` stopped the questioning — the run never
asked *which* file that count referred to. An independent reviewer reproduced two artifacts on
which `--strict` exits 0 and prints the unqualified *"every artifact hash-matches the sources it
records"* while **not one byte** of the `MUST_VERIFY` contract's own source was hashed:

1. **the entry carries no comparable hash.** `verifyArtifactSources` did `sourceCount++` and only
   *then* tested `typeof entry?.keccak256 === 'string'`, so `{ "urls": [...] }` or
   `{ "keccak256": null }` counted as one verified source and the comparison was skipped — the tick
   `✅ 1 source(s)` was printed over a file that was never read.
2. **the count came from an unrelated file.** A source resolving outside the repo was skipped as
   "the dependency's problem", so an artifact whose own `Registry.sol` sits in a vendored/remapped
   tree, next to one correctly-hashed sibling source, produced `sourceCount = 1` and a green run
   with `Registry.sol` itself unverified.

- **Every entry now lands in exactly one bucket** — `verified` / `mismatched` / `unresolved` /
  `unverifiable` (no usable `keccak256`: absent, `null`, or not 32 bytes of hex) / `external`
  (outside the repo the artifact is attributed to) — and **only `verified` counts**. For a
  must-verify contract each non-empty bucket is its own named gap, so an entry that *cannot* be
  compared is reported as un-verified rather than as verified.
- **A must-verify artifact must prove its OWN source was verified.** The main source is taken from
  the artifact's own metadata (`settings.compilationTarget` for this contract name, then
  `sourceName`, then an unambiguous `<Name>.sol`) and must be present in the verified set;
  otherwise `MAIN SOURCE NOT VERIFIED` names it and why. Verifying *a* source and verifying *this
  contract* are different claims, and only the second one licenses the PASS sentence.
- The `checked` table no longer prints a bare `N source(s)`: it reports `N source(s) verified` plus
  how many were **not covered**, and lists each uncovered entry with its reason.
- **Two independent synthetic regressions** in `scripts/repcredit/abi-drift-provenance.test.ts`
  (10 cases total), one per bypass, each asserting *both* halves — that the fixture really
  reproduces the counted-but-unverified state (case b asserts `NO SOURCE HASHES` is **absent**,
  because one source genuinely was verified, which is exactly why counting let it through) and
  that `--strict` now fails without printing the unqualified PASS.

**`pnpm -r lint` was a vacuous gate (INFO-1).** No `packages/*/package.json` defines a `lint`
script, so it printed *"None of the selected packages has a lint script"* and exited 0 — and the
repo-root `.eslintrc.js` cannot be loaded by the installed ESLint 9 at all (CommonJS
`module.exports` under `"type": "module"`), so there was no working lint anywhere to fall back on.
New `scripts/eslint.repcredit.config.mjs` + `pnpm run lint:repcredit` give the files this branch
owns a lint that actually runs (12 files, built from the two `@typescript-eslint` packages already
in `devDependencies`, verified non-vacuous against a planted `parseAbi` import and an unused
variable). Root `lint` now chains into it. Migrating the rest of the monorepo to flat config is out
of scope here and remains open.

### Fifth round (CC-50 `[from:docs]` on 249be89e) — strict provenance can no longer pass on MISSING provenance

**The chain was enforced only where it was BROKEN, not where it was ABSENT.** An independent
reviewer measured two states in which `check:abi-drift --strict` exited 0, ticked all four
`MUST_VERIFY` contracts, and printed the unqualified sentence *"every artifact hash-matches the
sources it records"* — after hashing **zero** source bytes:

1. an artifact carrying no `metadata.sources` (what a tarball, a `solc --abi` dump or a
   non-foundry build produces). `verifyArtifactSources` returned it as `unresolved`, which was
   printed and never set `failed`;
2. an `out/` that belongs to no git checkout at all (a `git archive`, a downloaded CI artifact).
   `repoProvenanceFor` returns `null` for those, and the `NO UPSTREAM PIN` gate filtered on
   `e.repo && …`, so it dropped exactly the entries with no provenance and reported
   `--- upstream revisions (0) ---`.

Dirty and stale were already red; *missing* was the one state left green — the same class as the
`forge clean` → silent skip → vacuous PASS this gate was added to remove, one layer down.

- A `MUST_VERIFY` contract must now satisfy the WHOLE chain — repo → declared pin → clean revision
  matching that pin → artifact → a **non-empty, fully resolved** set of source hashes the artifact
  matches → the vendored ABI sha256 this repo committed. Any missing link is named individually and
  fails strict/release mode (`MUST-VERIFY PROVENANCE INCOMPLETE`). `sourceCount === 0` is a failure
  in its own right: an artifact that records no in-repo source was never verified against anything.
- The unqualified PASS sentence is now **gated on that same condition**, so a run can no longer
  claim a verification it did not perform. Anything less prints `PASS (with caveats)` naming what
  was not established.
- Lenient mode says what it is: it reports the provenance gates instead of enforcing them, and
  every run now ends with an explicit `LENIENT MODE:` line pointing at `--strict` as the release
  gate. Its exit code means "no drift I can attribute", never "release-grade".
- **`scripts/repcredit/abi-drift-provenance.test.ts`** — a synthetic upstream repo + synthetic SDK
  root per case, running the REAL script. Both bypasses are covered precisely, and each case
  asserts BOTH halves: that the fixture reproduces the bypassed state (`✅ 0 source(s)`,
  `--- upstream revisions (0) ---`) and that the run now fails on it. The links that already
  worked — stale artifact on a clean pinned checkout, missing must-verify artifact, real drift —
  are pinned in the same file so a later edit cannot trade one gate away for another.

**The reviewed YAAA revision moved into the repo (LOW-1).** It lived only in
`REPCREDIT_YAAA_REV`, so a local run with the variable unset verified against whatever was checked
out: the local DVT checkout had moved several commits past the revision the report named, all
assertions passed, and nothing said so. It is now
`scripts/upstream-abi-pin.json` → `services["YetAnotherAA-Validator"].revision`, and in
required/release mode (`REPCREDIT_YAAA_HTTP_TEST=1`) that pin is **authoritative** — an env var
that disagrees with it is a hard failure rather than a silent redirect, which also makes a drift
between the pin and the ref CI checks out impossible to miss. A local run may still narrow with
`REPCREDIT_YAAA_REV`, and now prints the resolved revision **and its origin**. The rule lives in
`scripts/repcredit/upstream-pin.ts` as a pure function with its own unit tests, because a guard
resolved once at import cannot exercise both modes.

**`writeContract` joined the real-anvil revert regression (round-4 INFO).** It is the path the
evidence runner actually submits through, it fails inside viem's pre-flight gas estimation — a
different error graph from every read path already covered — and that graph renders the
transaction CALLDATA, which is exactly the bait the old string-scraping extractor took. The case
asserts the extracted bytes are the revert data, are not the calldata or the contract address, and
that both traps really are present in the error (otherwise the assertion is vacuous).
`estimateContractGas` is covered alongside it.

**Recorded upstream staleness (LOW-2, for @repo:sp).** SuperPaymaster's hand-maintained
`abis/DVTValidator.json` is behind its own compiler output: 16 functions vs 18 in
`out/DVTValidator.sol/DVTValidator.json`, missing `createProposal(address,uint8,string,bytes32)`
and `queueSlashWithProof(address,uint8,uint256,bytes)`; last touched in `050f56b3` (2026-06-15).
The SDK vendors from `out/` (verified 18/18 identical), so it is unaffected — but any downstream
reading `abis/` gets the short interface. Noted in the pin file next to the contract.

### Fixed — the negative controls could not fail (CC-50 H1)

Four "this attack must be rejected" controls wrote their sentinel `throw` **inside** the `try` that
was meant to catch the attack's failure. When an attack actually succeeded, the sentinel was caught
by its own `catch`, stringified, and written into the evidence file as if it were the rejection
reason — and the run still reported `status: "passed"`. The controls verified nothing.

- All four sites now decide **outside** the try (`expectCallRejected`): aggregate-uplift cap,
  tampered-score on-chain simulation, guardian-exit-while-slash-pending.
- **Post-slash BLS liveness** was the worst of the four: it read `BLSAggregator.verify(...)`, a
  **bool-returning view**. A slashed guardian set that stayed BLS-eligible returns `true` and never
  throws, so the control could not detect the failure it existed to detect. `expectViewRejected`
  now demands a revert **or an explicit `false`**.
- A rejection is no longer accepted if it was an out-of-gas, transport, nonce or timeout failure —
  those prove nothing about the security property. Reverted receipts must also show refunded gas
  (`assertRevertedNotOutOfGas`), since an out-of-gas tx also lands as `status: "reverted"`.
- Node-side HTTP controls now require a **4xx**: a node that 500s on everything used to make all
  five negative controls "pass".
- `scripts/repcredit/negative-control.test.ts` (19 tests) breaks each guarded property and asserts
  the control throws, including a test that pins the original swallowing pattern as the baseline.

### Fixed — experiment mock ABIs were published to npm (CC-50 H2) and broke the drift gate (B1)

`RepCreditCounterABI` and `MockAgentIdentityRegistryABI` were exported from `@aastar/core` and so
shipped inside `@aastar/sdk/dist`. `MockAgentIdentityRegistry.json` was additionally a hand-written
3-entry subset of a 15-entry upstream artifact, which turned `pnpm run check:abi-drift` from
**exit 0 to exit 1** — a CI hard-gate regression.

- Both ABIs moved to `scripts/repcredit/abis/`, outside every published package, and removed from
  the `@aastar/core` public surface. Verified against the actual `npm pack` tarball: 0 occurrences.
- Both are now **generated** from the upstream foundry artifacts rather than hand-vendored, and
  pinned by content hash. `check:abi-drift` is back to **exit 0**.

### Fixed — cleanup was not fail-safe (CC-50 M2 / M3)

- The staged Sepolia deployment config inside the SuperPaymaster checkout was removed by a
  statement that any earlier throw skipped. A stale file left behind could be silently read as the
  current deployment on the next run, pointing the evidence at the wrong addresses. It is now
  cleared from a shared `cleanup()` reached by every exit path, and pre-deleted before deploying.
- **No signal handling existed.** Ctrl-C bypassed the top-level `finally` entirely, leaving the
  ephemeral BLS node keys in `/tmp` and orphaning anvil plus every YAAA child holding ports
  18547 / 29301+. `SIGINT` / `SIGTERM` / `SIGHUP` now run the same idempotent cleanup.
- `git()` no longer inherits the full `process.env` (i.e. `REPCREDIT_PRIVATE_KEY` and the
  API-keyed RPC URL); it uses the same minimal env as every other child process.

### Changed — [BREAKING-INTERNAL] three Paper7 evidence scripts retired

`packages/analytics/scripts/paper7-exclusive-data.ts`, `paper7_credit_loop.ts` and
`paper7_reputation_credit.ts` now throw on invocation. Each produced invalid evidence: the
coordinator launched a non-Prague Anvil and mixed simulated output with contract results; the
credit loop impersonated contracts and called `recordDebt` directly, bypassing `handleOps`/`postOp`;
the reputation script used a random, non-Registry-bound BLS proof.

- **Replacement**: `REPCREDIT_OUTPUT_DIR=/absolute/new/directory pnpm repcredit:e2e`.
- **Migration guide + output-schema mapping**: `packages/analytics/README.md` ("退役与迁移").
- **Semver: minor, not major.** These are repo-internal scripts; `@aastar/sdk` publishes
  `files: ["dist"]`, so no npm consumer can reach them. Nothing in CI called them either —
  `run_paper7_exclusive_data.sh` invokes `scripts/l4-setup.ts` and
  `scripts/06_local_test_v3_reputation.ts` and never touched the retired three.

### Note — the two evidence pins are semantically identical

Local evidence was frozen at `401552ab`, the Sepolia run at `4077f110`. The only commits between
them (`54bfed13`, `4077f110`) change **where the Sepolia deployment config is written**; the local
path (`deployments/config.anvil.json`) is untouched. The experiment semantics are the same at both
pins — the difference is staging location, not measured behaviour.

## [0.45.0] - 2026-08-18
**SDK Code Integrity Hash**: `691e896e7f57c01bec14ced14aaecda7dad7031e2952389db5df9ad044e403fe`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Committee framing for the cumulative signature family, and the server path that emits it.** `0.44.0/0.44.1` shipped the committee wire in `@aastar/core` (`dvtWire.ts`) — but the cumulative packers in `@aastar/airaccount` are a SECOND implementation of the same concept and were left legacy-only. With `committeeActive() == true` live on Sepolia, **0.44.1's `packCumulativeT2/T3Signature` produces signatures the chain rejects.** This release fixes that path.

### Fixed — cumulative packers were still emitting LEGACY framing (FU-18)

CC-103 named six affected signature types; only the `dvtWire.ts` family (`0x01`/`0x04`/`0x05`) had been converted. Evidence it was real: after dvt flipped `committeeActive=true`, `tier3-composite-e2e` got past node registration and had its `0x05` **rejected** — exactly what this branch's own negative control predicts.

- **[FIX]** `packCumulativeT2Signature` / `packCumulativeT3Signature` accept `committeeSigners` (mutually exclusive with `nodeIds`; neither is an error). The BLS block routes through a shared builder that delegates to `@aastar/core`'s `encodeCommitteeBLSBlock` — **no committee bytes are constructed in `@aastar/airaccount`**, which is the whole point given how this bug happened.
- **[ADD]** `packCommitteeBlsPayload` — the committee counterpart to `packBlsPayload` for the `0x09`/`0x0a` WebAuthn callers. The WA packers themselves need no change: they take a pre-built block and are framing-agnostic.
- **Legacy output is byte-identical.** The pre-existing golden parity vectors pass untouched.
- **`weighted 0x07` deliberately NOT changed.** CC-103 lists it, but it resolves to `WeightedSignatureService` governance calls signed by plain owner ECDSA — no `nodeIds`, no BLS block, nothing to reframe.

### Added — the server tiered-signature path now emits committee framing (FU-19)

Found in self-review: `BLSSignatureService` has chain access and always handed the packers bare `nodeIds`, so under committee mode it silently produced signatures destined for on-chain rejection — the same gap, one layer up. Fixing the packer while leaving this would be fixing the tool and not the caller.

- **[ADD]** `resolveCommitteeFraming` returns `legacy | { committee, validator, treeDepth }`; both tiered paths consume it (raw-P256 `0x04`/`0x05` passes `committeeSigners`, WebAuthn `0x09`/`0x0a` builds via `packCommitteeBlsPayload`). `TREE_DEPTH` is read from the mounted validator, never assumed (CC-103 Q4). Resolved BEFORE the DVT round-trip, so a bad state fails without burning three node calls.
- **[ADD]** `encodeEnrollInCommitteeValidator()` in `@aastar/core`. `enrollInCommitteeValidator()` is an OWNER-only tx the server cannot send; rather than dead-ending, the SDK throws with the target address **and the calldata**, so whoever holds the owner wallet can execute it and retry.
- **[ADD]** Two payload safety checks: a proof length disagreeing with the validator's own `TREE_DEPTH` is refused (on-chain `_verifyMerkle` would reject it anyway); and a committee-set mutation after the proofs were read is refused, because `getMerkleProof` proves against the CURRENT root while the contract verifies the FROZEN `setRoot[e-1]` — surfacing the FU-9 risk at the point it bites instead of shipping stale proofs.

### Security — fail-closed semantics, hardened over four adversarial review rounds

Nothing about the framing decision is inferred from local state:

- **Not the static address book.** An earlier revision used `CANONICAL_ADDRESSES` both as the validator to read and as a "does this chain have committee infra" precondition — so a non-canonical deployment WITH committee infra bypassed the guard entirely.
- **Not the storage record.** `AccountManager.ensureValidatorRouter()` sends `setValidator()` **without writing back**, so an owner can legitimately outdate `account.validatorAddress`; a stale legacy router would mask a real committee one. Reachable through the supported public API, no storage compromise needed. The guard now always reads the account's own on-chain `validator()`.
- **Allowing legacy requires a POSITIVE reason.** Only an ABI-level **zero-data** answer (`ContractFunctionZeroDataError` / `AbiDecodingZeroDataError`) counts as "this validator has no `committeeActive()`", corroborated by `getCode` so an empty response from a codeless address cannot pass as that answer. A **revert is not** that answer — a committee validator reverting on state or access control would otherwise be read as pre-committee. Transport faults, unknown errors and cause-stripped rethrows all refuse to sign.

> **`legacy` framing is NOT deprecated.** Framing is per-validator state. Accounts on the pre-committee whole-set validator (`0x539B…`) stay on legacy permanently — that contract has no `committeeActive()` at all. Treating an unreadable mode as committee would break every legacy deployment.

### Evidence — REAL transaction, not a simulation

`docs/onchain-evidence/fu18-cumulative-committee-framing-2026-08-18.md`

```
EntryPoint.handleOps  tx 0xca6c0b69f80e3622009038a7d586a3cf5c00a316257ca03cc314cbd6a9fa5b75
receipt   status=success  block=11515238  gasUsed=739947
UserOpEvent  success=true  actualGasUsed=877846  actualGasCost=0.002672405766704878 ETH
account   0x0533A3505d26aD19Cfd77Cb57ED835F7a88068A5
framing   COMMITTEE, 3 signers, TREE_DEPTH=14, quorum=2, 1954 bytes (algId 0x05)
```

`UserOperationEvent.success == true` is the load-bearing assertion — a mined tx alone proves inclusion, not that validation passed and the call ran.

Same account, by `eth_call`, with the negative controls:

```
validateUserOp(0x05 committee)                 = 0  ACCEPTED
validateUserOp(old messagePoint format, +321B) = 1  rejected
validateUserOp(LEGACY framing under committee) = 1  rejected
```

The last one is what makes the design provable: same signers, same aggregate, packed legacy → rejected. Without it, the positive would be consistent with the account ignoring framing entirely.

**Gas shape** (committee costs materially more than legacy): `verificationGasLimit` 900k — k Merkle proofs on top of the BLS pairing; `preVerificationGas` 200k — a 1954-byte signature is expensive calldata.

### Tests

`@aastar/airaccount` 884 → **917**, `@aastar/core` **529**. 22 packer tests use hand-built golden bytes derived from the CC-103 wire spec (comparing against the encoder they delegate to would be tautological) plus exact per-field offsets and 7 malformed-signer cases. 22 guard/FU-19 tests cover all three chain reads, stale-record divergence, both zero-data shapes, `getCode` three ways, and 11 fail-closed paths — the revert case is mutation-verified.

## [0.44.1] - 2026-08-18
**SDK Code Integrity Hash**: `3be811fca2b6fe5463a2e860fc8fc88f7d3394c9770a4f167536919be80e5311`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Test + on-chain-evidence release for the CC-103 surface. NO runtime code changed relative to 0.44.0** — `git diff v0.44.0..v0.44.1 -- 'packages/*/src/**'` touches only `.test.ts` files. Cut so the evidence has a citable tag.

### Added — coverage for what 0.44.0 shipped untested (#321)

0.44.0 introduced a whole module (`actions/committee.ts`), a config environment and four vendored ABIs with no tests of their own. `@aastar/core` 494 → **529** tests. Every assertion was mutation-checked — a test that cannot fail proves nothing.

- **[TEST]** `actions/committee.ts` (16). A stubbed `PublicClient` that records **how** it was called: `perSignerBytes` must derive from the CHAIN-read `TREE_DEPTH` (asserted at 14 **and** 20, so hardcoding 512 fails — CC-103 Q4 is the point of reading it); `getCommitteeState` pins every read to ONE block so the fields cannot straddle an epoch rollover; the `requiredQuorum` sentinel surfaces as `quorumUsable=false`; `fetchCommitteeSigners` keeps each signer's OWN slot/proof (a mix-up yields a well-formed payload whose proofs authenticate the wrong signers); `assertCommitteeSubmittable` reports committee-off BEFORE enrollment. Mutations confirmed red: unpin the block · hardcode `perSigner=512` · `quorumUsable` always true · force `slot=0`.
- **[TEST]** `DVT_CONFIG.testnet-local` (5). The load-bearing one asserts **the nodeIds are IDENTICAL to sepolia's** — a local stack must sign with keys REGISTERED on the validator, so minting fresh ids makes every aggregate unverifiable and registering them would enlarge the shared production validator's node set. The test exists so that "fix" cannot be made silently. Also locks `relay:false`.
- **[TEST]** `COMMITTEE_STACK_ADDRESSES` (4), including one asserting it stays SEPARATE from canonical.
- **[TEST]** ABI exports (10). Vendored ABIs fail silently, and `abi:sync` cannot see `AAStarAirAccountV7` at all because it sits in `KNOWN_DRIFT` — which is exactly what hid `enrollInCommitteeValidator` going missing. Asserts the committee reader's functions, **both** CC-104 epoch controls (`setEpochLength` AND `snapshotEpoch`), the merged Extension surface, and the CC-89 guardian-slash additions.
- **[E2E]** `cc103-committee-e2e` now drives the reader module against the LIVE validator — unit tests stub the client, which by construction cannot catch an ABI mismatch or a changed return shape. 13/13 PASS, including that the fetched proofs fold to the live `runningRoot` and that `assertCommitteeSubmittable` genuinely REFUSES while committee mode is off.

### Fixed — the last two red evidence runners; **20/20 now pass**

- **[FIX]** `dvt-realnode-e2e` pinned `EXPECTED_VERIFIER` to the v0.20.0 verifier while canonical's algId-0x01 verifier moved to `0x539B…` at v0.27.0. The old contract is still live on-chain, so the pin was aimed at a *superseded* target — exactly the case the guard exists to put in front of a human. Retargeted deliberately, **guard kept**. It then could not reach any node because it read `getDefaultDvtNodes`, a second node list `AASTAR_DVT_ENV` cannot switch; now reads `DVT_CONFIG`.
- **[FIX]** `v0.23.0-row10-handleops` drove account `0xA063c7B5…`, `ACCOUNT_VERSION 0.20.0`, which **predates `isValidOwnerAuth`** (v0.23.0, #159): the call reverts, so the DVT owner-gate fails closed with 403 regardless of `ownerAuth` framing — proven by reading both accounts on-chain. Now derives the same current-generation BLS-only account `dvt-realnode-e2e` deploys, so one runner proves that account through `EntryPoint.handleOps` and the other via the `validate()` view. Evidence: handleOps tx `0x7f7d36247ddd976f1cb40c0588470cdaa138f654d1406f3b221003c673e670b7`, `UserOperationEvent success=true`.
- **[FIX]** `dvt.test.ts` depended on `AASTAR_DVT_ENV` being unset. CI never sets it, so this was invisible — but 0.44.0 made `AASTAR_DVT_ENV=testnet-local` the documented way to run DVT E2E locally, turning a theoretical fragility into a likely one. Cleared per-test and restored; verified green with the variable unset, `testnet-local`, and `sepolia`.

### Evidence

`docs/onchain-evidence/cc103-dvt-testnet-local-2026-08-18.md` — committee-wire conformance against the live validator, the DVT regression set on locally-hosted nodes, negative controls, and the mutation results for the signer-identity guards.

## [0.44.0] - 2026-08-18
**SDK Code Integrity Hash**: `b51105a1c2ac049b6257f08346c5c65224a16afa699d1532f9d01f727292650d`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**CC-103 committee per-signer BLS wire + airaccount-contract v0.31.0 upstream sync + CI gate hardening.** (#317, #319; Seeder CC-103/CC-104)

### Added — CC-98/CC-103 per-proposal committee signature framing
- **[ADD]** `@aastar/core` **`encodeCommitteeBLSBlock(signers, blsSig, treeDepth?)`** — the committee framing of the BLS block, alongside the unchanged legacy one:
  ```
  legacy    [nodeIdsLength(32)][ nodeId(32)                          × k ][blsSig(256)]
  committee [nodeIdsLength(32)][ nodeId(32)‖slot(32)‖proof(d×32)     × k ][blsSig(256)]
  ```
  `nodeIdsLength` stays the SIGNER COUNT in the same position — only the stride differs, which is exactly why callers must take the framing from `committeeActive()` and never from the payload shape. **`accountId` is never emitted**: the account prepends `address(this)` itself, and a submitter-supplied `accountId` would let an attacker shop for a favourable committee draw (CC-103 §二).
- **[ADD]** **`CommitteeSigner`** `{ nodeId, slot, merkleProof }`, **`committeePerSignerLength(depth)`**, **`COMMITTEE_TREE_DEPTH_DEFAULT`**, **`assertCommitteeQuorum(k, requiredQuorum)`**, **`COMMITTEE_QUORUM_UNAVAILABLE`**.
- **[ADD]** `encodeDVTAccountSignature` / `encodeBLSAccountSignature` accept **either** `nodeIds` (legacy) **or** `committeeSigners` — never both, never neither. **Legacy output is byte-identical to 0.43.0.**
- **[ADD]** `@aastar/core` committee reads — **`getMountedDvtValidator`**, **`getCommitteeState`**, **`isAccountEnrolled`**, **`fetchCommitteeSigners`**, **`assertCommitteeSubmittable`**. State reads are pinned to a single block so `active` / `requiredQuorum` / `activeCount` cannot straddle an epoch rollover.
- **[ADD]** **`COMMITTEE_STACK_ADDRESSES`** / **`getCommitteeStackAddresses(chainId)`** — the v0.31.0 stack as a SEPARATE group, not a canonical bump: upstream published four addresses while canonical Sepolia carries eleven, so folding them in would silently produce a half-v0.31.0 stack with nothing marking the seam. Every value was read back on-chain before being written.
- **[ADD]** `AAStarCommitteeValidator` ABI (YetAnotherAA-Validator #237).

### Fixed — upstream drift the gates could not see
- **[FIX]** `AAStarAirAccountV7` ABI was missing **`enrollInCommitteeValidator`** and **`proposeGuardianAddition`** while `abi:sync` stayed green — V7 sits in `KNOWN_DRIFT` for its intentional Extension merge, and the whitelist masked genuine upstream additions (same blind-spot class as the #301/#302 name collision). Added surgically; the 33 SDK-only entries are preserved.
- **[FIX]** `AirAccountExtension` + `BLSAggregator` ABIs refreshed — includes CC-89 guardian-slash 4.3.0 (`executeGuardianSlash`, `fraudProofVerifier`, `proposalSignersCommitment`).

### Changed — CI gates stop passing vacuously (#317)
- **[CI]** **`check:addresses`** promoted from advisory to a **hard gate** (it is self-contained and now passes clean on chains 10 / 11155111 / 11155420), and **`check:stubs`** added as a hard gate.
- **[FIX]** `abi:sync` / `check:abi` / `check:abi-drift` no longer print `PASS` when no upstream repo is checked out — measured on a clean checkout, all three used to report success having compared against **zero** artifacts. They now say explicitly that the run verified NOTHING, and **`REQUIRE_UPSTREAM=1`** turns a missing upstream into a hard failure. `docs/RELEASE-CHECKLIST.md` §3 requires that flag. They remain deliberately out of CI (a runner has none of the sibling contract repos) with the reasoning recorded in `ci.yml`.

### Fixed — regression runners
- **[FIX]** `ownerAuth` framing in four evidence runners: the DVT forwards it verbatim to `account.isValidOwnerAuth`, which selects its branch from the leading TAG byte and rejects anything not exactly 66 bytes. They were sending the bare 65-byte signature (`isValidOwnerAuth(raw 65B) = 0xffffffff`, `0x01‖sig = 0xa0cf00cf`, verified on-chain). **The production path was never affected** — `transfer-manager.ts` already uses `packOwnerAuthEcdsa`; only the runners had re-derived the frame by hand.
- **[ADD]** **`DVT_CONFIG.environments["testnet-local"]`** — locally-run DVT nodes, selected with `AASTAR_DVT_ENV=testnet-local`, so DVT-dependent E2E survives the public tunnels being down. The `nodeId`s are **identical** to `sepolia` on purpose: on-chain verification checks the aggregate against the keys REGISTERED on the validator, so a local instance must sign with the already-registered keys. `relay:false` keeps localhost out of the gasless relay pool.
- **[FIX]** `tier3-composite-e2e` pins each node's reported `nodeId` to the id `DVT_CONFIG` holds for that endpoint, rejects duplicate ids, and **rejects duplicate signature bytes** — BLS is deterministic over `(key, message)`, so one key behind two `nodeId`s yields byte-identical partials. That last case is the one the chain cannot see: `registerPublicKey` enforces only `!isRegistered[nodeId]`, so `Σpk = 2·pk₁` against `2·sig₁` pairs and would validate green with a single signer. (The repeated-**id** form was already blocked on-chain by `AAStarValidator.sol:236-242`.)
- **[FIX]** `x402-direct-settle-e2e` derived its nonce from constants only, so every run produced the same value — the first execution consumed it and every run after reverted `NonceAlreadyUsed()`. Fresh nonce per run; the facilitator's custom errors are declared so a revert reports its name instead of a bare selector.
- **[FIX]** `beta1-sponsored-gasless` checks the funder's balance before `depositFor`, so a shortfall reports the numbers instead of a raw `ERC20InsufficientBalance` selector that read like a paymaster failure.

Evidence: `docs/onchain-evidence/cc103-dvt-testnet-local-2026-08-18.md` — committee-wire conformance against the live validator (real Merkle proofs folding to the on-chain `runningRoot`), four DVT runners green against locally-hosted nodes, negative controls, and the mutation results for the signer-identity guards.

Review: PR-daemon + Codex, 5 rounds → APPROVE. Round 4 retracted its own earlier finding (the repeated-id hole was already closed on-chain) and found the real residual one (same key under two `nodeId`s); the release-evidence narrative was corrected rather than softened.

Downstream note: **no breaking changes.** `committeeActive() == false` keeps every existing path byte-identical; committee framing is opt-in via `committeeSigners`.

## [0.43.0] - 2026-07-11
**SDK Code Integrity Hash**: `e672dfe09c63af4e0f0757932bf177eff3e8a29e5a7dc9a1857dc1d97a81794e`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**CC-37 KMS-TEE PoP signer + fix the 0.42.0 browser-bundle regression.** (#311, Seeder CC-37)

### Added — CC-37 KMS-TEE key-less node onboarding
- **[ADD]** `@aastar/operator` **`kmsPopSigner({ url, nodeId, publicKey?, token?, allowUnpinnedKmsKey? })`** — a `popSigner` for `onboardDvtNode` that fetches a Proof-of-Possession from the KMS-TEE `/pop` endpoint (airaccount-kms v0.29.0, live on the A-board) for nodes whose BLS secret key never leaves the TEE. **Safe by default**: it PINS the expected `publicKey` (rejecting a `/pop` response for any other key — the defence against a compromised KMS/MITM registering an attacker's node); addressing by `nodeId` with no pinned key is refused unless `allowUnpinnedKmsKey: true` is set explicitly. On every response it also enforces `popPoint == hashToCurve(publicKey, BLS_POP_DST)`, runs the full pairing check (below), and derives `nodeId = keccak256(publicKey)` locally (never trusting the response).
- **[ADD]** `@aastar/core` **`verifyDvtPop(pop)`** — verify a PoP the way on-chain `_verifyPoP` does, with NO secret key: points on-curve/non-infinity and `e(publicKey, popPoint) == e(G1, popSig)`. Lets a caller fail fast on a bad PoP before spending gas / locking stake. Plus **`dvtPopPoint(publicKey)`** / **`dvtNodeId(publicKey)`** (recompute `popPoint` / `nodeId` from a pubkey, no sk).
- **[TEST]** `tests/regression/onchain-evidence/dvt-kms-onboard-e2e.ts` — gated live acceptance (`kmsPopSigner → onboardDvtNode → registerWithProof` for the A-board KMS-TEE node); runs when `KMS_POP_URL` is set. `@aastar/operator` unit suite +key-substitution-rejection + pairing + off-curve tests (49 pass).

### Fixed — 0.42.0 browser-bundle regression
- **[FIX]** `resolveSigner`'s Foundry-cast path (added in 0.42.0) imported `node:child_process`, which the bundled **`@aastar/sdk/operator`** subpath dragged into browser builds — a broad `export * from '@aastar/sdk/operator'` failed to bundle. The specifier is now computed at runtime so no browser bundler statically sees / externalizes the Node builtin. The Node cast path is unchanged.
- **[CI]** **`pnpm run check:browser`** (`scripts/check-browser-safe.ts`) — a new hard CI gate + mandatory pre-publish checklist item that statically scans every browser-facing subpath's chunk closure and fails if a Node-only builtin (`child_process`/`fs`/`net`/…) is statically imported. This is the pre-publish check the CI was missing (unit tests run in Node; a narrow-import browser smoke tree-shook the leak out). Validated both ways.

Review: Codex + PR-daemon, 3 rounds → APPROVE. The security chain (pin → popPoint convention → pairing → safe-by-default → CI guard) is closed.

Downstream note: **browser consumers of `@aastar/sdk` should bump 0.42.0 → 0.43.0** and re-verify their build. Node-side consumers are unaffected.

## [0.42.0] - 2026-07-11
**SDK Code Integrity Hash**: `0ed6b70c80c5b40ee8a55713191b38bcccd0a28d26a0d0e64eb0b196f4063198`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**CC-36 — one-click DVT node stake + register (`onboardDvtNode`).** (#307, Seeder CC-36; KMS gap → CC-37)

A reusable L2 workflow that gives the SDK's owner/operator keys a single idempotent call to bring a DVT signing node fully on-chain — the packaged form of the on-chain-proven `dvt-register-e2e` flow (CC-17). It does the one thing the DVT-side `register-node.mjs` cannot: stake an unstaked operator.

- **[ADD]** `@aastar/operator` **`onboardDvtNode({ publicClient, operatorWallet, funderWallet?, blsSecretKey | pop | popSigner, dryRun? })`** — composes the existing L1 actions (`tokenActions` / `registryActions` / `dvtOperatorActions`) into one idempotent flow: optional **`funderWallet` "owner 代付"** tops up the operator's ETH + GToken → `approve` → `registerRole(ROLE_DVT)` → `registerWithProof`. **Three PoP inputs** unified on `registerWithProof`: local `blsSecretKey`, a pre-built `pop`, or a `popSigner()` callback (the forward seam for a future KMS-TEE `/pop` endpoint). **Idempotent**: short-circuits an already-registered node, resumes a same-node-unregistered slot, hard-errors on a second/foreign-node conflict. **`dryRun`** performs ZERO writes and returns a `plan`.
- **[ADD]** `resolveEoaAccount` / `resolveEoaPrivateKey` — operator/funder EOA signer resolution from **env** or **`forge cast wallet`** (keystore password via a minimal child env, never argv). BLS node keys stay env/`--bls-secret` (cast can't hold BLS keys).
- **[ADD]** CLI `scripts/onboard_dvt_node.ts` — the `register-node.mjs` peer, one command with `--network` / `--operator-cast` / `--funder-cast` / `--bls-secret` / `--dry-run`.
- **Scope**: local/HSM-key nodes. KMS-TEE key-less nodes need the KMS `/pop` endpoint (BLS sk never leaves the TEE) — cross-repo gap tracked as **CC-37** (@repo:kms), wired via the `popSigner` seam.

Acceptance (live Sepolia DVT validator `0x539B9681…`, `tests/regression/onchain-evidence/dvt-onboard-e2e.ts`): PATH A idempotent no-op · PATH C dryRun zero-tx guard · **PATH B fresh operator + funder 代付 full flow, register tx `0xe4e1de53ced20ceb4c0ffb860256b2d8851cd5f48fe3c1f06a14b15a1a9c3472`**.

Review: Codex — **block-release → resolved** (4 fixes: dryRun now truly no-write; cast password off-argv via minimal child env; ETH gas funding independent of `requireStake`; funds against `max(validator, registry) minStake` with pre-lock fail-fast; `waitSuccess` asserts `receipt.status`). Gates: `pnpm -r build` / `pnpm -r test` all PASS (operator +7 `resolveSigner` unit tests, 34/34).

## [0.41.0] - 2026-07-10
**SDK Code Integrity Hash**: `e3f8697feb3e8e38c793cdd41c9042194c67f454aa4445f61e529c088702ade4`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**CC-30 SDK production-readiness — community xPNTs credibility read API (CC-33) + governance Safe canonical (CC-31).** (#305, Seeder CC-33/CC-31/CC-30)

Two unblocked, expose-only SDK deliverables from the CC-30 audit. On-chain read self-verified against a live Sepolia xPNTs token (dogfood the API, block 11241453).

- **[ADD]** `xPNTsTokenActions` economic-credibility reads (**CC-33**): `credibilityScore` (0–100 `uint8`), `isOverIssued`, `issuedValueUSD`, `backingValueUSD`, `effectiveCapUSD` (`uint256`), plus a **`getCredibility(token)`** aggregator that pins all five reads to a SINGLE block (resolved once) so the snapshot is self-consistent — score can't drift out of sync with the USD fields. Exports the `Credibility` type. The `*USD` fields are 18-decimal fixed-point USD (verified on-chain: `12000e18` = 12000 USD; `formatUnits(v, 18)` to display, **not** wei). Community-token enumeration is already covered by `xPNTsFactoryActions().getAllTokens()`. ABIs vendored in 0.40.0 (CC-28) — no wrapper logic.
- **[ADD]** `BlockPin` (`blockNumber` / `blockTag`) optional param threaded through `getCredibility` and the five credibility views — deterministic / historical reads.
- **[ADD]** `COMMUNITY_SAFE` canonical constant (**CC-31**) — the Mycelium governance Safe `0x51eDf11f…E114`, same address on OP-mainnet (10) / Ethereum (1) / Sepolia (11155111). The canonical default owner-target for governance write helpers + deploy scripts, and a single source consumers read instead of hard-coding — mirrors `DVT_VALIDATOR_ADDRESS`. (The SDK owns no on-chain contracts; on-chain ownership transfer to this Safe is each contract repo's mainnet deploy action.)

Review: Codex — one Low (pre-fix `getCredibility` didn't pin a block) fixed. Gates: `check:abi` / `check:addresses` PASS; `@aastar/core` 475 unit tests PASS.

## [0.40.0] - 2026-07-09
**SDK Code Integrity Hash**: `d211e8ede40463abba67959141088750d93fe11926c947a517ea0898fa3d8d21`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**CC-30 SDK production-readiness — independent items: upstream ABI sync + config dedup + ERC-20 tier/limit reads.** (#303, Seeder CC-30/CC-27/CC-28/CC-29)

The SDK-side items from the CC-30 production-readiness audit that don't depend on any upstream mainnet deployment. (Mainnet readiness remains blocked upstream: OP-Mainnet still runs SuperPaymaster v3.2.2 vs the SDK's v5.4.2 — tracked in `docs/PRODUCTION_READINESS.md`.)

- **[ADD]** `LivenessRegistryABI` — vendored the SuperPaymaster **CC-29** `LivenessRegistry` (DVT liveness) as an expose-only ABI. Clears the `check:abi` completeness gate.
- **[SYNC]** Refreshed drifted ABIs from upstream: `xPNTsFactory` / `xPNTsToken` (**CC-28** over-issuance protection — `issuanceCap` / `backingValueUSD` / `isOverIssued` / `effectiveCapUSD` / `capRatioBps` / `industryScaleUSD` / `setTokenCategory` …), `Paymaster` (`Paymaster__GasCostExceedsCap`), `Registry` (`SBTStatusSyncFailed`). All read getters / admin setters / events / errors → reachable via the ABIs, no wrappers. Clears `check:abi-drift`.
- **[CHORE]** **CC-27** rename: added `AAStarBLSKeyRegistry` (airaccount's renamed Safe-owned key registry) to the abi-sync ignore list — the SDK tracks the YAAA (DVT) `AAStarBLSAlgorithm`, not airaccount's.
- **[ADD]** `GuardStateReader.getTokenGuardState` now reads real per-token limits from the guard's `tokenConfigs(address)` (was a stub returning zeros) — closes the ERC-20 slice of #176 (per-token tier/limit query).
- **[FIX]** `resolveTokenTier` (new) mirrors the on-chain guard `AAStarGlobalGuard.recordTokenSpend` — a token with `tier2Limit == 0` is uncapped **Tier-2**, NOT Tier-3. The token path in `getTokenGuardState` and the authoritative `resolveTransfer` both now use it (previously mis-used the account-tier `resolveTier`, a latent guardian-cosign bug). Also fixed the tier boundary to inclusive `<=`, matching the contracts.
- **[CHORE]** Removed the stale legacy `config.optimism.json` (chain 10) — `config.op-mainnet.json` is the sole authoritative chain-10 config (**CC-30 G10**).
- **[VERIFIED]** Codex 3-round adversarial review → APPROVE (round 2 caught the token/account tier-semantics divergence). Gates: `check:abi` / `check:abi-drift` / `check:addresses` / `check:stubs` / build all PASS; unit tests `@aastar/core` 471 + `@aastar/airaccount` 872 PASS.

## [0.39.4] - 2026-07-08
**SDK Code Integrity Hash**: `d286a9a9faa9bac694362d1b314f54756b6d891e8aa32a9d5f0ef2e7a02418ce`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Sync: SuperPaymaster ABI → v5.4.2 (CC-13 double-slash fix) + `isSlashPending` getter.** (Seeder CC-18)

SuperPaymaster was UUPS-upgraded on Sepolia from v5.4.1 → **v5.4.2** (CC-13 double-slash fix). **The proxy address is unchanged** (`0x09DF0d2e…4DE9`) — this is an ABI-only refresh, no address migration.

- **[ADD]** SuperPaymaster ABI: `isSlashPending(address) → bool` (view), `primeBlsSlashCooldown()`, and event `BlsSlashCooldownPrimed(uint48 floorUntil)` — synced from SuperPaymaster PR #337 / commit 61ec91cb.
- **[ADD]** `superPaymasterActions.isSlashPending({ operator }) → boolean` — authoritative O(1) read of `_pendingSlash[operator]` (added to `ISuperPaymaster`), preferred over reconstructing state from slash events. Used by DVT peer-failover to skip re-queuing an already-pending slash.
- **[NOTE]** Behavior change in the contract (SDK unaffected, informational): the BLS slash cooldown gate now lives in `queueSlash`'s BLS path — within the 1h cooldown window `BLS_AGGREGATOR` calling `queueSlash` reverts `SlashCooldown()`; owner/BLS cooldowns are decoupled.
- **[VERIFIED]** `check:abi` PASS (16/16 SP contracts), `@aastar/core` build PASS, SuperPaymaster unit tests 34/34 PASS. Address book comment updated to note the v5.4.2 impl (`0xe25f88db`) behind the unchanged proxy.

## [0.39.3] - 2026-07-07
**SDK Code Integrity Hash**: `039e5d641444d93e8158034e3fd0c9b799a9e1ac813028a3f54189295a4ec282`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feature: Timelock slash-governance write orchestration + slash-policy calldata encoders (CC-13 batch B).** (#297, Seeder CC-13)

Write side of the multisig slash-governance API (batch A read getters shipped in 0.39.2). Multisig target = OpenZeppelin `TimelockController` (viem-only; not Gnosis Safe). Lets ops move `slashPolicyAdmin` off the deployer EOA and manage the threshold table via `schedule()` → wait `minDelay` → `execute()`.

- **[ADD]** `TimelockControllerABI` (vendored OZ) + `timelockControllerActions(address)` factory: `schedule` / `execute` / `cancel` + `getMinDelay` / `getTimestamp` / `hashOperation` / `isOperation{Pending,Ready,Done}`.
- **[ADD]** `encodeSetSlashPolicyAdmin(newAdmin)` / `encodeSetSlashThreshold(slashLevel, threshold)` — pure calldata encoders for the inner BLSAggregator call routed through the timelock.
- **[ADD]** `@aastar/admin` `SlashGovernance` L3 client composing the timelock + encoders: `scheduleSetSlashPolicyAdmin` / `executeSetSlashPolicyAdmin` / `getSetSlashPolicyAdminEta` + `setSlashThreshold` variants, plus read passthroughs (`getSlashPolicyAdmin` / `getSlashThresholds` / `getMinDelay`). `salt` is caller-persisted (operation id derives from it — reuse the same salt to execute; use a fresh salt for a repeat change); `delay` defaults to `getMinDelay()`.
- **[FIX]** `aggregatorActions.slashPolicyAdmin` return cast `as Promise<Address>` → `as Address` (#295 review Low).
- **[VERIFIED]** Live Sepolia E2E via the SDK API against the deployed OZ `TimelockController` `0x86C86c78…`: `getMinDelay()`==172800, `hashOperation()` id matches on-chain (schedule/execute/eta all key off it), `getTimestamp(id)`==0. Encoder ABI-roundtrip + orchestration tests; Codex-reviewed clean. Full on-chain slash-governance E2E remains gated on ops deploying/handing a timelock as `slashPolicyAdmin`.

## [0.39.2] - 2026-07-07
**SDK Code Integrity Hash**: `636ab7520b09c72f64eca69e0e8ff543ad9c7b0bd4974fdbd1eb468f67404d7a`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feature: BLSAggregator slash-policy read getters + `SlashLevel` enum (CC-13 batch A).** (#295, Seeder CC-13)

Read side of the multisig slash-governance API SuperPaymaster requested on CC-13, so the YAAA operator "governance config" page can render the current on-chain governance state (read-only, zero write risk). Write-side Timelock orchestration is batch B (tracked; multisig target = OZ `TimelockController`, viem-only).

- **[ADD]** `aggregatorActions(blsAggregator)` gains `slashPolicyAdmin(): Promise<Address>` (`slashPolicyAdmin()` view), `getSlashThreshold({ slashLevel }): Promise<number>` (`slashThresholds(uint8)` view), and `getSlashThresholds(): Promise<{warning,minor,major}>` (reads levels 0/1/2 in one call).
- **[ADD]** exported `SlashLevel` enum (`WARNING=0 / MINOR=1 / MAJOR=2`) matching the on-chain `uint8`.
- **[VERIFIED]** Live Sepolia read via the SDK API against the new BLSAggregator `0xF51c…8B13`: `slashPolicyAdmin()` == `0xb5600060…adf0E` (deployer EOA — the #330 hand-over risk this surfaces), `getSlashThresholds()` == `{2,3,3}`. Unit test asserts the exact on-chain call shape + ABI entry (drift guard); Codex-reviewed clean.

## [0.39.1] - 2026-07-07
**SDK Code Integrity Hash**: `561ab2e107aca9f632afd1ce417faa798d143587715df871acd3f849b2b3d16b`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Switch Sepolia BLSAggregator / DVTValidator to the new SP-applied addresses.** (#285/#293, Seeder CC-18)

The SuperPaymaster #329 slash-consensus unification redeployed `BLSAggregator` + `DVTValidator`. The SDK's ABIs for the new 8-arg `verifyAndExecute` (+ `evidenceHash`), `queueSlashWithConsensus`, `slashThresholds`, `setSlashThreshold`, `setSlashPolicyAdmin` were already shipped in 0.37.3 (#285/#286), but the **addresses stayed on the OLD active deployment** because SP swaps its aggregator behind a 24h timelock — cutting over early would have reverted at SP. SP has now executed `applyBLSAggregator()`, so this release completes the coordinated address cut-over.

- **[ADDRESS]** Sepolia `blsAggregator` `0x893b8fb7…6d11` → `0xF51c029879685Ced8fbCfa4b647c2eAe50Cd8B13`; `dvtValidator` `0x9946953a…F593D` → `0x568b1486BFE036e603eA11f0D03Dc47fa62c9E0e`. Updated in `packages/core/src/addresses.ts` (CANONICAL_ADDRESSES) + `config.sepolia.json`; old addresses kept as deprecated comments.
- **[ON-CHAIN VERIFIED]** `SP.applyBLSAggregator()` tx `0x691db4175bcce842beb1e93481573b4e843ea3e4d86793a2f07230cc611bfd26` (block 11216728); `SP.BLS_AGGREGATOR()` == new aggregator, `pendingBLSAgg` cleared, `BLSAggregator.slashThresholds(0/1/2)` == 2/3/3.
- **[GATES]** `check:addresses` PASS, `check:abi` PASS (47 ABIs), full unit suite green, Sepolia business regression 20/20 (L1 11/11, L2 8/8). No logic changes — address-only cut-over.

## [0.39.0] - 2026-07-06
**SDK Code Integrity Hash**: `11dd7a8aea2a13f48ed0da3f5139d5f520ca4912a499009aa0f8e4833b1f5126`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Deprecate the phantom agent-session-key surface — align to the real `SessionKeyValidator` (algId 0x08).** (#282, Seeder CC-16)

airaccount-contract v0.27.0 authoritatively confirmed there is **no `AgentSessionKeyValidator` contract** and **no distinct agent-session algId**: an agent session reuses `SessionKeyValidator` (algId `0x08`) with a scoped `Session`. The SDK carried a phantom `AGENT_SESSION_KEY_VALIDATOR_ABI` (`grantAgentSession`/`delegateSession`/…) whose functions exist on no deployment — calling them produced calldata/reads that revert on-chain (a silent stub).

- **[DEPRECATE]** `SessionKeyService` M7 agent-session methods (`encodeGrantAgentSession`, `encodeDelegateSession`, `encodeRevokeAgentSession`, `getAgentSession`, `isAgentSessionActive`, `getSessionKeyOwner`, `getDelegatedBy`) now **fail closed** (throw a clear "no AgentSessionKeyValidator deployed (#282)" error) instead of emitting reverting calldata. Marked `@deprecated`; use the M6 methods (`grantSession`/`grantP256Session`) with a scoped `Session` for agent delegation.
- **[DEPRECATE]** `AGENT_SESSION_KEY_VALIDATOR_ABI`, `EthereumProvider.getAgentSessionKeyValidatorContract`, and the `AgentSessionConfig`/`AgentSessionInfo` types are marked `@deprecated`. `SessionKeyService`'s 3rd constructor arg (`agentSessionKeyValidatorAddress`) is now optional and ignored.
- **[NON-BREAKING]** Exported symbols are retained (compile-time compatible) for one minor; removal is scheduled for the next major. No caller inside the SDK used these (dead-on-arrival surface).
- **[DOCS]** `ALG_ID` (single source of truth) confirmed matching `AAStarAirAccountBase.sol` 0x01–0x0a exactly; resolves aastar-sdk#282.

## [0.38.0] - 2026-07-06
**SDK Code Integrity Hash**: `e1b7b6f54913689b3f127cf4394b160823ed5e67fd03fd58d44566ac582ce7c9`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feature: DVT node registration SDK API — self-service `registerWithProof` + BLS Proof-of-Possession.** (#279, #288; live on-chain E2E #289)

Operators can now onboard a DVT signing node through a typed SDK call instead of a hand-rolled script, against `AAStarBLSAlgorithm` (the DVT validator; airaccount-contract v0.27.0 / YetAnotherAA-Validator #165 staked-registration path).

- **[FEAT]** `@aastar/core` `buildDvtPop(blsSecretKey)` → `{ publicKey (128B EIP-2537 G1), popPoint/popSig (256B EIP-2537 G2), nodeId }`, plus `encodeG1Point`. The PoP proves knowledge of the BLS secret key via `e(pk, popPoint) == e(G1, popSig)`; the on-chain `_verifyPoP` accepts any non-infinity `popPoint` given `popSig = sk·popPoint`, so the hashed message is a convention (RFC `POP_DST`), not a consensus constant. G2 uses the **c0-first** EIP-2537 layout the pairing precompile expects (golden-vector-locked against the production signer; Codex-verified).
- **[FEAT]** `@aastar/core` `dvtOperatorActions(validator)` — `register` / `registerWithProof` / `syncNode` writes + `isRegistered` / `nodeOperator` / `operatorNode` / `registeredKeys` / `getRegisteredNodes` / `getRegisteredNodeCount` / `requireStake` / `minStake` reads. `registerWithProof` fail-fasts on non-128/256-byte args; `getRegisteredNodes` returns `[]` for an empty validator instead of hitting the contract's "Offset out of bounds" revert.
- **[ABI]** Re-vendored `AAStarBLSAlgorithm.json` to the #165 staked-registration interface (+`registerWithProof`/`syncNode`/`nodeOperator`/`operatorNode`/`requireStake`/`minStake`; removed the legacy aggregator-cache + 2-step-ownership functions, which had no SDK references).
- **[EVIDENCE]** Live Sepolia E2E (`tests/regression/onchain-evidence/dvt-register-e2e.ts`): a fresh operator onboarded to ROLE_DVT, `buildDvtPop` → `registerWithProof` ACCEPTED on-chain (tx `0x216a7ed5…9571ca6d`), `isRegistered==true` + `nodeOperator==operator`. UI (`app/operator/dvt-register/`) is built by YAAA on this API (Seeder CC-17).

## [0.37.3] - 2026-07-06
**SDK Code Integrity Hash**: `fdd05d9e2dadc6fb35c93c0e1a3ea981096d5da096da43dd2537df7e332d55f3`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Sync: BLSAggregator/DVTValidator ABI → SuperPaymaster #329 (slash-consensus unify). ABI only — addresses stay on the OLD deployment until SP applies.** (#285)

- **[ABI]** Re-vendored `BLSAggregator` + `DVTValidator` ABIs to the #329 interface: `verifyAndExecute`
  now takes `bytes32 evidenceHash` (the old 7-arg overload was REMOVED on-chain); new
  `queueSlashWithConsensus`/`slashThresholds`/`setSlashThreshold`/`setSlashPolicyAdmin` + slash events/errors;
  `DVTValidator` +`createProposal(…, evidenceHash)` overload +`queueSlashWithProof`.
- **[FIX]** `aggregatorActions.verifyAndExecute` wrapper now requires + forwards `evidenceHash` (matching the
  new on-chain execute messageHash). Calling the old 7-arg shape would have reverted.
- **[ADDRESS]** BLSAggregator/DVTValidator addresses STAY on the OLD active deployment — SP changes its
  aggregator behind a 24h timelock, so switching before `SP.applyBLSAggregator()` would revert slashes at SP.
  New addresses (`0xF51c…`/`0x568b…`) are noted in `addresses.ts`; switch after SP applies (CC-18, #285).

## [0.37.2] - 2026-07-05
**SDK Code Integrity Hash**: `1c05def2c3480753f7981be310f871fe504383c21255457dd046d80396408111`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: align `ALG_ID` to the on-chain algId map (0x09 collision).** (#282, #283)

- **[FIX]** `ALG_ID.AGENT_SESSION_KEY` was `0x09`, colliding with on-chain `ALG_CUMULATIVE_T2_WA = 0x09`
  (`AAStarAirAccountBase.sol`) — wrong + unused (only `ALG_ID.BLS` is referenced). Removed it; added the
  correct `CUMULATIVE_T2_WA: 0x09` / `CUMULATIVE_T3_WA: 0x0a` so `ALG_ID` matches the contract map exactly.
  No behavior change. The AgentSessionKeyValidator's real signing algId is tracked in #282 (contract-team
  confirmation, Seeder CC-16 — likely the reused SessionKeyValidator 0x08, no distinct algId).

## [0.37.1] - 2026-07-05
**SDK Code Integrity Hash**: `e9f0bb4e1a45174e963110db246904ffa7fde380ccab4ddbf94863684f6369a1`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: device-passkey Tier-3 pre-check algId + refreshed DVT nodeIds.**

- **[FIX]** `GuardChecker.preCheck` for a device-passkey (`useWebAuthnPasskey`) Tier-2/3 transfer now queries
  the WebAuthn cumulative algId (`0x09`/`0x0a`) the account actually approves — not the raw `0x04`/`0x05`.
  `algIdForTier(tier, webAuthn)` gained the WA branch; the raw path false-failed "Algorithm Cumulative T3
  (0x05) is not approved" and blocked device-passkey Tier-3 in `prepareTransfer` (on-chain
  `validateUserOp(0x0a)` was always fine — only the pre-flight blocked). +7 tests. (#256)
- **[FIX]** Refreshed `DEFAULT_DVT_NODES` nodeIds — the DVT operators re-registered via `registerWithProof`
  (`nodeId = keccak256(pubkey)`, YetAnotherAA-Validator #165), so dvt1/2/3 have new keccak-derived ids
  (verified against the live `/gossip/peers` roster). Aggregation was never broken (co-sign reads nodeIds
  dynamically); this updates the discovery-free default. (#270, #281)

## [0.37.0] - 2026-07-05
**SDK Code Integrity Hash**: `ae1776333bc20b6e53a56fc7c1f99b04dd0c19b3e16a90801904987e95dd46cd`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Sync: airaccount-contract v0.27.0 (DVT-unification) — addresses + BLS nodeIds strict-ascending.** (#274, CC-10/CC-12)

⚠️ New factory address — pre-deploy predicted addresses change vs v0.24.0. (Supersedes the npm-published
`0.36.1`, which shipped the Tier-1 `0x02` fix on the older v0.24.0 addresses; use `0.37.0` for v0.27.0.)

- **[SYNC]** Sepolia addresses → v0.27.0 (all six on-chain verified: `FACTORY`/`ACCOUNT_VERSION`==0.27.0):
  Factory `0xf25621DF…`, Impl `0x4a76dEf9…`, Extension `0xEcE87546…`, AAStarValidator/router `0xe68d6A7B…`,
  DVT validator (algId 0x01) `0x539B9681…`.
- **[FIX]** BLS aggregation wire sorts `nodeIds` **strictly ascending** in ALL encoders — `packSignature`
  + the three `dvtWire` encoders — via a single shared `sortNodeIdsAscending` in `@aastar/core` (the
  v0.27.0 DVT validator-unification requires ascending nodeIds). (#274)
- Includes the Tier-1 `0x02` framing fix from `0.36.1` (#273/#275). Codex/PK: no new findings.

## [0.36.1] - 2026-07-05
**SDK Code Integrity Hash**: `50b49ea55a6d62437850dc9f8698e9969021f00194529bcde7568af0fd18d868`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: Tier-1 tiering signature now prepends algId `0x02` (forward-compat with airaccount-contract v0.25.0).**

airaccount-contract v0.25.0 removes the raw-65 ECDSA fallback; a bare 65-byte owner signature is
rejected by tiered (compositeValidator) accounts on that version. `generateTieredSignature(tier=1)`
emitted exactly that.

- **[FIX]** `@aastar/airaccount` `generateTieredSignature(tier=1)` now packs Tier-1 as
  `[algId 0x02][r][s][v]` = 66 bytes, matching the Ledger path and the compositeValidator ECDSA branch
  in `transfer-manager`. KMS/Ledger already emitted `0x02` and are unaffected. (#273, PR #275)
- **[REFACTOR]** Extracted a shared `packEcdsaAlgId(bareSig65)` framer (`migration/viem/bls-packing`)
  used by BOTH the tier-1 path and the compositeValidator ECDSA path, with a strict `isHex` + 65-byte
  length guard so a pre-framed signer sig can't be double-prefixed. (PR #275)
- **[EVIDENCE]** On-chain §4 acceptance proven on the live v0.24.0 account (Sepolia): the new
  0x02-framed Tier-1 sig is ACCEPTED by `validateUserOp` (=0), a wrong-signer 0x02 frame is REJECTED
  (=1). See `docs/onchain-evidence/v0.36.1-tier1-algid-0x02.md`. Probe:
  `tests/regression/onchain-evidence/tier1-ecdsa-algid-e2e.ts`. (#273, PR #276)
- Non-composite ECDSA accounts intentionally keep the raw signature (different account type, not the
  v0.25.0-hardened one). `@aastar/airaccount` suite 856 passed / 7 skipped; Codex-reviewed (2 rounds).

> Note: the raw-65 REJECTION that v0.25.0 introduces cannot be proven on-chain until a v0.25.0 account
> is deployed (the SDK is pinned to v0.24.0); this release makes Tier-1 forward-ready for it.

## [0.36.0] - 2026-07-04
**SDK Code Integrity Hash**: `79db55ef1d26a119b1e35153d1a519d59bf05e0554803a476ffd32147c9993a3`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Sync: airaccount-contract v0.24.0 — security hardening (c/b/d/M-C) + getAddressWithDefaults guardian fix.**

⚠️ New factory address — pre-deploy predicted addresses change vs v0.23.0.

- **[SYNC]** Sepolia addresses → v0.24.0 (on-chain verified): Factory `0xD00bFa57…`, Impl `0xcdDA9180…`,
  Extension `0x80ab91cd…`, AAStarValidator/router `0x10fAfB96…` (NEW), SessionKeyValidator `0x6b044fB2…`
  (NEW, fix-d), AgentRegistry `0x8D7243D2…`. BLS/aggregator/forceExit/delegate/parser unchanged.
- **[ABI]** Re-vendored: Factory (+`getConfigHash`/`hashCreateAccount` #158), Extension (+`isValidOwnerAuth`
  #159); added `isValidOwnerAuth` to AAStarAirAccountV7 (fallback-routed → callable on the account).
- **[FIX]** `getAddressWithDefaults` now passes real `guardian1`/`guardian2` (companion to contract #162:
  the CREATE2 salt folds guardians to block front-run account takeover). Breaking param rename
  `guard/validator` → `guardian1/guardian2`. (#269)
- Security fixes assessed: #163 (weight-raise→guardian-proposal — SDK first-time setWeightConfig path
  unaffected), #164 (block self-call escalation), #165 (validateUserOp tryRecover) — behavioral, no SDK
  signature change. Codex-reviewed; 850/447 tests, 0 failed.

## [0.35.0] - 2026-07-02
**SDK Code Integrity Hash**: `ddad2d06eba8d47a821a40e6a0d282cbcb611a10958ea8e9f87c2396d0be6406`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feature: unified per-segment tier profiles — bake native-ETH + per-ERC-20 (USDC/USDT/custom) ceilings at account birth.** (aastar-sdk#266)

- **[FEAT]** `PasskeyCreateParams` now exposes `initialTokens` + `initialTokenConfigs` — per-ERC-20 guard
  tier limits (`{ tier1Limit, tier2Limit, dailyLimit }`) baked into the InitConfig at birth (pure
  plumbing; the CREATE_ACCOUNT digest already hashes the full InitConfig). Backward-compatible.
- **[FEAT]** `TierProfile` + `resolveTierProfile()` + `REFERENCE_ETH_PROFILES` (beginner/trader/
  conservative): one profile carries native-ETH `{tier1,tier2,daily}` AND per-ERC-20 `{tier1,tier2,daily}`.
  `resolveTierProfile` splits it into the birth-bakeable InitConfig params (ETH daily + all token configs)
  and the native-ETH tier limits (→ `setTierLimits` after deploy). Once airaccount-contract#161 folds
  native ETH tier into InitConfig, the two halves collapse to one `createAccount` with NO API change.
- **[TEST]** +9 tests. Unblocks YAAA onboarding (resolveTierProfile → PasskeyCreateParams + yaaa#417
  deploy-at-birth).

## [0.34.0] - 2026-07-01
**SDK Code Integrity Hash**: `17c430c98a0a8a16752b1c437123c3224b06303d1a8aa99a254caeae09bfb262`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feature: tagged `ownerAuth` for the DVT's `isValidOwnerAuth` check + contract v0.23.0 sync — unblocks device-passkey Tier-3.** (aastar-sdk#261)

⚠️ **COORDINATED breaking change** — ships in lockstep with DVT YetAnotherAA-Validator v1.7.1.

- **[FEAT]** The DVT (v1.7.1) now eth_calls `account.isValidOwnerAuth(userOpHash, ownerAuth)`
  (airaccount-contract v0.23.0, #159). `buildDvtRequest` emits a TAG-prefixed `ownerAuth`:
  device-passkey → `0x02 ‖ packWebAuthnBlob(deviceAssertion)` (the device passkey is the account's
  `p256KeyX/Y` owner factor — no KMS owner ceremony needed, which unblocks B3); ECDSA/KMS →
  `0x01 ‖ 65-byte EIP-191 personal_sign(userOpHash)`. New `packOwnerAuthEcdsa`/`packOwnerAuthWebAuthn`
  + `OWNER_AUTH_TAG_*` helpers.
- **[SYNC]** Sepolia AirAccount Factory/Impl/Extension → v0.23.0 (`0xc5095E3B…`/`0xc8D9803e…`/`0x3Cb68b0c…`,
  on-chain wiring + FACTORY/ACCOUNT_VERSION verified).
- **[FIX]** Legacy `BLSManager.requestNodeSignature` (untagged `{ message }`, no live caller) now fails
  loud — the v1.7+ DVT rejects untagged requests.
- **[TEST]** +6 unit tests; Codex-reviewed (core signing path CLEAN). Evidence
  `docs/onchain-evidence/v0.34.0-tagged-ownerauth.md`.

## [0.33.2] - 2026-07-01
**SDK Code Integrity Hash**: `3d790197ea8d226dda462ec4c22251a76909d1eec6c2166834972af0f3e7dcf0`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: Tier-2/3 strict-KMS ceremony bound to the wrong payload (completes the #259 unblock).**

Supersedes 0.33.1 (Tier-1 double-sign fix). A Codex review of 0.33.1 caught a separate defect it still
shipped:

- **[FIX]** `prepareTransfer`'s `ownerMessageForStrategy` returned `keccak256(messagePoint)` for Tier-2/3,
  so `beginCeremony` bound the strict-KMS challenge to `hashMessage(messagePointHash)`. But after #257 + the
  #258 M1 fix, the ONLY owner signature Tier-2/3 produces is the DVT `ownerAuth` over `userOpHash` (the
  messagePoint signature is skipped). Ceremony committed to messagePointHash while submit signed userOpHash
  → strict-KMS challenge mismatch (400). Now binds to `userOpHash` for all owner-signed strategies.
- (0.33.1) Tier-1 no longer builds a DVT `ownerAuth` (Tier-1 uses no DVT), so a single-use ceremony
  assertion is signed exactly once.

Evidence `docs/onchain-evidence/v0.33.2-ceremony-binding-fix.md`.

## [0.33.1] - 2026-07-01
**SDK Code Integrity Hash**: `13016d95748579be66e6fca38c6066fc1ce34ee2fa0974c1132b988a9b05e2eb`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: Tier-1 double-signed the single-use ceremony assertion — bricked arming / Tier-1 KMS ops.** (aastar-sdk#259)

- **[FIX]** `applySignature` built the #257 DVT `ownerAuth` for ALL tiers. Tier-1 is a raw owner ECDSA
  over `userOpHash` that uses NO DVT/BLS, so the SDK fed the SINGLE-USE WebAuthn ceremony assertion to
  `signMessage` twice (ownerAuth + the Tier-1 op signature), and the KMS (correct anti-replay) rejected
  the reused challenge with 400. Now a `dvtRequest`/`ownerAuth` is built ONLY for Tier-2/3 (which actually
  talk to the DVT); Tier-1 signs exactly once. Principle: one ceremony assertion → exactly one `signMessage`.
- **[TEST]** Regression tests: Tier-1 builds no dvtRequest; Tier-2/3 = exactly one ceremony sign. Evidence
  `docs/onchain-evidence/v0.33.1-tier1-double-sign-fix.md`.

## [0.33.0] - 2026-07-01
**SDK Code Integrity Hash**: `a2537d8768dea9d56d931ec04ca20db6840a202a274e25c1139dad4408dd0ed3`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Two B3-unblocking fixes: DVT node compatibility (#257) + the v0.22.0 guard/tier read regression (#254).**

### #257 — DVT sign format + node discovery (+ P2P-migration seam)
The redeployed DVT (v1.7) rejects the legacy `{ message }` sign body and validates owner authorization
before co-signing; discovery returned 1 localhost node (Tier-3 needs ≥2). This blocked all Tier-3
finalization.
- **[FIX]** `BLSManager.getAvailableNodes`: iterate all seeds and use the EXTERNAL seed URL as the
  apiEndpoint (the peer's registered apiEndpoint is `localhost:400x`), dedupe by nodeId → ≥2 external nodes.
- **[FIX]** BLS sign request: POST `{ userOp (packed RPC), ownerAuth }` instead of `{ message }`.
  `ownerAuth` = the owner's EIP-191 signature over `userOpHash` — a DVT authorization credential produced
  in the SUBMIT flow (`buildDvtRequest`) and threaded as a transport param. It is NOT part of the on-chain
  composite; the composite-signature functions stay pure (P256 + BLS + guardian).
- **[REFACTOR]** The DVT transport is isolated in one method, `_coordinateBlsAggregate` — the
  **P2P-migration seam**. A future self-organizing P2P transport swaps just it, with no change to the
  composite assembly, the tiered packers, or the contract format.

### #254 — guard/tier read regression on v0.22.0 accounts (completes 0.32.1)
- **[FIX]** `AIRACCOUNT_ABI` lacked the standalone `tier1Limit()`/`tier2Limit()` getters (they lived in
  the v0.22.0-removed `getConfigDescription` struct), so `prepareTransfer`'s guard-checker still reverted
  at the tier read even after 0.32.1 fixed the guard-address read. Added the getters; removed the dead
  `getConfigDescription()` declaration.
- **[TEST]** `v022-preparetransfer-guard-read-e2e.ts` — the removed-function regression guard (§4).

**On-chain (live Sepolia)**: SDK discovery → 3 external dvt nodes; SDK `{ userOp, ownerAuth }` → dvt1/2/3
co-sign + aggregate 256B → EntryPoint `validate() == 0`. guard-checker `preCheck` resolves on a v0.22.0
account. Evidence `docs/onchain-evidence/v0.33.0-dvt-compat-and-guard-read.md`.

## [0.32.1] - 2026-06-30
**SDK Code Integrity Hash**: `02df1cc66d00506d97c1a826a37e6603058eb761dfa0103d025439936a69d646`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: guard-read regression that bricked ALL transfers/config on v0.22.0 accounts.** (aastar-sdk#254)

- **[FIX]** `readAccountGuardAddress` (run by guard-checker on every `prepareTransfer` + config op) read
  `account.getConfigDescription().guardAddress`, but **v0.22.0 accounts removed `getConfigDescription()`**
  (only ForceExitModule exposes one, different semantics) → the call reverted → every transfer/config op
  on a v0.22.0 account was blocked. Now reads `guard()` directly (the same value the struct carried;
  already used by guard-state-reader). On-chain verified on a v0.22.0 account: `getConfigDescription()`
  reverts, `guard()` returns the guard address. Evidence `docs/onchain-evidence/v0.32.1-guard-read-fix.md`.

## [0.32.0] - 2026-06-30
**SDK Code Integrity Hash**: `098e4280910dc8316f7810f9a5e0a7105b1c641479ad4c995c24dfe54bd7d87b`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feature: two-phase `prepare`/`submitCreateAccountWithPasskey` — KMS account creation with a separated WebAuthn ceremony.** (aastar-sdk#249)

Closes the KMS gap in 0.31.0's single-method `createAccountWithPasskey`: it works for EOA owners (inline
sign) but DEADLOCKS for KMS owners — the WebAuthn ceremony challenge must commit to the CREATE_ACCOUNT
digest, but the digest depends on nonce/deadline resolved inside the method, so the caller can't pre-make
the assertion. Same reason transfers are two-phase (`prepareTransfer`/`submitPreparedTransfer`).

- **[FEAT]** `@aastar/sdk/kms` → `AccountManager.prepareCreateAccountWithPasskey(userId, params)` →
  `{ createId, predictedAddress, challenge, challengeId?, publicKeyOptions?, nonce, deadline, alreadyDeployed }`.
  For KMS signers begins the ceremony over the digest; the frontend runs `navigator.credentials.get`.
- **[FEAT]** `AccountManager.submitPreparedCreateAccount(createId, { deployerWallet, signerCtx })` → signs
  the prepared digest with the ceremony assertion + relays `createAccount` → deployed `AccountRecord`.
  Re-reads `createNonces` and aborts if it advanced since prepare (the assertion is bound to the old
  nonce's digest); single-use createId (deleted on every exit); per-entry TTL eviction.
- **[REFACTOR]** Inline `createAccountWithPasskey` (EOA) + the two-phase path share
  `_resolvePasskeyCreate` / `_relayPasskeyDeploy` / `_persistPasskeyRecord` (zero logic drift). Exported
  `PasskeyCreateParams` + `PreparedPasskeyCreate` types.
- **[TEST]** 12 passkey unit tests (inline 6 + two-phase 6). Digest byte-exactness proven on-chain
  (`createaccount-relay-passkey-e2e`). Codex §5: caught + fixed a HIGH (re-read nonce) + MEDIUM (single-use
  on failure) + 2 LOW; re-review CLEAN. Evidence `docs/onchain-evidence/v0.32.0-two-phase-create.md`.

## [0.31.0] - 2026-06-30
**SDK Code Integrity Hash**: `6dcbb82886c5e4c9fccfe4bee17fa6b7fa42f75ab88c65a52f44037a1f341982`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feature: `createAccountWithPasskey` — KMS relay-mode passkey-at-birth account creation.** (aastar-sdk#249)

Closes the gap 0.30.0 left: v0.22.0 passkey-at-birth was only proven for EOA owners (DIRECT mode,
`msg.sender == owner`). A KMS owner key lives in a TEE and cannot send a raw tx, so production accounts
need RELAY mode (owner EIP-191-signs the `CREATE_ACCOUNT` digest, a deployer relays + pays gas).

- **[FEAT]** `@aastar/core`: `buildCreateAccountHash({chainId, factory, owner, salt, ownerP256X,
  ownerP256Y, config, nonce, deadline}) → Hex` — byte-exact replica of the factory's internal
  `_getConfigHash` + `CREATE_ACCOUNT` preimage (the part integrators must NOT hand-roll). Returns the
  inner hash; the signer applies EIP-191. `configHashFromInitConfig` exported too.
- **[FEAT]** `@aastar/airaccount`: `AccountManager.createAccountWithPasskey(userId, {ownerP256X/Y,
  p256Guardians?, ecdsaGuardians?, dailyLimit, approvedAlgIds, salt?, deadlineSeconds?}, {deployerWallet,
  signerCtx?})` — `ensureSigner` → `createNonces` → `buildCreateAccountHash` → `signer.signMessage`
  (KMS owner key, EIP-191, signed as raw bytes) → relay `createAccount` via the deployer → deployed
  `AccountRecord`. Fails fast on `guardian == owner` / duplicate guardians (else the predicted address
  could be pre-funded but undeployable).
- **[TEST]** On-chain Sepolia v0.22.0 relay deploy (`docs/onchain-evidence/v0.31.0-createaccount-passkey.md`):
  account `0xC51DBbBb…`, relay tx `0xf6d5f34…`, `p256KeyX()==passkey`, `validator()!=0`, `createNonces
  0→1` — a successful relay deploy proves `buildCreateAccountHash` is byte-exact. Codex §5 caught + fixed
  a HIGH (digest must be signed as raw bytes, not a hex string — KMS path) + a MEDIUM (guardian validation).

> Contract follow-up: airaccount-contract#155 — expose `_getConfigHash` as a public view (drift-safety;
> not a blocker, the on-chain e2e + golden tests pin the SDK replica).

## [0.30.0] - 2026-06-30
**SDK Code Integrity Hash**: `b676f07e0469f20003de75c6920db13ef63abc15e015a91bb7ec6f18f95e191c`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Sync: airaccount-contract v0.22.0 — factory `createAccount`/`getAddress` breaking ABI; passkey + validator at birth.** (aastar-sdk#244)

Minor bump (new factory surface; wrapper changes are backward-compatible so existing callers keep working).

- **[FEAT]** Factory wrapper (`@aastar/sdk/core`): `createAccount` and `getAddress`/`getAddressWithChainId`
  gained OPTIONAL `ownerP256X` / `ownerP256Y` (+ `nonce` / `deadline` / `ownerSig` for `createAccount`),
  defaulting to **direct mode** (no passkey, `ownerSig "0x"`). Passing `ownerP256X/Y` injects the owner
  WebAuthn passkey **at account birth** (no post-deploy `setP256Key`); the validator router is wired at
  birth too (no `setValidator`). New `createNonces(owner)` read helper for the KMS-relay deploy mode.
- **[CHORE]** ABIs re-vendored to v0.22.0: factory JSON (8-arg `createAccount`, 5-arg `getAddress`/
  `getAddressWithChainId`, `createNonces`), the human-readable `AIRACCOUNT_FACTORY_ABI`, and the
  `AAStarAirAccountV7` account ABI (+`validatorRouter()`, `initialize` 4→6 args). `upstream:check`
  reports AirAccount **abis: in-sync**.
- **[CHORE]** Sepolia v0.22.0 addresses (all on-chain verified): factory
  `0x0eb0E7a61d5D9e03bc3578f8C1b0d9f40cc0a5B9`, impl `0x1cE314101E218D28bb6c6D16d6C259A4a1E67578`,
  extension `0xF736C229fE6f0cb9C864A4298E2755b7a0A19691`, agentRegistry
  `0x19d89A661F41c353c119d90F76BB7151E03F0D91`. README pin → v0.22.0.
- **[FIX]** Gasless deploy-inside-initCode now **fails loud** (createAccount direct mode requires
  `msg.sender == owner`, unavailable in initCode) instead of emitting silently-reverting calldata.
  Pre-deployed accounts (the common path) are unaffected; KMS-relay ownerSig tracked in #246.
- **[TEST]** On-chain Sepolia v0.22.0 acceptance (3 paths, evidence `docs/onchain-evidence/v0.22.0.md`):
  WebAuthn passkey-at-birth (`validateUserOp(0x0a)==0`, `p256KeyX()==supplied`), guardian tier-raise,
  raw-P256 `0x05`. Selector-parity unit test + e2e raw-ABI callers updated to v0.22.0.

> Out of scope (separate upstream syncs): KMS openapi 0.27.2→0.27.3, DVT v1.6.0→v1.7.0.

## [0.29.7] - 2026-06-29
**SDK Code Integrity Hash**: `697a060bdd8836d7f6326cb5c9efeb4ce057cafa33e7f7383a5ced8afb011879`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: WebAuthn passkey submit robustness (#240 review).**

Follow-up hardening for the device-passkey prepare/submit wrap shipped in v0.29.6:

- **[FIX]** `submitPreparedTransfer` (WebAuthn path): the one-time prepared entry is now deleted only
  AFTER `generateWebAuthnTieredSignature` succeeds. A DVT-unreachable / guardian-sign failure no longer
  discards it, so the caller can resubmit without re-running `prepareTransfer` + a fresh WebAuthn
  ceremony (consistent with the #237 principle on the WebAuthn path).
- **[FIX]** `BLSSignatureService.generateWebAuthnTieredSignature`: the Tier-3 `guardianSigner` presence
  check now runs BEFORE the DVT `generateBLSSignature` round-trip — a missing guardian fails fast with
  no wasted `/signature/sign` network call.
- **[CHORE]** Moved the `GuardianSigner` / `DeviceWebAuthnAssertion` interface declarations below the imports.
- **[TEST]** WebAuthn submit preserves the prepared entry on an async signing failure (DVT down) → resubmittable.

## [0.29.6] - 2026-06-29
**SDK Code Integrity Hash**: `566c183cd0597b45668192461753cbd184f2e1b789de50a2ed9485eac92f2277`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feat: device-passkey Tier-2/3 prepare/submit wrap — zero manual packing.** (aastar-sdk#234)

Builds on the v0.29.5 WebAuthn packers: integrators no longer hand-assemble the composite. For a
`useWebAuthnPasskey` Tier-2/3 transfer the SDK derives the on-chain passkey factor from the device
WebAuthn assertion, fetches + aggregates the DVT BLS co-signatures, and packs the `0x09`/`0x0a`
composite internally.

- **[FEAT]** `ExecuteTransferParams.useWebAuthnPasskey` — `prepareTransfer` skips the KMS ceremony and
  returns `userOpHash` as the WebAuthn challenge (the frontend runs ONE `navigator.credentials.get`
  with `challenge = userOpHash`). `PreparedTransfer.challengeId` / `publicKeyOptions` are now optional.
- **[FEAT]** `submitPreparedTransfer({ transferId, deviceWebAuthn, guardianSigner })` — new
  `deviceWebAuthn` param (the 3 `AuthenticatorAssertionResponse` fields); `webAuthnAssertion` is now
  optional (the WebAuthn path needs no KMS owner ceremony). Tier-≥2 fail-fast if `deviceWebAuthn` is
  missing; Tier-3 fail-fast if `guardianSigner` is missing.
- **[FEAT]** `BLSSignatureService.generateWebAuthnTieredSignature(...)` + `DeviceWebAuthnAssertion` type.
- The packed composite is byte-identical to the on-chain-verified `tier3-webauthn-composite-e2e`
  (`validateUserOp(0x0a) == 0` on Sepolia v0.21.0). Unit tests cover the routing + fail-fasts.

## [0.29.5] - 2026-06-29
**SDK Code Integrity Hash**: `0092c68ff4b7a762cb9a0e54351a7198413cffe34afbd5a14d22f637e7e6b120`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Feat: device-passkey Tier-2/3 — WebAuthn cumulative signature packers + v0.21.0 address sync.** (aastar-sdk#234, airaccount-contract#147/#148)

Device WebAuthn passkeys cannot raw-sign `userOpHash` (the authenticator signs
`authenticatorData ‖ sha256(clientDataJSON)`), so the deployed v0.21.0 AirAccount verifies the
WebAuthn assertion on-chain (Coinbase `webauthn-sol` / OZ stance) under new algIds `0x09`
(`ALG_CUMULATIVE_T2_WA`) / `0x0a` (`ALG_CUMULATIVE_T3_WA`). This release adds the SDK packing for
that path and syncs the deployment.

- **[FEAT]** New packers (exported via `@aastar/sdk/kms`): `packWebAuthnBlob(assertion, userOpHash)`
  → `abi.encode(authenticatorData, clientDataJSONPrefix, clientDataJSONSuffix, r, s)` (splits
  clientDataJSON around `base64url(challenge)`, verifies `challenge == userOpHash`, decodes the DER
  signature with low-S normalization); `packCumulativeT2WA(waBlob, blsPayload)` →
  `[0x09][waBlobLen u32 BE][waBlob][blsPayload]`; `packCumulativeT3WA(waBlob, blsPayload, guardianSig)`
  → `[0x0a]…[blsPayload][guardianECDSA(65)]`; `packBlsPayload(nodeIds, blsSig)` helper.
- **[CHORE]** Address sync to **v0.21.0** (Sepolia, all on-chain verified): `airAccountFactoryV7`
  `0x3891c6543af966B11F772448228c7eC1906EF382`, `airAccountV7Impl`
  `0x55fcEdC0902f192e4118E682b4f58582eaE78A73`, `airAccountExtension`
  `0x8928E1b549a81303105E2CB15713FE2718e11bb5`, `agentRegistry`
  `0x6C598985B2f5deDFad0F34951147C4b1D37ea582`. No external ABI change (WebAuthn is internal
  `_validateSignature` dispatch).
- **[TEST]** `tier3-webauthn-composite-e2e.ts` — on-chain acceptance on Sepolia: a synthetic WebAuthn
  assertion (software P-256, challenge=userOpHash) + DVT BLS aggregate + guardian, packed as `0x0a`,
  returns `validateUserOp == 0` (ACCEPTED); wrong-challenge negative rejected. Plus packer unit tests
  (round-trip, low-S, challenge mismatch, layout).

> NOTE: the integrator-ergonomic wiring (`submitPreparedTransfer` deriving the WebAuthn blob from the
> device assertion automatically) is intentionally deferred — integrators use the packers directly for
> now (see #234 integration guide); the submit wrapping lands after YAA confirms the flow.

## [0.29.4] - 2026-06-29
**SDK Code Integrity Hash**: `fb593ca9f3c50fad9431c765b9dfc01ebe12874a905a9627fe3aa605e3336e9b`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: Tier-2/3 device-passkey transfers reverted on-chain with `AA24 signature error` (two stacked bugs).** (aastar-sdk#234)

A `useAirAccountTiering: true` transfer above `tier1Limit` produced a UserOperation the deployed
v0.20.3 AirAccount rejected. Two independent defects, both now fixed and verified on-chain (Sepolia):

- **[FIX] Tiering precedence (silent fallback).** A weighted/composite AirAccount can report
  `validator() == address(0)` (validation is in-account via the weight config), which made
  `detectSignatureStrategy` return `useECDSA = true`. `resolveSignStrategy` gated tier resolution on
  `!useECDSA`, so a tier-2/3 op **silently** emitted a single inline-ECDSA (`0x02`, 66 B) signature —
  under-weight for tier ≥ 2 → opaque on-chain `AA24`. An explicit `useAirAccountTiering: true` is now
  authoritative over the ECDSA heuristic (the `!useECDSA` gate is removed; a resolved tier forces
  `useECDSA = false`), and requesting tiering with no `TierGuardChecker` configured now throws loudly
  instead of falling back to inline ECDSA (`packages/airaccount/src/server/services/transfer-manager.ts`).
- **[FIX] Cumulative signature format drift.** The deployed contract (`_validateCumulativeTier2/3`,
  issue #45 Fix 1 since v0.18) recomputes the message point on-chain from `userOpHash` and strictly
  parses the BLS-payload length, so the cumulative format is `T2 0x04 = [P256 r][P256 s][nodeIdsLen]
  [nodeIds][blsSig]` and `T3 0x05 = … [blsSig][guardianECDSA]`. The SDK packer still emitted
  `messagePoint(256) + messagePointSignature(65)` — 321 extra bytes the strict-length parse rejects
  (`AA24` even once a `0x04`/`0x05` is produced). Removed from `packCumulativeT2/T3Signature`,
  `CumulativeT2SignatureData`, and `BLSSignatureService.generateTieredSignature`.
- **[FIX] `submitPreparedTransfer` could not receive the device-passkey P256 signature.** Tier-2/3 needs
  `p256Signature` (the device's P256 `r‖s` over `userOpHash`), which can only be produced AFTER
  `prepareTransfer` returns the hash — but `submitPreparedTransfer` only threaded `guardianSigner`, so the
  two-phase device-passkey flow had no way to supply it. Added `p256Signature?` to `submitPreparedTransfer`
  (threaded into signing like `guardianSigner`) + a Tier-≥2 fail-fast (no gas / no consumed assertion) when
  it is missing.
- **[TEST]** New `tier3-composite-e2e.ts` on-chain acceptance (software P256 + 3-node DVT BLS aggregate
  + guardian, no browser/KMS): the SDK-packed `0x05` composite returns `validateUserOp == 0` (ACCEPTED)
  on Sepolia, while the old `+messagePoint` format returns `1` (REJECTED, with real components — isolating
  the length/format drift). Plus a Tier-1 no-op guard (tiered tier-1 == raw inline ECDSA) and structural
  cumulative-format parity assertions pinned to the contract layout.

## [0.29.3] - 2026-06-29
**SDK Code Integrity Hash**: `fff93b190696af4601b39f6be5110eb1b291a7e3be1dffc23906766f6fb1a1f4`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: `estimateUserOperationGas` masked bundler estimation failures and inflated the prefund (`InsufficientBalance`).**

`EthereumProvider.estimateUserOperationGas` (the AirAccount/KMS server gas-estimation path, bundled into
`@aastar/sdk/kms`) wrapped the bundler's `eth_estimateUserOperationGas` call in a **silent `catch {}`** that, on
any failure, fell through to a flat **4,000,000 (`0x3d0900`) `verificationGasLimit`**. Because that fallback is
fed straight into the submitted UserOperation (`transfer-manager.ts` build path), a failed estimate produced a
hugely inflated required prefund and surfaced downstream as a confusing `InsufficientBalance` — while the *real*
cause (bundler 401 / down / un-simulatable userOp) was swallowed and never logged (aastar-sdk#229).

This was two distinct problems: the **trigger** is caller/environment-side (the bundler estimation call must
actually succeed — bundler URL/API-key/userOp params), and the **SDK defect** is that it hid that failure behind
a magic constant instead of surfacing it.

- **[FIX]** Success path now adds a configurable safety buffer (default **10%**) on top of the bundler estimate for
  `callGasLimit` / `verificationGasLimit` (`preVerificationGas`, the deterministic calldata cost, is left
  untouched) — the dynamic estimate-plus-buffer behavior expected of an SDK
  (`packages/airaccount/src/server/providers/ethereum-provider.ts`).
- **[FIX]** Failure path no longer swallows the error: it `logger.warn`s the **real** bundler error (plus a hint to
  check the bundler URL/key and userOp params) before falling back, so the true cause is visible.
- **[FEAT]** New optional `ServerConfig` fields: `gasEstimateBufferPercent` (default 10, set 0 to disable) and
  `fallbackGasLimits` (default keeps the 4M `verificationGasLimit`, which AirAccount's BLS verification + factory
  deployment genuinely need and some bundlers cannot simulate — now overridable per deployment).
- **[TEST]** `ethereum-provider-rpc.test.ts`: buffer applied to estimate, `bufferPercent: 0` passthrough,
  `logger.warn` invoked on bundler failure (not silent), and custom `fallbackGasLimits` honored.

## [0.29.2] - 2026-06-29
**SDK Code Integrity Hash**: `9e582ff891ef75709f616d5aeb82b864fa67e47567703149b7248789a6ca9901`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Fix: `TIER_PROFILES` weighted-config rejected on-chain by AirAccount v0.20.3 (`InsecureWeightConfig`).**

The three shipped tier profiles (`web3-newbie` / `trader` / `conservative`) and
`DEFAULT_WEIGHT_CONFIG` set `passkeyWeight = 3` with `tier1Threshold = 3`. The account contract's
`_validateWeightConfig` requires **every individual weight to be strictly `< tier1Threshold`**, so
`setWeightConfig` (and therefore `profileSetupCalls`) reverted `InsecureWeightConfig` on-chain —
tiering could not be armed (aastar-sdk#227).

This is **not** a contract bug, and it does **not** contradict the "T1 = one passkey" product model.
"One passkey" is a UX statement: a single WebAuthn gesture causes the KMS TEE to transparently emit
**both** the P256 passkey signature **and** the owner-ECDSA signature. The contract deliberately
forbids any single factor from reaching a tier alone (so the KMS-held owner key must always co-sign,
preventing a stolen passkey from controlling the account). The on-chain rule has existed unchanged
since v0.16.0 (M6.1) — it was **not** introduced by v0.20.3.

- **[FIX]** `DEFAULT_WEIGHT_CONFIG.passkeyWeight` `3 → 2` (`packages/airaccount/src/core/tier/profile.ts`).
  All three `TIER_PROFILES` spread this default, so the single change fixes all of them. The full
  config is now `passkey 2 / ecdsa 2 / bls 2 / guardian 1·1·1, thresholds 3/5/6`, which satisfies
  `_validateWeightConfig` (every weight `< 3`). On-chain proven: `passkeyWeight=2` → `setWeightConfig`
  passes; `passkeyWeight=3` → `InsecureWeightConfig` (aastar-sdk#227).
- **[TEST]** Added a root-cause guard in `profile.test.ts` that validates **every shipped
  `TIER_PROFILE` + `DEFAULT_WEIGHT_CONFIG`** against the contract's exact `_validateWeightConfig` rule
  (non-zero + monotonic thresholds, every weight `< tier1Threshold`). The bug escaped because the
  on-chain evidence test used a hand-rolled config (`tier1Threshold = 4`) and never exercised the real
  profiles; this guard prevents that class of regression.
- **[DOC]** Corrected the stale `passkey = 3` rationale comment in `profile.ts`. The companion
  contract-side doc fix (`AAStarAgentStorageLayout` struct still says "default: 3") is tracked in
  airaccount-contract#146.
- **[FOLLOW-UP]** Tier-band tuning (`tier2`/`tier3`) interacts with the always-present P256+ECDSA base
  weight (=4); making "T2 requires BLS / T3 requires guardian" strict needs `tier2=5/tier3=7` and a
  live T2/T3 transfer-flow verification. Deferred to the contract/product owner — unchanged this release.

## [0.29.1] - 2026-06-28
**SDK Code Integrity Hash**: `6996672d55aaa7891b7515e02c3cf932cf577f52d36092cd3ab1e298c8872fb1`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Upstream sync: AirAccount v0.20.2 → v0.20.3 (gasless self-call redeploy).**

AirAccount v0.20.3 (upstream #140) adds `onlyOwnerOrSelf` to four tier/weight config
functions (`setTierLimits`, `modifyTierLimitsWithGuardians`, `setWeightConfig`,
`modifyTierLimitsWithMixedGuardians`) so they can be submitted as SuperPaymaster-sponsored
UserOps via `execute()`. **Modifier-only change → zero ABI delta**; no SDK API change.
But `ACCOUNT_VERSION`/`FACTORY_VERSION` bumped → bytecode changed → redeploy.

- **[ADDRESS]** `CANONICAL_ADDRESSES[11155111]` AirAccount stack re-pointed to v0.20.3
  (all on-chain verified): impl `0x91Ee5a7…` (`ACCOUNT_VERSION "0.20.3"`), extension
  `0xC3F4Ff…`, factory `0x78775786…` (`FACTORY_VERSION "0.20.2"`, `implementation()→0x91Ee5a7`),
  agentRegistry `0x33B3287…`. The remaining v0.20.0 stack (validators/aggregator/session/
  parsers) was not redeployed and is unchanged. (PR #225, closes #224.)
- **[EVIDENCE]** Full AirAccount business-scenario set re-run on live Sepolia against the new
  addresses — `docs/onchain-evidence/0.29.1.md`: P-256 account-create, P-256 guardian +
  EIP-7212 recovery, mixed-sig guardian + `modifyTierLimitsWithMixedGuardians`, weighted-sig
  + `setWeightConfig`, SuperPaymaster-sponsored gasless, ECDSA social recovery; plus negatives
  (timelock reverts). Both v0.20.3 `onlyOwnerOrSelf` surfaces FEATURE-MET on-chain.
- SuperPaymaster (v5.4.1-rc.1) and launch upstreams re-scanned against fresh `forge build` —
  no SDK-relevant ABI change.

## [0.29.0] - 2026-06-28
**x402 signature-required settlement + DVT-hosted facilitator (live).**

> **BREAKING (x402)** — `FacilitatorConfig.createAuthHeaders` now takes `{ endpoint, body }` and
> returns the headers for that request (was `() => { verify, settle, supported }`), so it can sign the
> exact request bytes (the §4 HMAC). `X402Client.createPayment` also changed signing semantics (below).

- **[BREAKING/FIX] x402 settlement signing aligned with the deployed `X402Facilitator`** (#39, YetAnotherAA-Validator#130):
  - **direct (xPNTs)**: payer signs an `X402PaymentAuthorization` (EIP-712, domain `name="X402Facilitator"`,
    `version="1"`, `verifyingContract=facilitator`); settled via `settleX402PaymentDirect(...,signature)`.
  - **eip-3009 (USDC)**: payer signs a **`ReceiveWithAuthorization`** (was `TransferWithAuthorization`), recipient =
    the facilitator contract, with the recipient-bound derived nonce `keccak256(abi.encode(payTo, maxFee, salt))`
    (the C-03 fix). `extra` now carries `settlement`/`maxFee`/`salt`.
  - `settleViaFacilitator`/`verifyViaFacilitator` default `requirements` to `payload.accepted` and merge its
    `extra`, so the facilitator always receives the settlement fields.
- **[ADDED]** `createX402AuthHeaders(secret)` — the §4 stateless-HMAC auth (`X-X402-Timestamp` +
  `X-X402-Auth = HMAC-SHA256(secret, "${ts}.${rawBody}")`) on `/x402/settle`, opt-in per node.
- **[ADDED]** `DEFAULT_X402_FACILITATORS` — the DVT-hosted facilitator services, now **live** on
  `https://dvt{1,2,3}.aastar.io/x402` (each node a distinct, provisioned operator).
- **[ADDED]** `signX402PaymentAuthorization`, `deriveEip3009Nonce`, `getX402FacilitatorContract/Urls`.
- **[TEST]** Cross-repo conformance: `createPayment` emits **byte-identical** `paymentPayload`+`paymentRequirements`
  (signatures included) to the DVT golden fixtures (`packages/x402/conformance/fixtures.json`), for direct + eip-3009,
  and `createX402AuthHeaders` matches the HMAC vector. **Live round-trip proven**: createPayment → `/x402/verify`
  (`isValid`) → `/x402/settle` → on-chain tx `0x95e41bd1…`, recipient received `amount − feeBPS` exactly (9.8 aPNTs).
  (61 x402 tests; full §4 business regression was run at 0.28.0 and is unchanged by this x402-only delta.)

## [0.28.0] - 2026-06-28
**Upstream sync (4/4): AirAccount v0.20.2 · SuperPaymaster v5.4.1-rc.1 · KMS openapi 0.26.1 · DVT v1.6.0.**

> **BREAKING** — the AirAccount module-governance helpers changed signature to match the
> v0.20.2 mixed-sig (ECDSA + P-256) encoding. See migration notes below (upstream #209).

- **[BREAKING]** `@aastar/airaccount` `ModuleManager.encodeInstall` / `encodeUninstall` and the
  standalone `buildInstallModuleHash` / `buildUninstallModuleHash` now implement the AirAccount
  **v0.20.2** encoding (installModule/uninstallModule relocated to `AirAccountExtension`,
  fallback-routed):
  - `installModule` initData is `abi.encode(uint8[] signerIdxs, bytes[] sigs, bytes moduleInitData)`
    when `sigsRequired > 0`, and raw `moduleInitData` when `sigsRequired == 0` (backward compatible).
  - `uninstallModule` deInitData is **always** `abi.encode(uint8[] signerIdxs, bytes[] sigs)`; the
    module deInit-data passthrough was **removed** upstream, and uninstall now needs
    `min(guardianCount, 2)` sigs (0-guardian accounts degrade to owner-only).
  - the guardian digest is now
    `keccak256(abi.encode(GUARDIAN_SIG_VERSION=4, chainId, account, opLabel, opData)).toEthSignedMessageHash()`
    with `opData` folding the on-chain **`moduleManagementNonce()`** (replay guard, upstream #75).
    `buildInstallModuleHash`/`buildUninstallModuleHash` take a required `nonce: bigint` — read it via
    the new `ModuleManager.readModuleNonce(account)`. `InstallModuleParams`/`UninstallModuleParams`
    now carry `signerIdxs` + `guardianSigs` (P-256 WebAuthn assertion blobs accepted) instead of the
    old `guardianSig1`/`guardianSig2`/`moduleDeInitData`. 13 byte-exact decode-roundtrip tests added.
- **[ADDED]** `@aastar/core` SuperPaymaster actions `queueSlash`, `cancelSlash`, `initBLSAggregator`
  (v5.4.1-rc.1). The two-step slash guard (#249) means `slashOperator` / `executeSlashWithBLS` now
  **revert with `SlashPending()` unless `queueSlash` was called first**.
- **[ADDED]** module-governance encoders/digests completing the v0.20.2 surface (#209):
  `ModuleManager.encodeProposeModuleInstall` (timelocked two-step install — same encoding as
  installModule) and `encodeSetModuleTimelockGuardianSigs` + `buildSetModuleTimelockHash`
  (weakening path, `min(guardianCount,2)` sigs). **P-256 guardian** challenge builders
  `buildInstallModuleP256Challenge` / `buildUninstallModuleP256Challenge` /
  `buildSetModuleTimelockP256Challenge` (`_p256GuardianChallenge` — folds the `"P256_GUARDIAN"`
  domain, no EIP-191 prefix) so passkey guardians can co-sign module ops. 20 byte-exact tests total.
- **[SYNC]** addresses — SuperPaymaster full Sepolia redeploy (~18 keys) + AirAccount v0.20.2
  (impl/extension/factory/agentRegistry); re-vendored `SuperPaymaster.json` (+3 fns),
  `AAStarAirAccountV7.json` (+13 recovery/guardian/P-256 fns), `AirAccountExtension.json`
  (+installModule/uninstallModule). `config.sepolia.json` realigned to the upstream deployment record.
  Every changed address validated strict EIP-55. **On-chain verified (Sepolia)**: all synced contracts
  deployed; `superPaymaster.version() == "SuperPaymaster-5.4.1"`. Radar 4/4 in-sync.
- **[ADDED]** adopted Mycelium community `PNTsPaymasterV4` `0xC827…4a46` (Sepolia) after on-chain
  verify (`PMV4-Deposit-4.5.0`, `isTokenSupported(pnts)==true`). Corrected "Mycelian" → "Mycelium".
- **[E2E ACCEPTANCE]** (#209) live Sepolia on-chain proof — deployed a guardianed v0.20.2 account and ran
  install (`sigsRequired=1`) + uninstall (`sigsRequired=2`) with real guardian signatures through the SDK
  encoders; the deployed `AirAccountExtension` accepted both. Tx: deploy `0xff29fa49…`, install
  `0xc21e55bd…`, uninstall `0x71741963…` (all `status=0x1`). Evidence:
  [`docs/onchain-evidence/v0.20.2-module-governance.md`](docs/onchain-evidence/v0.20.2-module-governance.md),
  re-runnable script `tests/regression/onchain-evidence/v0202-module-install-e2e.ts`.

## [0.29.0] - 2026-06-28
**SDK Code Integrity Hash**: `cf5ad31f8e44b3f2ce51d091e6705a5f7c7e53e0ae1469b1f00fbd90bb99c3c2`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Upstream sync: lowercase the account in contact-binding KMS calls (#193 / KMS v0.27.2).**

- **[FIX]** the contact-binding client now lowercases the `account` before every KMS call (begin/confirm/
  getContacts/unbind — body, URL, and ceremony ctx). KMS v0.27.2 (AirAccount#137, names #129/#203) keys
  contacts by a LOWERCASE address; a checksummed (EIP-55) key silently fail-closed. Defense-in-depth like
  the DVT node — never depend on the KMS's own normalization. `submitDvtConfirmation` is unaffected (it
  sends `userOpHash`, not an account). DVT v1.6.0's confirmation API was verified field-for-field against
  the SDK — already aligned, no change.

## [0.27.0] - 2026-06-26
**SDK Code Integrity Hash**: `2f1ef077b6f754c68022b86ad556e990c060ff87afec20e7b077284a8e55795c`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Contact binding + out-of-band approval — notification-binding client & approve helper (#193).**

- **[ADDED] browser-safe KMS contact-binding client** (`@aastar/sdk/airaccount`):
  `createContactBindingClient({ kmsEndpoint, apiKey, ceremony })` → `beginContactBinding` /
  `confirmContactBinding` / `getContacts` / `removeContact` over the live KMS v0.27.0 endpoints. Owner
  WebAuthn ceremony supplied by the caller (sent in the capitalized `WebAuthn:{ChallengeId,Credential}`
  field); per-request fetch timeout; email rejects loudly until `begin_email_binding` opens.
- **[ADDED] out-of-band approve helper**: `submitDvtConfirmation(node, userOpHash, passkey)` POSTs to
  `/signature/confirm` with the passkey as **`AuthenticationResponseJSON` passed AS-IS** (never
  flattened — the node/KMS verifier needs `id`/`rawId`/`type`). `confirmationCredentialRequest(userOpHash,
  {rpId,...})` builds the `navigator.credentials.get` challenge = the 32-byte userOpHash (WYSIWYS).
  `userOpHash` is the pendingId; idempotent across quorum nodes. (Validator#124 / #126.)
- **[DOCS]** corrected: `setTierLimits`/`setWeightConfig`/`addGuardian`/`modifyTierLimitsWithGuardians`
  are strict `onlyOwner` — a DIRECT owner tx, NOT a 4337 UserOp (#382).

## [0.26.18] - 2026-06-26
**SDK Code Integrity Hash**: `982e0c9598d04fd7ea6096ce78d09681efb15b2337cc79c258b6ee37fae025b3`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Browser bundle: drop the Node-only `CryptoUtil` AES leak (#189).**

- **[FIX] no more `node:crypto` AES in a browser bundle** — the airaccount main barrel re-exported the
  internal, unused `CryptoUtil` (aes-256-gcm / scrypt / createCipheriv); as a public re-export,
  `sideEffects:false` could not tree-shake it, so it leaked into `@aastar/sdk/kms` consumers' browser
  builds (YAA found 3 AES chunks). Removed from the barrel — `/kms`, `/airaccount`, and the root index
  dist now contain **0 AES chunks**.
- **[BREAKING] (minor)** `CryptoUtil` is no longer exported from `@aastar/airaccount` / `@aastar/sdk/kms`.
  It has no SDK consumer; import it directly from the source path in Node code if ever needed.
- Reminder: import the tiering APIs (`resolveTransfer`, `TIER_PROFILES`, `pollDvtConfirmation`) from
  the browser-safe `@aastar/sdk/airaccount` (0 `node:crypto`). `@aastar/sdk/kms` is Node-only
  (`KmsManager` uses `createHash`); browser code should use the axios-based `KmsHttpClient`.

## [0.26.17] - 2026-06-26
**SDK Code Integrity Hash**: `5bc2041a283eeec2e51f839e44e7ab64b75b6ca28f8c16fbba49e40e66b87e27`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Guardian-loosening end-to-end + AirAccount v0.20.1 (#188 / #176 phase 5).**

- **[ADDED] `modifyTierLimitsGuardianDigestFromChain({client, account, ...})`** — reads the account's
  `tierLimitNonce()` then builds the guardian challenge digest in one call. Closes the #188 end-to-end
  gap now that the account exposes the getter (airaccount-contract#132 / v0.20.1).
- **[CHANGED] AirAccount addresses → v0.20.1 (Sepolia)**: impl/extension/factory/agentRegistry
  redeployed with the additive `tierLimitNonce()` getter; `tierLimitNonce()` added to the merged
  `AAStarAirAccountV7` ABI. (BLS/Validator/etc. reused.)
- **Verified on live Sepolia v0.20.1** (end-to-end, real tx): deploy account with 2 ECDSA guardians →
  `setTierLimits(low)` → SDK reads nonce + builds digest → 2 guardians sign → `modifyTierLimitsWithGuardians`
  RAISES the limits (tier1 0.01→1 ETH, tier2 0.1→5 ETH; nonce 0→1).
  account `0xF92692354C0FA30075D24b78dFeb1f4caBF04722`, tx `0x285040e88ed76f702ad24e028747456dcb9f034aeae3fac92daee9f3d9d6ba44`.

## [0.26.16] - 2026-06-26
**SDK Code Integrity Hash**: `869b82d3fe21d07907b039c5d1cf50c82dd151fd8719b7d172b0b8e446615518`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Browser-safe `@aastar/sdk/airaccount` + per-request poll timeout (#189 / #176).**

- **[CHANGED] `@aastar/sdk/airaccount` is now browser-safe** — re-exports the `@aastar/airaccount` MAIN
  entry (resolveTransfer / TIER_PROFILES / encodeSetTierLimits / modifyTierLimitsGuardianDigest /
  pollDvtConfirmation / passkey / client), NOT `/server` (Node-only). Use `@aastar/sdk/kms` for the
  Node DVT signer surface. (The 0.26.14 missing-`.d.ts` regression — #189 — was already fixed in 0.26.15.)
- **[CHANGED] `sideEffects: false`** on `@aastar/sdk` + `@aastar/airaccount` so a consumer's bundler
  tree-shakes the Node-only `CryptoUtil` (`node:crypto`) out of a browser build that imports only the
  tiering APIs. (`@aastar/core` keeps side effects — it has a `node-init` config-loading import.)
- **[ADDED] per-request fetch timeout** in `getDvtConfirmationStatus`/`pollDvtConfirmation`
  (`requestTimeoutMs`, default 15s; merged with the caller signal, with an old-browser fallback) so a
  hung node read times out + retries instead of stalling the poll.

## [0.26.15] - 2026-06-26
**SDK Code Integrity Hash**: `b8f75bf4a98e4eabd299a1a5dbed05b85465088309bea377af6c314f17c6ad17`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Out-of-band confirmation polling + guardian-loosening digest (#176 phase 4/5).**

- **[BREAKING] `WeightConfig` → `TierWeightConfig`** (the tier-profile weight type added in 0.26.14).
  The bare name collided with the weighted-signature `WeightConfig` in the kms subpath and broke the
  umbrella dts build; a back-compat alias re-triggers the collision, so the rename is required (no
  alias). Update imports if you used the 0.26.14 `WeightConfig`.
- **[ADDED] out-of-band confirmation poll** (`@aastar/sdk/airaccount`): `getDvtConfirmationStatus` +
  `pollDvtConfirmation` (poll-only; never calls `/confirm` — that's the user's independent channel).
  Resilient (a transient error doesn't end the 10-min window), abortable, validates the userOpHash.
  Pairs with the existing `DvtPendingConfirmationError`. (#124 / Phase 4)
- **[ADDED] `modifyTierLimitsGuardianDigest`** — the byte-exact hash each guardian signs to authorize
  RAISING tier limits (`modifyTierLimitsWithGuardians`); reuses core's `GUARDIAN_SIG_VERSION` /
  `opDataModifyTierLimits`. (#188 / Phase 5; end-to-end pending a `tierLimitNonce()` getter —
  airaccount-contract#131.)

## [0.26.14] - 2026-06-26
**SDK Code Integrity Hash**: `71c0dbb85eeb9d4419c714f9ea10541753be1026464747bd220e4501530d585f`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Tier profiles + Layer-1 policy preview (#176 phase 3 + 4).**

- **[ADDED] tier profiles** (`@aastar/sdk/airaccount`): `TIER_PROFILES` (web3-newbie / trader /
  conservative) + frozen `DEFAULT_WEIGHT_CONFIG` (per-profile copy) + encoders `encodeSetTierLimits` /
  `encodeSetWeightConfig` / `encodeModifyTierLimitsWithGuardians` and `profileSetupCalls(account,
  profile)` to ARM a fresh account after `createAccountWithDefaults` (both factory paths leave tiers
  at 0 → `requiredTier` 0 → tiering silently off, the #176 root cause).
- **[ADDED] `resolveTransfer` Layer-1 policy preview** — pass `policyRegistry` + `target` for
  `policy:{willPass,decision,limitValue}` (what the DVT signer checks on-chain via `checkPolicy`).
  Best-effort (a registry read failure never breaks the core result); requires an explicit `target`
  (no self-transfer false-positive).
- **Note:** the Layer-1 PolicyRegistry read/write is the existing `policyRegistryActions` in
  `@aastar/core`. Layer-2 (node env) + out-of-band confirm are signer-side.

## [0.26.13] - 2026-06-25
**SDK Code Integrity Hash**: `e2f18f5edfd7d5a3c097e0d4835a6e5c805913b51b8cea1e580afef1e2fdcbd4`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Two-phase Tier-3 guardian co-sign + fail-fast (#176 phase 2).**

- **[ADDED] `prepareTransfer` returns `{ tier, requiredSigs:{passkey,bls,guardian} }`** so the UI knows
  up front whether a transfer needs a guardian co-sign.
- **[ADDED] `submitPreparedTransfer` accepts an optional `guardianSigner`** (collected at submit time —
  the usual browser device-passkey flow) and threads it into the signature. A **Tier-3 transfer
  without a guardian fail-fasts before consuming the assertion or spending gas** (the account would
  reject an incomplete signature on-chain). Tier 3 here = the account tier (cumulative spend >
  tier2Limit), which IS guardian-enabled — distinct from the daily-limit hard cap.
- **[CHORE]** unified the tier→signatures mapping to a single `sigsForTier` source (no drift); tier≥3
  comparison for consistency.

## [0.26.12] - 2026-06-25
**SDK Code Integrity Hash**: `e124566c3eef5ca0fac44290e92c8c76499328aa5a03b41ca4b97ed1c2d14ae0`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**`resolveTransfer` correctness fixes (#176 phase 1, verified against the contracts).**

- **[FIX] daily-limit overage is a HARD block, not a Tier-3 promotion.** `AAStarGlobalGuard.recordSpend`
  reverts `DailyLimitExceeded` with NO guardian bypass, so exceeding the daily allowance now sets
  `blockReason` (wait for the daily reset — the limit is monotonic, only lowerable) instead of wrongly
  promoting to Tier 3. The 0.26.11 model (and the consumer doc it came from) had this backwards.
- **[FIX] tier is judged on CUMULATIVE daily spend** (`todaySpent + amount`), matching the account's
  `_enforceGuard` (`requiredTier(guard.todaySpent() + value)`). Judging on the amount alone
  under-estimated the tier → `InsufficientTier` revert.
- **[ADDED] `hasGuard`** — whether any tier/daily limit is actually enforced for the asset.

## [0.26.11] - 2026-06-25
**SDK Code Integrity Hash**: `c14b1206392abb354758b73cffe0f98a0c5e09808e9168e580ea745b4320bd81`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**`resolveTransfer` — unified ETH+ERC20 tiered-transfer decision API (#176 phase 1).**

- **[ADDED] `resolveTransfer({ client, account, token?, amount, guard? })`** (`@aastar/sdk/airaccount`,
  read-only, browser-safe) → `{ tier, requiredSigs:{passkey,bls,guardian}, asset, limits, hasGuard,
  reason, blockReason }`. One call returns the transfer branch so a consumer never hand-judges tiers.
  Combines the two INDEPENDENT on-chain mechanisms as their MAX — the account tier
  (`tier1Limit`/`tier2Limit`) and the Guard daily allowance (ETH `dailyLimit`, or per-token
  `tokenConfigs`+`tokenTodaySpent`). Exceeding the daily allowance forces Tier 3 (a guardian co-sign)
  even at account-tier 0 — the case #176 hit. `hasGuard` flags whether any limit is actually enforced
  (so `tier:1 + hasGuard:false` reads as "unprotected", not "small amount").
- Consumers can use it as an immediate submit gate (fail-fast: don't submit until `requiredSigs` are
  gathered) ahead of the phase-2 co-sign wiring.

## [0.26.10] - 2026-06-25
**SDK Code Integrity Hash**: `e355a5bd6f21912c9514f6b818946d05d00588c886145cc7efb07dc18df178ca`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Silent-stub cleanup — 5 more placeholder paths eliminated (#169 retrospective, continued).**

The broadened `check:stubs` guard found 5 more silent stubs of the #169 class (placeholder values
silently used/returned). All fixed:
- **[FIX] `ProtocolClient.executeWithProof`** submitted `proof='0x'` + empty `repUsers`/`newScores`/
  `epoch` to a SLASHING call (ignoring `signatures`) → now throws (proof aggregation not wired).
- **[FIX] `UserClient.executeGasless`** passed the call target as the V4 gas token → now takes an
  explicit `gasToken` and throws for V4 without it (threaded through `UserLifecycle` gasless config).
- **[FIX] `UserLifecycle.checkEligibility`** returned `true` unconditionally → now throws.
- **[FIX] `ProtocolGovernance.getProtocolParams`** `treasury` was approximated as `registry.owner()`
  → now reads the real `SuperPaymaster.treasury()`.
- **[FIX] `UserLifecycle.getMyReputation`** `level` was always `0n` → now derived from the Registry's
  `levelThresholds`. The read-by-index loop breaks ONLY on a contract revert (out-of-bounds), and
  re-throws network/RPC errors (a `catch{break}` would silently under-report the level — the #169
  pattern again, caught in review).
- **[DEV] `check:stubs`** markers broadened (arg-placeholder / `Placeholder:` / mock-placeholder).

## [0.26.9] - 2026-06-25
**SDK Code Integrity Hash**: `bf04ef4e9cb516edbb8ec150a03d095b0f1c502afbd4ab51f10529fd60ebc074`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Gasless paymaster resolution — no silent default (#169 retrospective).**

- **[FIX] `UserLifecycle.executeGaslessTx`** resolved the paymaster ADDRESS via a placeholder
  (`registry.SUPER_PAYMASTER()` for every policy). Now CREDIT → SuperPaymaster; TOKEN/SPONSORED → an
  explicit `gasless.paymasterAddress` (new optional field) or the chain's canonical PaymasterV4.
  An **unset `gasless.policy` now throws** instead of silently routing to V4 (the dangerous case Codex
  flagged — it would succeed silently when a canonical V4 exists).
- **[DEV] `pnpm run check:stubs`** — a silent-stub guard that greps shipped `src/` for placeholder
  markers (the kind that shipped `roleData='0x'` in #169) and fails the build. Plus a test-plan
  "contract-coupled write paths" section (stubs throw, unit tests validate args, write paths need
  on-chain/simulate tests).

## [0.26.8] - 2026-06-25
**SDK Code Integrity Hash**: `9c7363dd56a2b930167c1e5d7c83202206ec8dfa484805ad0c2fd041e8c6da22`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Community registration `roleData` encoding — fixes the bare `registerRole` revert (#169).**

- **[ADDED] `encodeCommunityRoleData({name, ensName?, website?, description?, logoURI?, stakeAmount})`**
  (`@aastar/core`) — abi-encodes the Registry's `CommunityRoleData` struct for
  `registerRole(ROLE_COMMUNITY, user, roleData)`. The deployed Registry decodes `roleData`, so passing
  `'0x'` made that decode revert with NO reason (the bare `execution reverted` a funded EOA hit on
  self-registration — an already-registered caller hit `RoleAlreadyGranted` first, before the decode).
- **[FIX] `CommunityClient.launchCommunity`** built `roleData='0x'` ("Simplified - needs proper
  encoding") → now uses `encodeCommunityRoleData`. Same bug #169 hit.
- **Clarification:** the deployed Registry has NO on-chain `registerRoleSelf`; the SDK's
  `registerRoleSelf` action is a deprecated wrapper over `registerRole(roleId, caller, data)`. Use
  `registerRole(roleId, yourAddress, roleData)` for self-registration.

## [0.26.7] - 2026-06-24
**SDK Code Integrity Hash**: `00afe86000ef4819d85d250af234d6f5ca0a7f035b8f144c6dbe0c02d42c4070`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**EIP-3009 `ReceiveWithAuthorization` + audit-fix sale stack (#165). REQUIRED for gasless** — without it
the relayer's signature verification fails (USDC invalid).

- **[CHANGED] `buyGasless` EIP-3009 primaryType `TransferWithAuthorization` → `ReceiveWithAuthorization`.**
  The audited BuyHelper now calls `receiveWithAuthorization` (`msg.sender` must == `to` — closes an
  EIP-3009 front-running hole). Signed fields unchanged (from/to/value/validAfter/validBefore/nonce);
  only the typehash changes. The relay reconstructs with the same fields → digests match.
- **[CHANGED] Sepolia sale stack** (audit-fix redeploy): SaleContractV2 `0xA563fA13`, APNTsSaleContract
  `0x9cF028D1`, BuyHelper `0x8d08fBD8` (also the BuyIntent domain `verifyingContract`). Canonical payout
  unchanged — on-chain verified `getPayoutToken()` → GToken `0x20a051…` / aPNTs `0x9e66B457…`.
  `buyTokensFor`/`buyAPNTsFor` unchanged. Refreshed BuyHelper ABI (+`sweepToken`).
- **[DEV] ABI/deployment maintenance tooling** (not shipped to consumers): `check:abi-drift`, unified
  `abi:sync`/`abi:triage`, `address:sync`, + the `.claude/skills/abi-sync` & `address-sync` skills.

## [0.26.6] - 2026-06-23
**SDK Code Integrity Hash**: `335319fc7df9dcfaf5e6072fe8862455cf4fb5314fd712909d779ae78f572d40`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**buySelfPay `recipient` — deliver self-paid tokens to another address (e.g. an AirAccount) (#145 gap 2).**

- **[ADDED] `SelfPayParams.recipient?: Address`** — routes through the new `buyTokensFor` / `buyAPNTsFor`
  sale functions so a self-pay buy (USDC **or USDT**) can deliver aPNTs/GToken straight into an
  AirAccount instead of the payer. Omitted = pay to self. (aPNTs still rejects `minOut` — no on-chain
  slippage param.)
- **[CHANGED] Sepolia sale stack** (launch#21 redeploy with the `*For` functions): SaleContractV2
  `0x86aC0278…`, APNTsSaleContract `0x1cE31924…`, BuyHelper `0xF78f8984…`. Refreshed those ABIs.
  Canonical payout unchanged — `getPayoutToken()` on-chain still resolves GToken `0x20a051…` /
  aPNTs `0x9e66B457…`.

## [0.26.5] - 2026-06-23
**SDK Code Integrity Hash**: `4a1fe97bcd869aff6bfa3db26e8c0252f701bf7986e20eb047cf5ac5d238174f`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**GuardClient (AAStarGlobalGuard) + upstream ABI completeness gate.**

- **[ADDED] `GuardClient`** (`@aastar/core`, browser-safe): read + manage an account's
  AAStarGlobalGuard (per-account spending limits / tiered policy). Reads `getConfig` / `getTokenConfig`
  / `getTokenTodaySpent`; management (`encodeAddTokenConfig` / `encodeDecreaseDailyLimit` /
  `encodeDecreaseTokenDailyLimit` / `encodeSetStrictMode`) returns a `GuardCall {to,value,data}` to
  submit via `account.execute` as a UserOp (Guard writes are `onlyAccount`). `AAStarGlobalGuardABI` exported.
- **[ADDED] missing ABIs** `RailgunParser` / `UniswapV3Parser` → AirAccount now 14/14.
- **[ADDED] `pnpm run check:abi`** (chained into `audit:abi`): fails if any upstream concrete contract
  lacks an SDK ABI (so a missing one — like AAStarGlobalGuard had been — is caught automatically).
  Coverage: SuperPaymaster 16/16, AirAccount 14/14, launch 4/4.

## [0.26.4] - 2026-06-23
**SDK Code Integrity Hash**: `5735b2065985fe6419dcf19714a54c1756decdceb7f6a3ba27fd2c64900cdad5`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**viem is now a `peerDependency` (#145).** `@aastar/sdk` pinned `viem 2.43.3` as a `dependency`, so a
consumer on a newer viem (e.g. 2.47.x) ended up with a second nested viem → a `tsc` "two different
viem types" error when passing their `PublicClient` / `WalletClient` to `TokenSaleClient` (and other
viem-typed APIs), forcing `as any`.

- **[CHANGED]** `viem`: `dependencies` → `peerDependencies (">=2.43.0 <3")` (+ a `devDependency` for the
  SDK's own build). tsup already externalizes viem (dist `.d.ts` `import … from 'viem'`), so the
  consumer's single viem now resolves the SDK types — no more cast.
- **[ACTION REQUIRED]** consumers must have `viem` in their own dependencies (`pnpm add viem`); almost
  all already do (they construct the viem clients they pass in). No runtime/behavior change otherwise.

## [0.26.3] - 2026-06-22
**SDK Code Integrity Hash**: `c68fdc48ab842a8b69617f9bf8ba19259e0923318982fa823cd88038334468fb`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**DVT testnet default config (signing + relay + keeper) + official community PaymasterV4s + gasless polish.**

- **[ADDED] `DVT_CONFIG` + `getDvtConfig` / `checkDvtConnectivity` (`@aastar/core`):** the 3 live AAStar
  testnet DVT nodes (dvt1/2/3.aastar.io — BLS signing + gasless relay + price keeper) are now the
  default testnet config, in an `environments.{sepolia,mainnet}` schema so mainnet is a fill-block +
  flip-`active` (or `AASTAR_DVT_ENV` env var) zero-code switch. `checkDvtConnectivity()` is a startup
  self-test (per node: `/health` + `/node/info` nodeId match + `/relay/health`). Live-verified 3/3 ok.
- **[CHANGED] single-source gasless relay pool:** `TokenSaleClient.buyGasless` load-balances across
  `getDvtRelayerUrlsForChain(chainId)` (the DVT config) with the Cloudflare Worker as the final
  fallback (removed the duplicated `LAUNCH_SALE_ADDRESSES.relayerUrls`). **Verified live**: a $5 aPNTs
  gasless buy through a DVT relay (tx `0x89121665…`, zero gas, aPNTs delivered).
- **[ADDED] official community PaymasterV4 keys:** `aPNTsPaymasterV4` (AAStar → aPNTs) /
  `PNTsPaymasterV4` (Mycelian → pnts) on all chains; Sepolia `paymasterV4` fixed to the AAStar
  aPNTs instance `0x957852…` (was a non-aPNTs proxy), verified on-chain (factory + isTokenSupported).
- **[FIX] aPNTs self-pay rejects `minOut`** (APNTsSaleContract.buyAPNTs has no slippage param — was
  silently dropped; use buyGasless for aPNTs slippage). Refreshed stale token-sale test addresses.

## [0.26.2] - 2026-06-22
**SDK Code Integrity Hash**: `faa6e3cbe3fee53da7c584d016b9f458803d9fae0c80dfb5db1b7dd22267dd38`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Two-phase transfer for strict device-passkey signing.** `executeTransfer` is one-shot
(build → sign → submit) and takes the assertion as input, so a browser/device-passkey frontend
signs before the SDK knows `userOpHash` → it can only commit the raw nonce, which KMS strict mode
rejects. New two-phase API where the SDK owns payload selection + the WYSIWYS commitment.

- **[ADDED] `TransferManager.prepareTransfer(userId, params)`** → `{ transferId, challengeId,
  publicKeyOptions, userOpHash }`: builds the UserOp, computes the EXACT digest the single owner
  signature will sign, starts the KMS ceremony, and returns `publicKeyOptions` whose `challenge` is
  already the commitment. The frontend just runs `navigator.credentials.get`.
- **[ADDED] `TransferManager.submitPreparedTransfer(userId, { transferId, webAuthnAssertion })`** —
  signs with the device-passkey assertion (the committed digest matches) + submits. Single-use record.
- **[ADDED] `ISignerAdapter.beginCeremony` (optional)** — `KmsSignerAdapter` computes
  `commitChallenge(nonce, hashMessage(message))`; the SDK owns the payload so the frontend never guesses.
- **The committed payload is TIER-AWARE** (why the SDK must own it): ECDSA / Tier-1 →
  `hashMessage(userOpHash)`; Tier-2/3 → `hashMessage(keccak256(messagePoint))` (Tier-2/3 omit the
  userOpHash owner ECDSA — the one owner signature is the messagePoint signature). messagePoint is a
  deterministic `hashToCurve(userOpHash)`, so the binding to the transaction is preserved (no replay).
- **[FIX]** `transferId` now uses a CSPRNG (`randomUUID`) instead of `Math.random`.
- Strict-mode device-passkey transfers (AirAccount #354) are now reachable; 4-round adversarial review.

## [0.26.1] - 2026-06-22
**SDK Code Integrity Hash**: `566b37ccb8f753370c8525eeecb7f81e0b82e77013d1cc0a6d81396598033a7b`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**Mint commitment v2 (label-based) — aligns KMS v0.26.0.** Corrects the mint binding from 0.26.0:
the KMS redefined the key-mint commitment (`create_agent_key` / `create_p256_session_key` /
`refresh_agent_credential`), so the 0.26.0 v1 digest (index/ttl/subject) is obsolete.

- **[CHANGED] `mintDigest()`** → v2: `create-agent` = `SHA-256("AA-AGENT-MINT-v2" ‖ walletId[16B UUID]
  ‖ SHA-256(label))`; `create-p256` = `SHA-256("AA-P256-SESSION-MINT-v2" ‖ walletId ‖ SHA-256(label))`;
  `refresh-agent` = `SHA-256("AA-AGENT-REFRESH-v2" ‖ walletId ‖ agentIndex[u32 BE])`. create now binds
  the caller's `label` (not the server-assigned index → no index race); create vs refresh use distinct
  tags (a refresh gesture can't be replayed as a mint).
- **[ADDED] auto-commit** in `createAgentKeyWithCeremony` / `createP256SessionKeyWithCeremony` /
  `refreshAgentCredentialWithCeremony` (refresh parses `agentIndex` from `keyId` via an anchored
  `<uuid>:<index>` regex). KAT-locked to the KMS vectors; live-verified vs kms.aastar.io v0.26.0 (E2E 10/10).
- **Note:** KMS v0.26.0 also shortens `MAX_AGENT_JWT_TTL` to 24h (agent/P256 credentials now expire
  daily) — frontends must handle re-mint + `expiresAt`. KMS proto 0.6.0→0.7.0 (label/is_refresh).

## [0.26.0] - 2026-06-22
**SDK Code Integrity Hash**: `35c5ef1420326cac27dff6661fbee58073f75238ee4a5b88f4c24c3cfef869ed`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**KMS strict-mode readiness: WYSIWYS payload commitment over EVERY signing/mint op.** Completes
the SDK side of the AirAccount #63 strict-challenge flip — once strict is on, the KMS hard-rejects
any signing/mint ceremony whose WebAuthn challenge is not `SHA-256(nonce ‖ payload_digest)`. All
four commitment families are implemented and verified (live against kms.aastar.io and/or the
KMS-locked test vectors).

- **[ADDED] commitment over all signing ops (#133/#136/#137):** `signHashWithCeremony` (payload =
  hash) and `signTypedDataWithCeremony` (payload = EIP-712 digest via new `eip712Digest()`)
  auto-bind the commitment; `KmsSigner` ceremony `commitPayload` defaults to `true`. The three
  payment convenience signers bind their fixed-schema EIP-712 digest (exported
  `micropaymentVoucherDigest` / `gTokenAuthorizationDigest` / `x402PaymentDigest`).
- **[ADDED] grant-session commitment (#137, AirAccount #112):** `grantSessionFinalHash()` —
  byte-identical to `SessionKeyValidator.buildGrantHash` (verified vs the LIVE contract via an E2E
  oracle, incl. non-empty `callTargets`/`selectorAllowlist` pad-32 packing).
- **[ADDED] mint commitment (#138, AirAccount #115):** `mintDigest()` for `create_agent_key` /
  `create_p256_session_key` — `SHA256(tag ‖ walletId ‖ index ‖ ttlSecs ‖ SHA256(subject))`,
  KAT-locked to the KMS vectors.
- **[ADDED] `KmsSignerAdapter`** (the `ISignerAdapter`↔KMS bridge), `ExecuteTransferParams.webAuthnAssertion`,
  `SignerAuthContext`, ceremony wrappers for non-signing ops (delete/unfreeze/changePasskey),
  monotonic `signCount` (anti-clone), and `commitChallenge()` (exported; 32-byte payload enforced).
- **Hardening:** `signWithCeremony` (/Sign) documented non-strict; `u256()` guards uint256 fields;
  legacy raw-passkey signing is `@deprecated`/opt-in only (no silent path). 3-round Codex review on
  the grant + mint PRs.

## [0.25.0] - 2026-06-21
**SDK Code Integrity Hash**: `c8ae1c0c61c29f5cbcb018198daab036d126b0cd6ca90bdcbff5496d5cbeb8be`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**KMS WebAuthn-ceremony signing (transfer/BLS) + MushroomDAO launch token sale.** Two feature
lines, both proven on Sepolia.

### KMS: transfer/BLS signing migrated off legacy raw passkey → WebAuthn ceremony
- **[FIX]** `KmsSigner` signs via the challenge-bound WebAuthn ceremony (`signHashWithWebAuthn`)
  instead of the legacy `signHash(Passkey)` that KMS v0.20.0+ rejects (400, "no challenge
  binding — replayable"). This is the root-cause fix for `executeTransfer` (Tier-2 BLS) 500s.
- **[ADDED]** `KmsSignerAdapter` (the `ISignerAdapter`↔KMS bridge), `ExecuteTransferParams.webAuthnAssertion`,
  `SignerAuthContext` (legacy `PasskeyAssertionContext` @deprecated | `WebAuthnCeremonyContext`),
  `KmsManager.createKmsSignerWithCeremony`, `GuardChecker` wired into `AirAccountServerClient`
  (makes `useAirAccountTiering:true` reachable).
- **[PERF]** BLS Tier-2/3 skip the unused owner-ECDSA over userOpHash (`aaSignature`) — one fewer
  owner signature / ceremony gesture per tiered transfer.
- **[ADDED]** `commitChallenge(nonce, payload)` = `SHA-256(nonce‖hash)` (WYSIWYS, AirAccount #68),
  exported; commitment is **opt-in** (`commitPayload`, default raw nonce). Live KMS still verifies the
  raw nonce host-side, so commitment is held until the KMS host is aligned (AirAccount #110).
- **Proven live (kms.aastar.io):** raw-nonce ceremony SignHash returns a signature; legacy is
  rejected (`scripts/kms_ceremony_e2e.ts`). 5-round Codex review (PR #131) + #133.

### Tokens: aPoints + governance-token sale (`@aastar/tokens`)
- **[ADDED]** `TokenSaleClient` — abstraction of the `launch.mushroom.cv/join` page: `getPrices`,
  `quote`, `getBalances`, `getPayoutToken`, `buySelfPay`, `buyGasless` (EIP-3009 + EIP-712 BuyIntent
  → relayer) + `usd()`. ABIs `SaleContractV2`/`APNTsSaleContract`/`BuyHelper`/`ERC20` added to
  `@aastar/core`; `LAUNCH_SALE_ADDRESSES` (separate from `CANONICAL_ADDRESSES`).
- **[CHANGED]** Path A: the Sepolia sale stack was redeployed bound to the **canonical** SuperPaymaster
  GToken (`0x20a051…`) / aPNTs (`0x9e66B…`); `LAUNCH_SALE_ADDRESSES` now points to it (SaleV2
  `0x29eE47…`, APNTsSale `0x136654…`, BuyHelper `0x0EA2AE…`). Payout token resolved on-chain — never
  duplicated.
- **Proven on-chain:** self-pay + gasless buys (`scripts/launch_sale_e2e.ts`).

## [0.24.2] - 2026-06-20
**SDK Code Integrity Hash**: `9b41f1f3515237e9572254ebc605dbcc708b7c2c363d4e0964c085abb9dc9e52`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

**`@aastar/email` onboarding + umbrella subpath.** Patch release wiring up the existing
Resend-based email utility for first-time use and exposing it from the all-in-one package.

- **[ADDED]** `packages/email/README.md` — newbie guide: get a Resend API key, set
  `RESEND_API_KEY`, verify a sending domain (SPF/DKIM/DMARC) vs. the `onboarding@resend.dev`
  test address, install, send the first email; full `send` / `sendBatch` / `fromEnv` API and an
  agent idempotency-key example.
- **[ADDED]** `@aastar/sdk/email` subpath export — `import { ResendMailer } from '@aastar/sdk/email'`.
  Exposed as a dedicated subpath (NOT the root barrel) so `resend` stays out of every
  `import '@aastar/sdk'` consumer's bundle, mirroring the React-only `@aastar/sdk/dapp` pattern.
- **[ADDED]** `resend` as an **optional** `peerDependency` of `@aastar/sdk` (the direct
  `@aastar/email` package still pulls `resend` automatically as a normal dependency).
- **[ADDED]** `RESEND_API_KEY` to `env.template`.
- Verified: `@aastar/email` build + 16 unit tests pass; umbrella build emits
  `email.{js,cjs,d.ts,d.cts}`; root bundle has 0 `resend` references.

## [0.24.1] - 2026-06-20

**Gap B completion: one-call deploy + validator-router wiring (`deployAndWireValidator`).** 0.24.0
shipped `ensureValidatorRouter` (the explicit post-deploy wire step); a router-delegated account
(BLS 0x01 / cumulative / session-key) still needed a separate manual deploy + manual wire. The
factory's lazy first-UserOp deploy can't bootstrap such an account (its own algorithm can't validate
until the router is set), so there was no one-call path.

- **`AccountManager.deployAndWireValidator(userId, { walletClient, router? })`** → `{ deployTx?, validator }`:
  deploys via `factory.createAccount(owner, salt, config)` (config rebuilt byte-identically from the
  persisted record ⇒ same CREATE2 address) when the account has no code, waits for the deploy receipt,
  then `setValidator(router)` and waits for THAT receipt — so the account is on-chain-READY when the
  call returns. No-op for inline algIds (ECDSA/P256/COMBINED_T1) or an already-wired account. Both txs
  go through the caller-supplied owner/deployer `WalletClient`.
- **On-chain proven (Sepolia, no DVT):** a fresh BLS-only account
  `0x73Db0B7e932469C449E87B8B2Ab68b8c2Bfc4cdD` via ONE `deployAndWireValidator` call — deploy tx
  `0x967e1e2a…`, setValidator tx `0x4e44181d…`, on-chain `validator() == 0xfcDfd17a…` (canonical router).
  Helper: `tests/regression/onchain-evidence/gap-b-deploy-wire-e2e.ts`. +3 unit tests (64/64 in the
  account-manager suite).

## [0.24.0] - 2026-06-20

**DVT through-EntryPoint completion + validator-router wiring + default testnet nodes.** Closes the
last open item of the v0.20.0 acceptance (the DVT BLS path proven THROUGH `EntryPoint.handleOps`,
`UserOperationEvent success=true`) and ships the supporting SDK surface. Backward-compatible (additive).

- **`encodeBLSAccountSignature` (`@aastar/core`)** — the account-level `ALG_BLS` (0x01) signature for
  `EntryPoint.handleOps`: `[0x01][nodeIdsLength(32)][nodeIds(N×32)][blsSig(256)][ownerECDSA(65)]` per
  contract `_validateTripleSignature`. The trailing 65 bytes are the owner's EIP-191 sig over
  `userOpHash` (recovered==owner), so `ALG_BLS` is BLS **+ owner co-sign**, not BLS-only. (The earlier
  `[0x01]‖verifierProof` was missing the length prefix + owner sig.) Real on-chain handleOps proven:
  tx `0xc01eae6f…` (`UserOperationEvent success=true`).
- **`DEFAULT_DVT_NODES` / `getDefaultDvtNodes(chainId)` (`@aastar/core`)** — AAStar's always-on testnet
  DVT nodes (`dvt1/2/3.aastar.io`, independent production keys, registered on `AAStarBLSAlgorithm`
  `0xAF525A…`). Source of truth: `YetAnotherAA-Validator/deploy/sdk-dvt-config.testnet.json`.
- **`needsValidatorRouter` (`@aastar/core`) + `AccountManager.ensureValidatorRouter(userId, { router?,
  walletClient? })`** — router-delegated algIds (BLS 0x01, T2/T3 0x04/0x05, weighted 0x07, session 0x08)
  require `setValidator(router)` (the factory does NOT auto-wire it; `validator()==0` ⇒ BLS validation
  returns 1). `ensureValidatorRouter` resolves the canonical `aaStarValidator`, verifies the account is
  deployed + `validator()==0`, and sends `setValidator` via a caller-supplied owner wallet.
- **Upstream sync: DVT `v1.4.0` → `v1.5.0`** (radar 4/4; wire-format unchanged — v1.5.0 adds the
  always-on testnet nodes + clone-and-deploy package).
- Full v0.23.0/v0.20.0 business-feature acceptance recorded (`docs/onchain-evidence/v0.23.0-acceptance.md`):
  all 10 scenario rows FEATURE-MET (decoded-revert + post-state + 2-round Codex challenge).

## [0.23.0] - 2026-06-20

**Feature (#118): P-256 (passkey) MAIN-account creation in the server-client (the path YAA uses).**
The server-client `AccountManager` could previously only deploy ECDSA-guardian accounts
(`createAccountWithDefaults`), with no way to inject `InitConfig.guardianP256X/Y` — so a KMS-custodied
/ counterfactual owner could not install a passkey guardian AT DEPLOY time. New method
`AccountManager.createAccountWithP256Guardians(userId, { p256Guardians, ecdsaGuardians?, dailyLimit,
approvedAlgIds?, minDailyLimit?, salt?, entryPointVersion? })` (and a `p256Guardians` option on
`createAccount`) builds the full 8-field `InitConfig` via core `buildInitConfig` (reused, not
hand-rolled), predicts the address via the factory's full-config `getAddress(owner, salt, config)`, and
persists the resolved config on the account record. New shared helpers `account-init-config.ts`
(`buildFullInitConfig`, `toGuardianSpecs`, `initConfigToTuple`, `serializeGuardianSpecs`,
`initConfigFromRecord`) let `transfer-manager` rebuild the BYTE-IDENTICAL initCode at first-UserOp
deploy time (config-hash-in-salt ⇒ deployed address == predicted address).

- **Acceptance-hash semantics (verified vs `AAStarAirAccountFactoryV7.sol`):** the full-config
  `createAccount` path performs NO guardian-acceptance signature check — for P-256 OR ECDSA guardians.
  Front-run protection is the `keccak256(InitConfig)`-in-CREATE2-salt binding; P-256 guardians are an
  owner-bootstrap (no quorum, no acceptance ceremony, #110④). This differs from
  `createAccountWithGuardians()`, whose owner-only-salt `createAccountWithDefaults` path still requires
  ECDSA `ACCEPT_GUARDIAN` signatures.
- **Fix (#118 H1): wrong P-256 algId in `buildInitConfig`.** `core/actions/initConfig.ts` defined the
  passkey constant as `0x01` (= `ALG_BLS`), so the default full-config `approvedAlgIds` for a P-256
  account was `[0x02, 0x01]` = [ECDSA, BLS] — it wrongly whitelisted BLS and OMITTED P-256. Corrected to
  `ALG_P256 = 0x03` (`AAStarAirAccountBase.sol:46`, route match `:604`); the default is now `[0x02, 0x03]`
  (ECDSA owner + P-256, never BLS). Unit tests assert the default contains 0x02 & 0x03 and NOT 0x01.
- **Fix (#118 M2): salt persisted as a lossless decimal string.** A `number | bigint` salt could
  truncate (large JS number) or fail JSON serialization (bigint); the deploy-time `BigInt(account.salt)`
  rebuild would then diverge from the predicted CREATE2 salt and strand funds. The P-256 path now rejects
  an unsafe-integer number salt and persists `salt` as a decimal string, reconstructed losslessly for
  both prediction and deploy. Round-trip unit test with a >2^53 salt; the on-chain run uses one too.
- **Fix (#118 M1 / latent ABI selector bug).** The local human-readable `AIRACCOUNT_FACTORY_ABI` declared
  `InitConfig.TokenConfig` as `(uint256,uint256,uint256)` while the deployed v0.20.0 factory packs it as
  `(uint128 tier1Limit, uint128 tier2Limit, uint256 dailyLimit)` (#82). The type string feeds the 4-byte
  selector, so `getAddress`/`createAccount`/`getAddressWithChainId` reverted on the live factory (the
  existing ECDSA `createAccount`/basic-create paths too). Corrected to the canonical JSON ABI; the
  selector-parity unit test now PINS the deployed factory's actual selectors (`getAddress 0x3989c6b8`,
  `createAccount 0x5512953b`, `getAddressWithChainId 0x203df583`) so both SDK ABI sources drifting
  together still fails the test.
- **On-chain (Sepolia):** `createAccountWithP256Guardians` deployed account
  `0x2727282d1E822e8Ae18750393636915ab1bbba72` WITH a passkey guardian (tx
  `0x5e98c3fa…2308e1c8`, status 0x1) using a >2^53 salt and default `approvedAlgIds == [0x02, 0x03]`;
  on-chain `getGuardianP256Key(0)` == the installed `(x, y)`, `guardianCount() == 1`. See
  `docs/onchain-evidence/v0.20.0.md`.

## [0.22.0] - 2026-06-20

**Feature (#110 Batch 2): P-256 (WebAuthn passkey) guardians.** Replaces the 8 `NOT_IMPLEMENTED`
stubs from 0.21.0 with real implementations. New core crypto module `crypto/p256Guardian.ts`
(re-exported by `@aastar/sdk`): `buildP256GuardianChallenge`, `encodeWebAuthnAssertion` (5-field
abi.encode, fixed `webauthn.get` prefix, low-S), `coseToP256XY` (COSE_Key + compressed/uncompressed
SEC1, enforced kty/crv), per-op opData builders, `signP256GuardianAssertion` (software authenticator).
The 8 `airAccountExtension` wrappers (`addP256Guardian`, `proposeRecoveryWithSig`, …, mixed-sig) are
real, with `getStorageAt`-based mixed-sig nonce getters. `buildInitConfig` wires P-256 guardians
through the high-level InitConfig; passkey-guardian creation is guardian-sig-free owner bootstrap.
All encodings byte-verified against `AirAccountExtension.sol`. **On-chain**: `proposeRecoveryWithSig`
landed status 0x1 on Sepolia (the contract's EIP-7212 verification of the SDK challenge+assertion
passed). Codex 2-round APPROVE. Also bumps the KMS pin `openapi 0.23.1 → 0.23.2` (api in-sync).

## [0.21.1] - 2026-06-20

**Fix (#115): PaymasterClient V4 — account-type-aware UserOp signing.** V4 signed UserOps with a
raw 65-byte ECDSA sig; v0.20.0 AirAccount `_validateSignature` routes on `signature[0]` as an algId
prefix, so a raw sig whose first byte == `0x02` (ALG_ECDSA) misroutes → **intermittent AA24**. A new
`signUserOpHash` helper centralizes all 5 sign sites (incl. the internal gas-estimate pass); pass
`airAccountSig: true` (new option on `estimateUserOperationGas` / `submitGaslessUserOperation`) to emit
the deterministic `[0x02][r][s][v]` (66-byte) format for v0.20.0 AirAccounts. Default unchanged
(raw-65) for SimpleAccount and other account types. Codex-reviewed (2 rounds, APPROVE).

## [0.21.0] - 2026-06-20

On-chain acceptance (Sepolia): the v0.20.0 `createAccount` 8-field-`InitConfig` encoding is
**decode-verified** across 3 independent paths (recovery `createAccount`, `createAgentAccount`, an
isolated gasless-config `createAccount`) — see `docs/onchain-evidence/v0.20.0.md`. Codex-reviewed (5 rounds, APPROVE).

**Upstream sync — v0.20.0 foundation (Batch 1; non-breaking).** Detect → upgrade → vendor the
infra pins; the P-256 / WebAuthn guardian feature itself is Batch 2 (stubbed here).

- **AirAccount contracts `v0.19.0-beta.2` → `v0.20.0`** (full Sepolia redeploy 2026-06-20).
  - **Addresses**: all 11 AirAccount Sepolia addresses in `CANONICAL_ADDRESSES[11155111]` realigned
    to the v0.20.0 deploy (factory `0x99C9300d…`, impl `0xd51db7eB…`, extension `0x5529f508…`),
    sourced from `airaccount-contract/docs/DEPLOYMENT-v0.20.0.md`. OP / OP-Sepolia untouched.
  - **ABIs**: re-vendored `AAStarAirAccountV7.json` + `AirAccountExtension.json` from the upstream
    full ABI (diamond-lite merged surface).
  - **#30 recovery relocation**: the 4 ECDSA recovery selectors (`proposeRecovery` / `approveRecovery`
    / `executeRecovery` / `cancelRecovery`) are no longer on the V7 ABI — they live in
    `AirAccountExtension`, reached via the account `fallback`→`delegatecall` (selectors + semantics
    unchanged). The server `RecoveryService` already encodes them against the account address, so no
    wrapper becomes ABI-absent.
  - **Events**: `RecoveryProposed` / `RecoveryApproved` / `RecoveryCancelVoted` gained a trailing
    `uint8 guardianIdx` (topic0 changed); vendored ABIs + the AirAccount event-ABI constants updated.
  - **REMOVE_GUARDIAN signing payload (Batch-1 breaking; spec §6.4 / #120 [HIGH])**: the guardian-signed
    `opData` is now `abi.encode(nonce, index, guardianToRemove, p256X, p256Y)` (was `(nonce, guardianToRemove)`).
    This affects the **plain ECDSA** removal path too (extra `index` + two `bytes32(0)` key words). Added
    `RecoveryService.buildRemoveGuardianHash(...)` (the SDK had no removal-signing helper before — only the
    `encodeRemoveGuardian` calldata encoder, which is unaffected) returning the raw `_guardianOpHash` challenge
    for guardians to `personal_sign`; golden-vector tests included. Source: `airaccount-contract`
    `docs/p256-guardian-spec.md` §6.4 + `AAStarAirAccountBase.removeGuardian`.
  - **P-256 / WebAuthn guardian = Batch 2**: `getRecoveryNonce` and `getGuardianP256Key` ship as real
    view reads; `addP256Guardian`, `addP256GuardianWithMixedSigs`, `addGuardianWithMixedSigs`,
    `proposeRecoveryWithSig`, `approveRecoveryWithSig`, `cancelRecoveryWithSig`,
    `removeGuardianWithMixedSigs`, `modifyTierLimitsWithMixedGuardians` are `NOT_IMPLEMENTED` stubs
    pointing at Batch 2 (`packages/core/src/actions/airAccountExtension.ts`).
- **KMS `openapi 0.23.0` → `0.23.1`** (doc-only pin; API/wire verified in-sync).
- **DVT `v1.3.0` → `v1.4.0`** (doc-only pin; wire-format unchanged — per-IP rate-limit + confirm flow
  are server-side, tracked in #82).
- **Radar fix**: the AirAccount address anchor in `scripts/upstream/upstream-radar.ts` now prefers the
  dedicated `docs/DEPLOYMENT-v<latest>.md` "Core addresses" table over CHANGELOG "Deployed" tables, so
  a release that does not republish a Deployed table no longer reads an older table and false-flags drift.
- Also closed three pre-existing doc-coverage gaps surfaced by the re-vendor: `buildGrantHash` /
  `buildP256GrantHash` (SessionKeyValidator views) and `createAccountWithDefaults` (factory write).

_No package versions bumped — that is the separate release step._

## [0.20.8] - 2026-06-18

**Address bug fix (single source of truth).** `@aastar/airaccount` carried its own hardcoded copy of protocol contract addresses, stale at `v0.17.2-beta.4`, while `@aastar/core` `CANONICAL_ADDRESSES` (the authority) was at `v0.19.0-beta.2` (Sepolia full redeploy). The airaccount server used the stale copy internally.

- `AIRACCOUNT_ADDRESSES` current Sepolia fields now **derive from `@aastar/core` `CANONICAL_ADDRESSES[11155111]`** — factory `0x52c5190E`, accountImpl `0x7fe62d51`, delegate/extension/agentRegistry/validatorRouter/BLS/sessionKey/forceExit/calldataParser realigned to v0.19.0-beta.2. Legacy/deprecated factory addresses retained for historical account recovery.
- Added `@aastar/core` as an `@aastar/airaccount` dependency + an anti-drift test asserting the derived fields equal `CANONICAL_ADDRESSES` (CI fails if they ever diverge again).
- Audit: confirmed `airaccount` was the ONLY package not sourcing addresses from `@aastar/core`; all others already do.

**SDK Code Integrity Hash**: `1b43e81d4cc394b44ed39665749d678666d9e7571054619f8da09aa64b04fec1`

## [0.20.7] - 2026-06-18

**viem-only — `ethers` fully removed.** Published with deps `viem` + `@simplewebauthn/browser` + `axios` (no ethers), Apache-2.0.

- **ethers → viem migration**: `@aastar/airaccount` (the last ethers consumer) migrated 100% to viem — provider hub, signer hub, all 16 services, BLS packing, signatures. Byte-for-byte equivalence proven by a differential parity layer, now ethers-free golden-fixture tests. `ethers` removed as a dependency everywhere (incl. root devDep + on-chain evidence scripts).
- **Passkey client decoupled from the YAA backend**: `YAAAClient` → `AirAccountClient`, `YAAAServerClient` → `AirAccountServerClient` (deprecated aliases kept). Passkey routes parameterized (`DEFAULT_PASSKEY_ROUTES`, overridable); dead `api.yetanotheraa.com` default removed. Official hosted Relying-Party will be `auth.aastar.io` (served by aNode).
- **Hardening**: typed wrappers for high-risk contract reads (gas budget, fund-custody address, guard allow/deny gates, session-key grant hashes); uint256 args enforced as `bigint`.
- Builds on **0.20.6** (repaired published `.d.ts` types + browser-build fix) and **0.20.5** (single-package `@aastar/sdk/kms` subpath + seamless multi-chain address auto-resolution).
- Tooling: SDK anvil business-regression harness repaired (address sync + honest pass/fail); TypeDoc API-doc generation restored.

**SDK Code Integrity Hash**: `55018672abdf24b1c9a66235c8f9f72d9e0c410ea6e1e5c9701fbca17bd68d5f`

## [0.20.1] - 2026-06-16

Upstream sync (radar-driven, detect→upgrade→test). Four upstreams moved on 2026-06-16:

- **SuperPaymaster** fresh Sepolia redeploy — 17 addresses re-synced + xPNTsToken `setSpenderDailyCapFor`/`spenderDailyCapOverride` (ABI + wrappers + tests).
- **KMS** openapi 0.22.0 → 0.23.0 (coverage already 100%; pin only).
- **AirAccount contracts** v0.18.0-beta.2 → v0.19.0-beta.2 — **FULL Sepolia redeploy**: although v0.19 has no new Solidity logic, the `ACCOUNT_VERSION`/`FACTORY_VERSION` bump to `"0.19.0"` changed bytecode and redeployed **all 11 addresses** (factory `0x52c5190E`, impl `0x7fe62d51`, BLS verifier `AAStarBLSAlgorithm 0xA9EE4f8A`→`0x68c381Ad`, aggregator `0x77f7bf95`, validator-router, session-key/force-exit/delegate/extension/agent-registry/calldata-parser). The DVT real-node E2E verifier was repointed to the new `AAStarBLSAlgorithm`.
- **DVT** (YetAnotherAA-Validator) v1.2.0 → v1.3.0 — new opt-in `POST /signature/sign` `{ status: "pending_confirmation", userOpHash }` response (CONFIRM_ENABLED high-value ops, released via `POST /signature/confirm`). The SDK now surfaces it as a typed `DvtPendingConfirmationError` from the co-sign assembly path instead of silently dropping the node; the full confirm-flow client remains tracked in #82.

Radar fix: the AirAccount address anchor now tracks the **latest upstream CHANGELOG deploy table** (a fixed version-specific E2E doc silently false-greened the v0.19 redeploy); self-contradiction now compares same-version docs only.

Compatible upstreams: AirAccount v0.19.0-beta.2 / SuperPaymaster v5.4.0-beta.1 (2026-06-16 redeploy) / KMS openapi 0.23.0 / DVT v1.3.0.

## [0.20.0] - 2026-06-16

> Compatible upstream versions: **AirAccount contracts v0.18.0-beta.2 · SuperPaymaster v5.4.0-beta.1 · KMS openapi 0.22.0 · DVT (YetAnotherAA-Validator) v1.2.0**.
> (Numbered 0.20.0 — `[0.19.0]` was already used by an earlier, unreleased CHANGELOG entry below.)

### Highlights this cycle
- **100% upstream ABI/API coverage** (KMS / SuperPaymaster / AirAccount), enforced by `scripts/coverage/check-doc-coverage.ts` + an ABI-absent-wrapper audit. Closed across waves: SuperPaymaster pre-flight/price/BLS-timelock reads, the governance/admin surface (Registry/BLSAggregator/DVTValidator/GTokenStaking/MicroPaymentChannel/ReputationSystem), the full AirAccount account/factory/session/agent surface, xPNTsToken finance, KMS `/UnfreezeKey`, and the KMS TEE remote-attestation endpoints (`/attestation` + `.well-known/attestation-measurements*`, #37/#12/#87).
- **AirAccount contracts synced to v0.18.0-beta.2** (full Sepolia redeploy — all 11 addresses updated to the E2E-verified beta.2 deployment, incl. the DVT verifier `AAStarBLSAlgorithm 0xA9EE4f8A`; re-vendored the 2 ABIs that changed: `+guardSetStrictMode` on the account, `-g2Add` on AAStarBLSAlgorithm); `microPaymentChannel` Sepolia config drift fixed.
- **issue #30 — 65+ ABI-absent wrappers repaired**: every action wrapper that called a `functionName` absent from its ABI (v5.x removed/renamed fns; would revert on-chain) was re-verified and fixed — RENAMED where the ABI has the fn, or made to THROW `NOT_IMPLEMENTED` where genuinely removed. `x402.ts` switched to `X402FacilitatorABI`.
- **DVT v1 client aggregation (#63)**: `dvtWire.ts` assembles the combined signature in the verifier's exact `[tier][P256][nodeIds][blsSig]` wire (byte-for-byte vs live Sepolia txs); an SDK-driven real-node E2E proves on-chain `AAStarBLSAlgorithm.validate = 0`.
- **Beta4 — agent on-chain lifecycle**: complete viem agent surface (`agentRegistry` + `airAccountFactory`) + a Sepolia E2E with real tx hashes (createAgentAccount → registerAgent → revokeAgent).
- **YAA #52 (Beta3.1)**: `issueXPNTs` fix, `checkResources`, batch SBT mint, registry queries + `getCommunityProfile` (event back-trace), `configureSBTRules`/`getCommunityStats`, `getMySBTId` fix; + repaired pre-existing dangling getters.
- **WebAuthn #49 challenge-binding (#58)**: TA-nonce → `clientDataJSON` ceremony across the KMS server-side signing paths (mainnet prerequisite before `ENFORCE_TA_CHALLENGE=true`).
- **AirAccount v0.18 + SuperPaymaster v5.4 ABI/address sync**; new `policyRegistry` / `x402Facilitator` / `timelockController` / `agentValidationRegistry` keys; `microPaymentChannel` + `pnts` realigned to the live deployments.
- **Docs**: README "Integration Infrastructure & Upstream Version Pins" (4 stacks) + mandatory `docs/RELEASE-CHECKLIST.md`.

### SuperPaymaster v5.4.0-beta.1 sync (chore/sync-superpaymaster-v5.4)

#### Added
- **`X402Facilitator` ABI** (`@aastar/core` `packages/core/src/abis/X402Facilitator.json`) +
  `X402FacilitatorABI` / `X402FacilitatorArtifact` exports. x402 micropayment settlement
  entrypoint (verify/settle EIP-3009 authorizations + direct xPNTs, operator/facilitator fees).
- **`x402Facilitator`** and **`timelockController`** keys added to `CANONICAL_ADDRESSES` for all
  chains (real on Sepolia `11155111`, zero on `10` / `11155420`). Sepolia x402Facilitator
  `0xFe95a77e4Db593E6EA88000Aad9cD1230BAB4512`, timelockController `0x6cEc100c9CDc6ee7D9EDe0533edD3554E641DdBF`.
  The x402 facilitator address is now resolvable from the SDK (previously absent everywhere).

#### Changed
- Re-synced `SuperPaymaster.json`, `Registry.json`, `PolicyRegistry.json` ABIs from the
  SuperPaymaster repo (v5.4 god-split / L-C surface).
- Fixed stale Sepolia addresses: SP impl comment `0xEB2C9Cb…` → **`0xE84Ae83E…`**;
  `registryImpl` in root `config.sepolia.json` `0x1bd28f89…` → **`0x0B5ce703…`**; added
  `x402Facilitator` / `policyRegistry` / `timelockController` and updated stale `spImpl` in
  `config.sepolia.json`.
- `@aastar/core` `0.18.0` → `0.18.1`.

### KMS v0.20.0 + ERC-8004 SDK integration (feat/kms-v0.20.0-integration)

#### ⚠ BREAKING CHANGES
- **`WebAuthnAssertion`** fields renamed from camelCase to **PascalCase** —
  `challengeId` → **`ChallengeId`**, `credential` → **`Credential`** — to match the KMS
  wire format (the server struct uses `#[serde(rename = "ChallengeId" / "Credential")]`).
  Any code constructing a `WebAuthnAssertion` literal must update the field casing.
  The previous camelCase shape never matched the server and would have been rejected.
- **`KmsBeginGrantSessionAuthResponse`** fields likewise PascalCased: `challengeId` →
  **`ChallengeId`**, `options` → **`Options`** (matches `AuthenticationOptionsResponse`).
- **`KmsSignGrantSessionRequest` / `KmsSignP256GrantSessionRequest`**: `contractScope`
  and `selectorScope` are now **`string`** (was `number`) — the KMS server types are
  `String` (`selectorScope` is a bytes4 hex); numeric values failed server deserialization.
- **Default KMS endpoint** is now `https://kms.aastar.io` (was `https://kms1.aastar.io`).

#### Added
- `KmsHttpClient` — shared KMS HTTP transport (`post`/`get`/`amzPost`/`postWithBearer`).
- `KmsManager` key methods: `sign` (message/EIP-155 tx), `getPublicKey`, `deriveAddress`,
  `listKeys`, `deleteKey`, `changePasskey`; `signTypedDataWithWebAuthn` now posts full
  EIP-712 typed data to `/kms/SignTypedData`; `beginWebAuthnAuth` uses `/BeginAuthentication`.
- `KmsAgentService` (agent TEE-JWT lifecycle), `KmsSessionService` (P256 session keys),
  `KmsPaymentSigner` (Micropayment / GToken EIP-3009 / x402 signers), `KmsMonitorService`
  (health/version/queueStatus/rollbackCounter/stats + `@internal` adminPurgeKey).
- `ERC8004Service` — ERC-8004 agent identity calldata encoders + chain-derived registry addresses.

## [0.19.0] - 2026-03-30

### Breaking Changes
- `AIRACCOUNT_ADDRESSES.sepolia.factory` now points to M7 r6 (`0x42f82d77...`).
  Existing M7 r5 accounts will have different CREATE2 addresses under the new factory.
  Old r5 factory address is preserved as `factoryM7r5Prev` for reference.

### Added
- `AccountManager.buildGuardianAcceptanceHash(owner, salt, factoryAddress, chainId, dailyLimit)` —
  computes the raw keccak256 guardian acceptance hash (guardians sign via `personal_sign`);
  `dailyLimit` is bound into the hash (M9 C-3 front-run fix); `salt` accepts `number | bigint`
- `AccountManager.createAccountWithGuardians(params)` — creates an account with
  two explicit user guardians + community guardian (v0.7+ only); throws for v0.6
- `AccountRecord` new optional fields: `dailyLimit`, `guardian1`, `guardian1Sig`,
  `guardian2`, `guardian2Sig` — persisted for deterministic initCode reconstruction
- `createAccount` accepts new optional `dailyLimit: bigint` parameter; written into
  the factory config so initCode stays identical across process restarts
- `TransferManager`: guardian accounts use `createAccountWithDefaults` for initCode
  (fixes sender/initCode mismatch that would cause bundlers to reject first UserOp)

## [0.18.0] - 2026-03-27

### M7 r5 SDK Upgrade (feat/m7-sdk-upgrade)

#### ⚠ BREAKING CHANGES
- **`AIRACCOUNT_ADDRESSES.sepolia.factory`** now points to the **M7 r5** factory contract (`0xa0007c5db27548d8c1582773856db1d123107383`). The previous M5 address has been renamed to **`factoryM5`** (`0xd72a236d84be6c388a8bc7deb64afd54704ae385`). Any existing code referencing `.factory` will now target the M7 contract, producing **different CREATE2 account addresses**. This affects counterfactual address derivation and asset routing for accounts created via the old factory.
  - Migration: use `.factoryM7` (explicit) or `.factoryM5` (legacy M5 accounts).
- **`SessionKeyService` constructor** no longer has default address values for `sessionKeyValidatorAddress` and `agentSessionKeyValidatorAddress`. Both addresses must now be passed explicitly to avoid cross-network address mismatches.
- **`SessionKeyService.encodeGrantAgentSession`** signature changed: the unused `account` parameter has been removed. Contract uses `msg.sender`; the first argument is now `sessionKey`.

#### Features
- M7 r5 contract addresses and ABIs (`compositeValidator`, `tierGuardHook`, `agentSessionKeyValidator`, `accountImpl`)
- F6 `GuardStateReader` — ETH and per-token spending state
- F7 OAPD address derivation (`getOapdAddress`, `getOapdAddressWithChainId`)
- F4 EIP-1193/6963 — `AirAccountEIP1193Provider`, `announceAirAccount()`, `watchProviders()`
- F4 `personal_sign` and `eth_signTypedData_v4` support in `AirAccountEIP1193Provider`
- F1 Hardware wallets — `connectLedger()` (WebHID ECDSA) + `createYubiKeySigner()` (WebAuthn P256, Tier 2/3)
- F2 Helios — `createHeliosTransport()` (a16z WASM light client viem transport)
- F3 ENS — `resolveEns()`, `lookupAddress()`, `resolveEnsVerified()`

## [0.17.0] - 2026-03-24

### V5.3 Agent Economy SDK
- **[FEATURE]** **@aastar/x402**: x402 payment client — EIP-3009 signing, payment header encode/decode, x402Fetch auto-retry
- **[FEATURE]** **@aastar/channel**: MicroPaymentChannel client — EIP-712 voucher signing, channel lifecycle management
- **[FEATURE]** **@aastar/cli**: CLI tool — `aastar x402/channel/agent` commands
- **[FEATURE]** **Core L1 Actions**: `x402Actions`, `agentActions`, `channelActions` — three new action factories
- **[SYNC]** SuperPaymaster ABI synced to V5.3.0 (x402 settlement, agent sponsorship, facilitator fees)
- **[ADDED]** MicroPaymentChannel ABI
- **[ADDED]** Address constants: microPaymentChannel, agentIdentityRegistry, agentReputationRegistry (Sepolia deployed)

## [0.24.1] - 2026-06-20
**SDK Code Integrity Hash**: `024642f426c83addcf4a1db7264a1858e89835c4752b83010ea0e5182e30bf76`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*
### ⛽ Gas Fee Strategy (PaymasterClient)
- **[FIX]** **Testnet/Mainnet Split Gas Pricing**:
  - Testnets (Sepolia, OP-Sepolia, Anvil, chainId 11155111/11155420/31337): apply `0.5 Gwei` floor on `maxPriorityFeePerGas` / `1.0 Gwei` floor on `maxFeePerGas`. Fixes `WaitForUserOperationReceiptTimeoutError` caused by Alchemy bundler's minimum fee requirement being higher than OP Sepolia's near-zero network fee.
  - Mainnet: pure dynamic `estimateFeesPerGas() × 1.2` (reduced from 1.5× — saves ~20% on reported maxFee while maintaining sufficient overhead for OP FIFO sequencer).
  - Strategy applied in both `estimateUserOperationGas` and `submitGaslessUserOperation`.
  - Added diagnostic log: `[PaymasterClient] Gas Pricing: TESTNET (0.5 Gwei floor) | priority=... maxFee=...`
- **[FIX]** **Retry Loop Extended**: max attempts 3→5 (`attempt < 4` guard), handles compound PVG + fee bump errors within a single retry pass.

### 🧰 Keeper (Price Updater)
- **[FIX]** **`cast send` Hang Prevention**: `runCastSend()` now applies a hard 90-second `SIGKILL` timeout. Previously `--timeout 60` only controlled receipt polling, not the subprocess itself—causing the keeper to block indefinitely when Alchemy rate-limited `eth_estimateGas`.
- **[FIX]** **Explicit Gas Price**: before each `sendUpdate`, keeper fetches `getGasPrice()` and passes it via `--gas-price` to `cast send`, eliminating cast's own `eth_estimateGas` call (which was the source of the hang).
- **[IMPROVED]** Print on-chain `priceStalenessThreshold()` for both SuperPaymaster and PaymasterV4 during INIT.
- **[IMPROVED]** Keeper anomaly docs: Chainlink stale + external/Chainlink deviation + external short-term volatility alerts documented.

### 🌐 Network Config
- **[FIX]** OP Sepolia `blockExplorer` URL changed from `optimism-sepolia.blockscout.com` → `sepolia-optimism.etherscan.io`. Affects all scripts/tests that use `getTxUrl('op-sepolia', ...)`.

### 📊 Analytics (Paper3 / Paper7)
- **[ADDED]** `packages/analytics/data/paper_gas_op_mainnet/2026-02-17/`: PaymasterV4 (n=36) and SuperPaymaster (n=43) baseline CSVs with strict single-UserOp + ERC20-transfer filter.
- **[ADDED]** `packages/analytics/data/paper_gas_op_mainnet/2026-02-18/`: Relaxed-filter datasets with sender field; `super_t2_sender.csv` (n=50) satisfies Paper3 SuperPaymaster sample target.
- **[ADDED]** `packages/analytics/data/industry_paymaster_baselines.csv`: Alchemy Gas Manager (n=50, mean=257k gas) and Pimlico ERC-20 PM (n=50, mean=387k gas) on-chain baselines for industry comparison.
- **[ADDED]** `packages/analytics/data/gasless_metrics_detailed.csv`: 21 records with full L1/L2 fee decomposition (L2GasUsed, L1GasUsed, L1FeesPaid, L2FeesPaid, ActualGasUsed).
- **[ADDED]** Paper7 exclusive datasets: credit cycle JSON records and liquidity velocity simulation CSVs under `data/paper7_exclusive/`.
- **[ADDED]** `packages/analytics/run_paper7_exclusive_data.sh` for Paper7 data pipeline.
- **[CHANGED]** `gasless_data_collection.csv` (v1): +31 rows; `gasless_data_collection_v2.csv`: +28 rows including T1=22, T2_SP_Credit=22, T5=20.
- **[ADDED]** `scripts/collect_paymaster_baselines.ts`: reproducible on-chain event collection with `--strict-transfer`, `--single-userop`, `--n`, `--append`, `--dedupe` flags.
- **[ADDED]** `scripts/collect_eoa_erc20_baseline.ts`: raw EOA ERC20 transfer baseline for comparison.
- **[ADDED]** `scripts/compute_cost_summary.ts`: aggregation script for cost breakdown tables.

### 📚 Docs
- **[CHANGED]** Regenerated API markdown output under `docs/api/`.
- **[ADDED]** `docs/guide/keeper.md`: keeper quickstart, anomaly detection, Telegram setup.

### 🗂️ Analytics Consolidation
- **[REFACTOR]** Moved all data collection scripts from `scripts/` root into `packages/analytics/scripts/` (git mv, history preserved):
  `collect_paymaster_baselines`, `collect_eoa_erc20_baseline`, `collect_industry_baseline`, `compute_cost_summary`, `gasless-collect`, `paper7-exclusive-data`, `paper7_credit_loop`, `paper7_reputation_credit`, `run_analytics_coordinator`, `run_paper7_exclusive_data.sh`, `fetch-tx-hashes`
- **[ADDED]** `packages/analytics/docs/OP_Mainnet_Gas_Analysis_Report.md`: gas cost evidence for Paper3/Paper7 (L1/L2 breakdown, PVG analysis, industry comparison, Mermaid pie charts).
- **[UPDATED]** `packages/analytics/README.md`: new directory tree, updated all command paths to `packages/analytics/scripts/...`.
- **Note**: Root shell scripts (`run-keeper-main.sh`, `run-optimism-tx-data.sh`, etc.) are unaffected — they only call `scripts/l4-*.ts` and `scripts/keeper.ts` which remain in place.

### 🔒 SDK Integrity
**SDK Code Integrity Hash**: `cebb1de2edab0fb63cd47684ab977488410262fa50e485045abc5901894a3f6f`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*


## [0.16.22] - 2026-02-11
**SDK Code Integrity Hash**: `89da8c80ebe6ad8b06adbd4946a00817b18ae79296550709b20bd9ca3af424f9`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

### 🌍 Multi-Chain & Infrastructure
- **[FEATURE]** **Optimism Mainnet Canonical Addresses**:
  - Embedded canonical contract addresses for Optimism (Chain ID: 10) in `@aastar/core`.
  - `NETWORK=optimism` now resolves `CHAIN_ID=10` by default when `CHAIN_ID` is not provided.

## [0.16.21] - 2026-02-11
**SDK Code Integrity Hash**: `8d5b71dda17e2cb746e4a70a98020b9c7a4f2b390a82804f7e5924b0bf5a51d5`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

### ⚡ Gasless Execution
- **[FIX]** **Paymaster V4 Cached Price Staleness**:
  - `PaymasterClient` now treats stale `cachedPrice` as invalid.
  - Testnets auto-refresh via `updatePrice()` when needed; mainnet requires a running keeper.
- **[FIX]** **Native UserOp Gas Defaults**:
  - Reduced `UserOpScenarioType.NATIVE` `verificationGasLimit` to a more realistic default.

### 🧰 Tooling & Regression
- **[ADDED]** EIP-2537 precompile verification script and historical check dataset.

## [0.16.20] - 2026-02-07
**SDK Code Integrity Hash**: `0a9c8a4a778bb1b64fac6fd29d8a61b2f9b02566f33b2de65e2c26e536f9fff8`
*(Excludes metadata/markdown to ensure stability / 排除文档文件以确保哈希稳定)*

### 🌍 Infrastructure & Distribution
- **[FEATURE]** **Canonical Address Solidification**: 
  - Hardcoded canonical contract addresses for Sepolia and OP Sepolia within `@aastar/core`.
  - SDK is now self-contained and ready for NPM distribution without requiring local JSON configuration files.
  - Maintained三级优先级 (ENV > Local Config > Canonical Defaults) to support flexible development.
- **[FIX]** **SuperPaymaster Price Refresh**: 
  - Fixed "UserOperation expired" errors by enabling automated owner-based price refreshes in `l4-setup.ts`.
  - Added Chainlink fallback logic for robust price synchronization on testnets.

### 🛡️ Integrity
- **[ADDED]** **SDK Source Integrity Monitoring**: 
  - Introduced a unique SHA-256 hash for the entire SDK source tree to ensure verifiable releases.

## [0.16.17] - 2026-02-07

### 🌍 Infrastructure & Compatibility
- **[FEATURE]** **Universal Browser Support**:
  - Refactored `@aastar/core` to support dual entry points via `package.json` exports.
  - **Browser**: Adds `dist/index.js` (Pure ESM) which is free of Node.js specific code (`createRequire`, `fs`), ensuring seamless integration with Vite/Next.js.
  - **Node.js**: Adds `dist/index.node.js` which automatically loads local `config.{network}.json` for backward compatibility.
  - Refactored `constants.ts` to support dynamic configuration injection via `applyConfig()`.

## 🛡️ SDK Integrity Verification

> [!IMPORTANT]
> **Security First**: To ensure you are using an official release and protect your private keys, always verify the integrity of the SDK code immediately after installation.

**Current Code Integrity Hash (v0.19.0)**:
`b39aef2a020061c37725d0e80295774dadadc7ff964fef723287bfc71520dbb5`

To verify, run this stable command (excludes non-code markdown files):
```bash
git ls-files -z | grep -zvE '\.md$' | xargs -0 sha256sum | sha256sum
```
The resulting hash must match the one listed in the [Changelog](./CHANGELOG.md).

## [0.16.14] - 2026-01-24

### 🌍 Multi-Chain & Infrastructure
- **[FEATURE]** **Standardized Config Loader**: 
  - Restructured `config.ts` to implement a robust multi-chain loading priority.
  - Internal Protocol Contracts (Registry, Paymasters, GToken) now strictly prioritize `config.{network}.json`.
  - Infrastructure Contracts (EntryPoint, PriceFeed) and URLs (RPC, Bundler) are now sourced primarily from `.env.{network}`.
- **[FIX]** **Hardcoded Dependencies Cleanup**: 
  - Successfully removed all remaining hardcoded `0x` addresses and `sepolia` string literals across all `tests/` and `examples/` scripts.
  - Every script now supports the `--network` parameter for dynamic environment switching.
- **[REPAIR]** **Reputation Activity Metrics**: Corrected the `opName` lookup string in `l4-reputation-tiers.ts` to align with the latest `l4-setup.ts` state files.

### ⚡ Gasless Execution Efficiency
- **[IMPROVED]** **SuperPaymaster Verification Tuning**: 
  - Implemented "Dynamic Nominal Gas Tuning" in `SuperPaymasterClient` to optimize `paymasterVerificationGasLimit`.
  - Resolved "Efficiency too low" (AA30) errors on Alchemy/Optimism-Sepolia by maintaining a strict balance between execution safety and bundler efficiency ratios (>= 0.4).

## [0.16.13] - 2026-01-23

### 🛡️ Security & Stability
- **[SECURITY]** **Strict Address Resolution**: 
  - Enforced strict environment variable lookup for third-party contract addresses (`entryPoint`, `simpleAccountFactory`, `priceFeed`) on non-Anvil networks.
  - Eliminated fallback to outdated `config.json` files to prevent deployment misconfigurations.
- **[SECURITY]** **Token Transfer Limits**:
  - Updated ABI to reflect new `MAX_SINGLE_TX_LIMIT` enforcement in `xPNTsToken`. SDK transactions respecting standard limits will continue to work; anomalous high-value transfers may now revert at the contract level.
- **[SECURITY]** **Operator Firewall**:
  - Updated ABI to reflect `autoApprovedSpenders` logic. 

### ⚙️ Core Improvements
- **[FIX]** **xPNTsToken Initialization**: Adjusted factory logic to support EIP-1167 Minimal Clones using `initialize()` pattern.
- **[SYNC]** **Contract ABIs**: Synchronized all ABIs with `SuperPaymaster` `v3.6.3`, including new governance functions `renounceFactory` and `emergencyRevokePaymaster`.


## [0.16.11] - 2026-01-19

### 📊 Gas Analytics & Reporting (New Package)
- **[NEW]** Added `@aastar/analytics` package for comprehensive gas analysis.
- **[FEATURE]** `CostCalculator`: Calculates true L1/L2 gas costs, protocol profit (10% premium + buffer), and user savings.
- **[FEATURE]** `AttributionAnalyzer`: Simulates L2 costs (Optimism model) to provide "Apple-to-Apple" competitiveness comparisons.
- **[REPORT]** `gas-analyzer-v4.ts`: Generates detailed reports showing ~28% protocol profit margin and ~400x savings vs. Ethereum L1.

### SDK & Core Enhancements
- **[FIX]** **Anni Gasless Fix**: Updated `l4-setup.ts` to use `updatePriceDVT` for refreshing stale SuperPaymaster price cache, preventing "UserOperation expired" errors.
- **[FIX]** **Duplicate Build Fix**: Resolved merge conflicts and duplicate identifiers in `packages/core` actions (e.g., `contracts.ts`, `actions/index.ts`).
- **[FIX]** **Build System**: Removed residual `*.test.ts` files in modification directories to ensure clean `tsc` builds.

### Regression & Testing
- **[IMPROVED]** `L4 Regression`: Full automation for Setup -> Funding -> Gasless Transactions -> Analytics.
- **[FEATURE]** `DVT Price Update`: Integrated DVT signature generation in test setup to simulate authenticated price updates.

- **[BREAKING]** Decoupled development and production build configurations.
  - Added `tsconfig.build.json` for strictly clean production builds (`pnpm build`).
  - Updated root `tsconfig.json` to retain `paths` mappings for rapid development (`tsx`).
  - Updated all `packages/*/tsconfig.json` to extend the build configuration.
- Fixed `packages/core` build output to correctly generate type definitions (`.d.ts`).

### SDK Core (`@aastar/core`)
- **[CHANGED]** `BaseClient` visibility update.
  - Changed `client` and `getStartPublicClient` from `protected` to `public` to allow easier extension and debugging in consuming applications.
- **[Check]** Standardized ABI exports.
  - Updated `abis/index.ts` to support both array-based and object-based (`{ abi: [] }`) ABI JSON formats, resolving compatibility issues with external artifacts.

### SDK Operator (`@aastar/operator`)
- **[FIXED]** ABI Property Access.
  - Fixed runtime error where `PaymasterOperatorClient` attempted to access `.abi` on a raw ABI array. Now uses the standardized `PaymasterABI` export.

### SDK EndUser (`@aastar/enduser`)
- **[FIXED]** `UserClient` build failure due to `BaseClient` visibility issues.

### Testing & Regression
- **[ADDED]** `run_sdk_regression.sh` now supports a strict `sepolia` environment mode with correct `.env` loading (`set -a`).
- **[ADDED]** `extract_v3_abis.sh` integration for reliable ABI synchronization from the SuperPaymaster project.
