/**
 * SuperPaymaster 5.5.0 per-network deployment selection (DRAFT — merged only after read-back).
 *
 * Two deployment modes exist, and the network decides which one applies:
 *  - `upgrade` (Sepolia): an in-place UUPS upgrade 5.4.2 -> 5.5.0. The proxy and the rest of the
 *    V5 stack keep their addresses; only the 5.5.0 additions are pinned (sp550Cutover.ts).
 *  - `fresh` (OP Sepolia, OP Mainnet): those chains ran SuperPaymaster-3.2.2 deployed WITHOUT a
 *    proxy (ERC-1967 impl slot = 0; sunset on OP Mainnet 2026-11-29), so 5.5.0 there is a fresh full V5 stack and every
 *    SP-owned entry of the address book changes. Those pins cover the whole SP-owned book.
 *
 * Selection is by network name only (`--network`); the chainId each name stands for comes from
 * viem's chain definitions, and callers assert the RPC's chainId against it before any read.
 * Every fresh entry is empty until the post-deploy two-RPC read-back fills it, so every
 * consumer fails closed. A release hold additionally blocks a chain even when its pins are
 * complete (none today: the OP Mainnet hold was lifted when the author sunset SP 3.2.2, 2026-11-29).
 */
import { isAddress, type Address } from 'viem';
import { optimism, optimismSepolia, sepolia } from 'viem/chains';
import { CANONICAL_ADDRESSES, type CanonicalAddresses } from './addresses.js';
// SP's own release-version table at the pinned tag (byte-identical, scripts/check-sp550-abis.ts): the version()
// strings a coexisting stack's contracts must report. Read from SP's file, never written here as constants.
import SP550_RELEASE_VERSIONS_RC8 from './sp550-release-versions.rc8.json' with { type: 'json' };
import { SP550_CERTIFIED_ADDRESS_KEYS, SP550_CUTOVER_PINS, sp550PinProblems, sp550PinnedAddressEntries, sp550UpgradeAddressProblems, type Sp550CutoverPins } from './sp550Cutover.js';

export type Sp550DeployMode = 'upgrade' | 'fresh';

/**
 * `coexist`: a fresh full stack deployed NEXT TO the chain's existing one (DSR 2026-11-19: rc.8 on Sepolia via
 * DeployLive, the 5.4.2 stack untouched). Its pins live in SP550_COEXIST_PINS under the network name, it never
 * switches CANONICAL_ADDRESSES, and callers select it explicitly (sp550AddressSet), so the default book stays
 * the existing stack.
 */
/**
 * `allowRc`: the network's release-tag policy, applied alike by the writer, the gate and the consumers. Only the rc.8
 * stack accepts `v5.5.0-rc.N` without the operator's --allow-rc (it IS the release candidate).
 */
export const SP550_NETWORKS = {
    sepolia: { chainId: sepolia.id, mode: 'upgrade', coexist: false, allowRc: false },
    'sepolia-rc8': { chainId: sepolia.id, mode: 'fresh', coexist: true, allowRc: true },
    'op-sepolia': { chainId: optimismSepolia.id, mode: 'fresh', coexist: false, allowRc: false },
    // DSR 2026-11-21: the rc.8 rehearsal moved to OP Sepolia, next to its existing stack (the default book stays it).
    'op-sepolia-rc8': { chainId: optimismSepolia.id, mode: 'fresh', coexist: true, allowRc: true },
    'op-mainnet': { chainId: optimism.id, mode: 'fresh', coexist: false, allowRc: false },
} as const satisfies Record<string, { chainId: number; mode: Sp550DeployMode; coexist: boolean; allowRc: boolean }>;

export type Sp550Network = keyof typeof SP550_NETWORKS;
export type Sp550CoexistNetwork = { [K in Sp550Network]: (typeof SP550_NETWORKS)[K]['coexist'] extends true ? K : never }[Sp550Network];

/** One network's entry with its name; a union over the networks, so `if (net.coexist)` narrows `net.network`. */
export type Sp550NetworkEntry = { [K in Sp550Network]: { network: K } & (typeof SP550_NETWORKS)[K] }[Sp550Network];

/** The network entry for a name, or throw listing the accepted names. */
export function resolveSp550Network(name: string | undefined): Sp550NetworkEntry {
    if (!name || !Object.prototype.hasOwnProperty.call(SP550_NETWORKS, name)) {
        throw new Error(`unknown SP 5.5.0 network ${JSON.stringify(name)}; expected one of ${Object.keys(SP550_NETWORKS).join(', ')}`);
    }
    const n = name as Sp550Network;
    return { network: n, ...SP550_NETWORKS[n] } as Sp550NetworkEntry;
}

/** Throw unless the chainId an RPC reports is the one the selected network stands for. */
export function assertSp550ChainId(network: Sp550Network, observedChainId: number): void {
    const expected = SP550_NETWORKS[network].chainId;
    if (observedChainId !== expected) {
        throw new Error(`--network ${network} expects chainId ${expected}, but the RPC reports ${observedChainId}; refusing to read`);
    }
}

type KeysOfUnion<T> = T extends unknown ? keyof T : never;
export type AddressBookKey = KeysOfUnion<CanonicalAddresses>;

/**
 * Who deploys each address-book entry on a fresh 5.5.0 chain. Typed as a Record over every key
 * of the SDK address book, so adding a key to CANONICAL_ADDRESSES without classifying it here is
 * a compile error rather than a silently unpinned address.
 *  - `sp`: written by SP's fresh deploy; required.
 *  - `sp-optional`: SP's, but a given chain may legitimately not have it. A fresh pin set must
 *    still account for every one of them: pinned, or listed in `absent` (SP's manifest says it
 *    was not deployed). Leaving one out is a problem, so nothing disappears silently.
 *  - `external`: not SP's deploy (EntryPoint, Chainlink, AirAccount / YAAA); checked
 *    through SP's own wiring where SP exposes it, never pinned from SP's manifest.
 */
/**
 * History keys the cutover writes (never live, never pinned): the replaced value of a switched entry.
 * DSR 2026-11-11: the orphaned v5.4 TimelockController stays only as timelockControllerLegacy.
 */
export type Sp550HistoryKey = 'timelockControllerLegacy';

export const SP550_ADDRESS_OWNER: Record<AddressBookKey | Sp550HistoryKey, 'sp' | 'sp-optional' | 'external'> = {
    registry: 'sp',
    gToken: 'sp',
    staking: 'sp',
    sbt: 'sp',
    reputationSystem: 'sp',
    superPaymaster: 'sp',
    paymasterFactory: 'sp',
    paymasterV4Impl: 'sp',
    blsAggregator: 'sp',
    dvtValidator: 'sp',
    aPNTs: 'sp',
    // ERC-8004 registries: optional (DSR 2026-11-20). DeployLive with ENABLE_AGENT_REGISTRIES=0 deploys none and
    // SP is wired to zero (the Sepolia rc.8 release); declared absent, the gate holds SP's identity and reputation
    // getters to zero (SP has no validation getter).
    agentIdentityRegistry: 'sp-optional',
    agentReputationRegistry: 'sp-optional',
    agentValidationRegistry: 'sp-optional',
    policyRegistry: 'sp',
    x402Facilitator: 'sp',
    timelockController: 'sp-optional', // SP schema 543f3498: a deployment may have none (pins declare it)
    paymasterV4: 'sp-optional',
    aPNTsPaymasterV4: 'sp-optional',
    PNTsPaymasterV4: 'sp-optional',
    pnts: 'sp-optional',
    xPNTsFactory: 'sp-optional',
    microPaymentChannel: 'sp-optional',
    blsValidator: 'sp-optional',
    entryPoint: 'external',
    priceFeed: 'external',
    simpleAccountFactory: 'external',
    aaStarBLSAlgorithm: 'external',
    aaStarValidator: 'external',
    aaStarBLSAggregator: 'external',
    sessionKeyValidator: 'external',
    forceExitModule: 'external',
    airAccountDelegate: 'external',
    calldataParserRegistry: 'external',
    airAccountFactoryV7: 'external',
    airAccountV7Impl: 'external',
    airAccountExtension: 'external',
    agentRegistry: 'external', // AirAccount's agent registry, not SP's agentIdentityRegistry
    timelockControllerLegacy: 'external', // history only: the replaced timelock, never a live entry
};

const keysOwnedAs = (o: 'sp' | 'sp-optional') =>
    (Object.keys(SP550_ADDRESS_OWNER) as AddressBookKey[]).filter((k) => SP550_ADDRESS_OWNER[k as keyof typeof SP550_ADDRESS_OWNER] === o);
export const SP550_FRESH_REQUIRED_ADDRESS_KEYS = keysOwnedAs('sp');
export const SP550_FRESH_OPTIONAL_ADDRESS_KEYS = keysOwnedAs('sp-optional');

/** A fresh-deploy pin set: the 5.5.0 pieces (as for an upgrade) plus the SP-owned address book. */
export interface Sp550FreshDeployPins extends Sp550CutoverPins {
    addresses?: Partial<Record<AddressBookKey, Address>>;
    // `absent` (sp-optional keys declared NOT deployed) is inherited from Sp550CutoverPins.
}

/**
 * Fresh-deploy pins per chain. Empty until the post-deploy two-RPC read-back; SP's OP manifest
 * track is not built yet, so there is nothing to pre-wire.
 */
export const SP550_FRESH_DEPLOY_PINS: Record<number, Sp550FreshDeployPins> = {
    [optimismSepolia.id]: {},
    [optimism.id]: {},
};

/**
 * Coexisting fresh stacks, by network name (a chain may carry one next to its existing stack). Empty until the
 * post-deploy two-RPC read-back fills it (scripts/sp550-pin-fill.ts), so every consumer fails closed.
 */
export const SP550_COEXIST_PINS: Record<Sp550CoexistNetwork, Sp550FreshDeployPins> = {
    'sepolia-rc8': {},
    // Hand-written from the sp550-pin-fill preview, verbatim (DSR one-time ruling, as for #477): SP pins file
    // pins.op-sepolia-rc8.v2.json (sha256 3c8b50e0aaab845ab10ec8e28f90851bd58d83245a090dc6c12a94da4755db65), gate PASS on two
    // providers at finalized block 51718521. --write stays refused; see the PR for the full preview output.
    'op-sepolia-rc8': {
        tag: "v5.5.0-rc.8",
        spVersion: "SuperPaymaster-5.5.3",
        superPaymaster: "0x3C73Dd3C576a594Dd1e7afDEEc9f8757C35A31E7",
        spImpl: "0x31FdBf9f475d4f67f0b3a745CAF909152b165908",
        spImplCodehash: "0x93ab6173aa07e817f9d447652f3fe121826549aafa1f56bbd3dc0847e7c7688a",
        spAdminExtension: "0x5491180bfb1ceB0fbc6eC48dea2E302248A16f04",
        superPaymasterLens: "0x62253AD4b62b782FB4151b66C5D857a35C36C19c",
        lensVersion: "SuperPaymasterLens-1.2.4",
        xPNTsFactoryV2: "0x2c873D7aFD9C10001078E9ABa703B535BCa00A67",
        xPNTsFactoryV1: "0xAA920BaA1833192c8D9393E43274dEA827d8174D",
        xPNTsTokenV2Impl: "0x8182376c9Ab5DE719495d796dea253139Dc67609",
        xPNTsTokenV2Ext: "0x0125B68420bf4bE60a185CbFB132d4137aA9333e",
        aoaProtocolRegistry: "0x42d299982F2E945e0A6D3Aa806a97E9f266a5C62",
        globalTierSource: "0x5f67d4970439FBB2C7DD41bb2e0A4c981AD04Ccb",
        aPNTsCapped: "0x41d1aa70fD501E23D36A29B2b16BE88AfEa4279e",
        registryImpl: "0x7ba33bE864B063534027aD7315bAd3796fEb1e1F",
        addresses: {
            registry: "0x4b71DB19fBA1a506E0b8ee729B6DC2001Aa19895",
            gToken: "0x85CC0DccA7cB54DAbF84A4d426287884333B31ea",
            staking: "0xF11847Ac193f23BBa5da378F74AAF2D785c5Bcec",
            sbt: "0x3BA7e0DAFf10A1a853eA2764396A9E4DfaDEe918",
            reputationSystem: "0xc681374655203ABD20635C1Db4ED7583584A8356",
            superPaymaster: "0x3C73Dd3C576a594Dd1e7afDEEc9f8757C35A31E7",
            paymasterFactory: "0x7Aaca96A18E6Dc0f1F9846eb2d6E635064d1dbE2",
            paymasterV4Impl: "0x77DA4F86FfB7F70eF9c408F4228eB323dD22D552",
            blsAggregator: "0x73b85a082bab7a392c9bB7006dBBC96bdCB19ade",
            dvtValidator: "0x486ADb0bD89761d07D040dAb132F5cE9D40BF206",
            aPNTs: "0x41d1aa70fD501E23D36A29B2b16BE88AfEa4279e",
            policyRegistry: "0xdb4D6642D419ec6c362f88b21bAB4a8616D759a4",
            x402Facilitator: "0x58Cf2139b8096A76AE481DA80Fcd49fAe74C821c",
            xPNTsFactory: "0x2c873D7aFD9C10001078E9ABa703B535BCa00A67",
            microPaymentChannel: "0x6c80aAC129b9A9FFB6Cc60BB4dBAc30aC4cef864",
            timelockController: "0x7dD4ac1Bdd8787e06960290Fbc40A39d19E4A148",
        },
        readbackBlock: 51714812n,
        codehashes: {
            superPaymaster: "0xbfa8a49f3061225d6e1298934a59b43ee6ab3c042b13fc572712709ff6cc7ec0",
            spImpl: "0x93ab6173aa07e817f9d447652f3fe121826549aafa1f56bbd3dc0847e7c7688a",
            spAdminExtension: "0x6fca60dbc4362147f9cd5a714acc02185cb8d8f299b3aa94ef4786ce73c87e5d",
            superPaymasterLens: "0x5e70f19bc03091ab6d9f3fe5fdae304d0553eac69e847642c0c6e0486b6104c8",
            xPNTsFactoryV2: "0x54029707189b0c452bd415f8df69d2287d4fc7aae92508c62be687cc47d36b9e",
            xPNTsTokenV2Impl: "0xeef544b61abcbc1854689fa4839141194328366aa6ad096e8c74fe0abc4dd105",
            xPNTsTokenV2Ext: "0x7869eea1998e1a9a49b427d620b71c2ea24f28868ee3ab437007bb41b331bccb",
            aoaProtocolRegistry: "0x14b95e6c2b6630b835f4253ac5d667980288de98461dcda9580e25df78fb5551",
            globalTierSource: "0x1ee77579fabea9c96b431f32f4674821903c3259fad2063ff8ecca81701a2e08",
            aPNTsCapped: "0x472dee9e06f00ebc8af3637ed099bdd05f398beb60f4582ef10679a04f377b79",
            registryImpl: "0x888a281aaea1e39f7941c2fe8d86382e9ee85099d04b0ee7fa236f0d3a4b6b9a",
            "addresses.registry": "0xbfa8a49f3061225d6e1298934a59b43ee6ab3c042b13fc572712709ff6cc7ec0",
            "addresses.gToken": "0xd913735292bbb719965633db324012a67a7c68da00ecd100304f1ff7586799a7",
            "addresses.staking": "0x3e1faac836ff1d07a93d3126adb12cf60aa4c9c323cfa23f65e6c8fc9d3f70fd",
            "addresses.sbt": "0x707a2249fe006f8f7208790f10cd6b3be59d0a38e08f1d14a035776e87f4ad76",
            "addresses.reputationSystem": "0x26d9c68df58353770b2b4c2981825289d9ae6ea759978f66620bd8a9f9dc7d8e",
            "addresses.superPaymaster": "0xbfa8a49f3061225d6e1298934a59b43ee6ab3c042b13fc572712709ff6cc7ec0",
            "addresses.paymasterFactory": "0xcdf4c0bd82f4d90c8eb37b3eaf8260b1679d0e17d8b657ca451d59ac669ab87c",
            "addresses.paymasterV4Impl": "0x56f230b9680d91d79bf29822858ce0c429936f8a435515fa3c469890c1a9177e",
            "addresses.blsAggregator": "0x3424c752c0e419708e537add0894a9d2996d03d11f5adbb1a111e28708181387",
            "addresses.dvtValidator": "0x38213a1952556144b535a347527fb6594777b2bc8168b76e0d1ad44362166eeb",
            "addresses.aPNTs": "0x472dee9e06f00ebc8af3637ed099bdd05f398beb60f4582ef10679a04f377b79",
            "addresses.policyRegistry": "0xe749027a38ac0de34b78e224594e76340bc109027e6bb7fbdafc5008dc424969",
            "addresses.x402Facilitator": "0x4cdf15c2a70f2c5a0948661750e5a47193501a3d7342f5ca67d144b7c9f0462a",
            "addresses.xPNTsFactory": "0x54029707189b0c452bd415f8df69d2287d4fc7aae92508c62be687cc47d36b9e",
            "addresses.microPaymentChannel": "0xad5689604c134943aba6de2c4b9a455ccd45d45a474823b120b9404a5077d8c8",
            xPNTsFactoryV1: "0x09135152a9b3d0d5f17e1644abb2a3603a6bc4cb2345df6f7b58b65e9dc37ca3",
            "addresses.timelockController": "0x41aec1b7c7ca0a08113cd691258bd8e41aa99ed54e1fd2b668807b86f04d8ff6",
        },
        absent: ["agentIdentityRegistry", "agentReputationRegistry", "agentValidationRegistry", "paymasterV4", "aPNTsPaymasterV4", "PNTsPaymasterV4", "pnts", "blsValidator", "disclosureRegistry"],
    },
};

/** The pin table entry the gate and the consumers read for a network: by name for a coexisting stack, else by chain. */
export function sp550PinsFor(network: Sp550Network): { table: string; key: string; pins: Sp550FreshDeployPins | undefined } {
    const n = SP550_NETWORKS[network];
    if (n.coexist) return { table: 'SP550_COEXIST_PINS', key: network, pins: SP550_COEXIST_PINS[network as Sp550CoexistNetwork] };
    if (n.mode === 'fresh') return { table: 'SP550_FRESH_DEPLOY_PINS', key: String(n.chainId), pins: SP550_FRESH_DEPLOY_PINS[n.chainId] };
    return { table: 'SP550_CUTOVER_PINS', key: String(n.chainId), pins: SP550_CUTOVER_PINS[n.chainId] };
}

/**
 * The address book a fresh pin set stands for: the chain's shipped book with every SP-owned entry taken from the
 * pins and each key the pins declare absent set to the zero address (the book's "not deployed", so it overrides a
 * chain default in a `{ ...defaults, ...addresses }` merge instead of letting the old stack's entry through), and
 * the client-factory aliases (gTokenStaking = staking, mySBT = sbt) taken from the same set. External entries
 * (EntryPoint, price feed, AirAccount) stay the shipped ones; the gate checks SP's wiring against them.
 */
export function sp550OverlayBook(shipped: Record<string, unknown>, pins: Sp550FreshDeployPins): Record<string, unknown> {
    const out: Record<string, unknown> = { ...shipped };
    for (const [k, owner] of Object.entries(SP550_ADDRESS_OWNER)) {
        if (owner !== 'external') delete out[k];
    }
    // The shipped stack's history is not this stack's: zeroed, so a merge into chain defaults does not inherit it.
    out.timelockControllerLegacy = ZERO;
    for (const k of pins.absent ?? []) if (k !== 'disclosureRegistry') out[k] = ZERO;
    Object.assign(out, pins.addresses ?? {});
    out.gTokenStaking = out.staking;
    out.mySBT = out.sbt;
    return out;
}

/**
 * A coexisting stack's complete address set: every book key (zero address = not deployed; the history key
 * timelockControllerLegacy is always zero, it belongs to the shipped stack) plus the client aliases.
 */
export type Sp550AddressSet = Record<AddressBookKey | 'gTokenStaking' | 'mySBT', Address>;

/**
 * The full address set of a coexisting stack, after the complete fresh-deploy validation (with the network's tag
 * policy) and any release hold: what a caller passes as a client's `addresses` to select it (e.g. `--network
 * sepolia-rc8`). Every key is present, so nothing falls back to the chain's default stack. Throws until its pins
 * are read back.
 */
export function sp550AddressSet(network: Sp550CoexistNetwork, pins: Sp550FreshDeployPins | undefined = SP550_COEXIST_PINS[network]): { chainId: number; pins: Sp550ValidatedPins<Sp550FreshDeployPins>; absent: string[]; addresses: Sp550AddressSet } {
    const n = SP550_NETWORKS[network] as { chainId: number; coexist: boolean; allowRc: boolean } | undefined;
    if (!n?.coexist) throw new Error(`${JSON.stringify(network)} is not a coexisting SP 5.5.0 network`);
    const { problems, hold } = sp550NetworkPinProblems(network, pins);
    const valid = freshPinsOrThrow(n.chainId, pins, {}, hold, problems, true);
    const book = sp550OverlayBook((CANONICAL_ADDRESSES as Record<number, Record<string, unknown>>)[n.chainId] ?? {}, valid);
    const keys = [...Object.keys(SP550_ADDRESS_OWNER), 'gTokenStaking', 'mySBT'];
    const missing = keys.filter((k) => typeof book[k] !== 'string' || !isAddress(book[k] as string, { strict: false }));
    if (missing.length) throw new Error(`${network}: address set incomplete (${missing.join(', ')}); refusing a partial set`);
    const addresses = Object.fromEntries(keys.map((k) => [k, book[k]])) as Sp550AddressSet;
    return { chainId: n.chainId, pins: valid, absent: [...(valid.absent ?? [])].filter((k) => k !== 'disclosureRegistry'), addresses };
}

/** A deployment does not include a contract the caller is about to use (zero / missing / malformed address). */
export class Sp550NotDeployedError extends Error {
    constructor(readonly deployment: string, readonly key: string, readonly value: unknown) {
        super(`the ${deployment} deployment does not include ${key} (${value === undefined ? 'no entry' : String(value)}); refusing before anything is signed or sent`);
        this.name = 'Sp550NotDeployedError';
    }
}

/**
 * The address of `key` in a deployment's address set, or throw Sp550NotDeployedError. The zero address is the book's
 * "not deployed": a transaction, transfer or calldata built with it would go to (or burn at) address zero, so every
 * path that signs, sends or encodes an address takes it through here (DSR 2026-11-19). Also for addresses read from
 * the chain (e.g. SP.REGISTRY(), an operator's xPNTs token): pass them as `{ [label]: value }`.
 */
export function requireDeployedAddress(set: Record<string, unknown> | undefined, key: string, deployment: string): Address {
    const v = set?.[key];
    if (typeof v !== 'string' || !isAddress(v, { strict: false }) || /^0x0{40}$/i.test(v)) throw new Sp550NotDeployedError(deployment, key, v);
    return v as Address;
}

/**
 * SP-owned addresses of a coexisting stack's pins that are also SP-owned addresses of the chain's shipped stack
 * (the shipped book, including its history). A coexisting stack is a separate deployment: a pin naming the old
 * stack's token, staking or SBT would make a hybrid that the gate's wiring reads do not all reach. Sharing an entry
 * on purpose is a reviewed entry in SP550_COEXIST_SHARED_KEYS, none today.
 */
/**
 * SP-owned addresses of a stack that was retired from a chain's book (its entries there are now zero), by chain. A
 * coexisting stack on that chain must still not reuse or point at them: the book can no longer supply them, so they
 * are kept here. OP Mainnet: SuperPaymaster 3.2.2, sunset 2026-11-29 (EntryPoint deposit withdrawn).
 */
export const SP550_RETIRED_STACK_ADDRESSES: Readonly<Record<number, Readonly<Record<string, string>>>> = Object.freeze({
    [optimism.id]: Object.freeze({
        registry: '0x997686219F31405503D32728B1f094F115EF24e7',
        gToken: '0x8d6Fe002dDacCcFBD377F684EC1825f2E1ab7ef6',
        staking: '0x7A1216C2d814D2389698C64eD23AA1aA9Eb6343E',
        sbt: '0x28eBFc5fc03B1d7648254AbF1C7B39DbFdef1a94',
        reputationSystem: '0xA9560898dC0eE4F9Ed3F1db17dbf74dE65e925c2',
        superPaymaster: '0xA2c9A6e95f19f5D2a364CBCbB5f0b32B1B4d140E',
        paymasterFactory: '0x58A7F6E44a57028A255794119F8b37124c9a7eB8',
        paymasterV4: '0x67a70a578E142b950987081e7016906ae4F56Df4',
        paymasterV4Impl: '0xc4dd13F7825409EEC13FBCBdD9D8f6d618207cca',
        xPNTsFactory: '0x864971a26384d9DCC7115f0bBC428e2623F28b6e',
        blsAggregator: '0x1C305372ecc5a36CBef1FA371392234bCD55eB19',
        blsValidator: '0xA88ADec5A8dc422B57488272d5aD5913d728942A',
        dvtValidator: '0x31Ede6454a56293f7cf2323CA5d5F9a6230558Fb',
        aPNTs: '0x0B41C78081B5A141eb4C3C7E7FD8E58A7Bde553B',
    }),
});

/**
 * The addresses a coexisting stack on `chainId` must not reuse or name, keyed by lower-case address, valued by the
 * book key they held: the non-zero SP-owned entries of the shipped book (plus its timelock history), and the chain's
 * retired stack (SP550_RETIRED_STACK_ADDRESSES). One definition for the pin-overlap check and the gate's getter scan.
 */
export function sp550ForbiddenStackAddresses(chainId: number, shipped: Record<string, unknown>): Map<string, string> {
    const old = new Map<string, string>();
    for (const [k, owner] of Object.entries(SP550_ADDRESS_OWNER)) {
        const v = shipped[k];
        if ((owner !== 'external' || k === 'timelockControllerLegacy') && typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v) && !/^0x0{40}$/i.test(v)) old.set(v.toLowerCase(), k);
    }
    for (const [k, v] of Object.entries(SP550_RETIRED_STACK_ADDRESSES[chainId] ?? {})) {
        if (!old.has(v.toLowerCase())) old.set(v.toLowerCase(), `${k} (retired stack)`);
    }
    return old;
}

export const SP550_COEXIST_SHARED_KEYS: Record<Sp550CoexistNetwork, readonly string[]> = { 'sepolia-rc8': [], 'op-sepolia-rc8': [] };
export function sp550CoexistOverlapProblems(network: Sp550CoexistNetwork, pins: Sp550FreshDeployPins | undefined): string[] {
    const n = SP550_NETWORKS[network] as { chainId: number } | undefined;
    if (!n || !pins) return [];
    const shipped = (CANONICAL_ADDRESSES as Record<number, Record<string, unknown>>)[n.chainId] ?? {};
    const old = sp550ForbiddenStackAddresses(n.chainId, shipped);
    const shared = new Set(SP550_COEXIST_SHARED_KEYS[network] ?? []);
    return sp550PinnedAddressEntries(pins)
        .filter((e): e is [string, string] => typeof e[1] === 'string' && old.has(e[1].toLowerCase()))
        .filter(([k]) => !shared.has(k.replace(/^addresses\./, '')))
        .map(([k, a]) => `${k} ${a} is the shipped stack's ${old.get(a.toLowerCase())}; a coexisting stack must not reuse it`);
}

/** SP's release-version table for each coexisting stack (the tag's deployments/release-versions.<rc>.json). */
export const SP550_RELEASE_VERSIONS: Record<Sp550CoexistNetwork, Readonly<Record<string, string>>> = {
    'sepolia-rc8': SP550_RELEASE_VERSIONS_RC8 as Record<string, string>,
    // The same rc.8 contracts (SP contracts/src unchanged since the tag), deployed on OP Sepolia.
    'op-sepolia-rc8': SP550_RELEASE_VERSIONS_RC8 as Record<string, string>,
};
/** Where each release-versions contract sits in a pin set (top-level pin or address-book key). */
export const SP550_RELEASE_VERSION_ENTRY: Readonly<Record<string, string>> = {
    SuperPaymaster: 'superPaymaster', Registry: 'addresses.registry', xPNTsFactoryV2: 'xPNTsFactoryV2',
    GTokenStaking: 'addresses.staking', GTokenAuthorization: 'addresses.gToken', APNTsCapped: 'aPNTsCapped',
};

/**
 * Why a release-versions table cannot be used (Daybreak #469 H1): its key set must be exactly the contracts the SDK
 * maps (SP550_RELEASE_VERSION_ENTRY, no more, no fewer) and every value a non-empty version string. Checked before
 * the table is used; a table that drops a key would otherwise drop a comparison.
 */
export function sp550ReleaseVersionsProblems(table: Readonly<Record<string, unknown>> | undefined): string[] {
    if (!table || typeof table !== 'object') return ['release-versions: no table'];
    if (Array.isArray(table)) return ['release-versions: the table is an array, not an object'];
    const want = Object.keys(SP550_RELEASE_VERSION_ENTRY).sort(), have = Object.keys(table).sort();
    const p: string[] = [];
    const missing = want.filter((k) => !have.includes(k)), extra = have.filter((k) => !want.includes(k));
    if (missing.length) p.push(`release-versions: missing ${missing.join(', ')}`);
    if (extra.length) p.push(`release-versions: unmapped ${extra.join(', ')} (add a pin / ABI mapping first)`);
    for (const k of want) {
        const v = table[k];
        // No whitespace anywhere (a trailing "\n" would satisfy `$`), then NAME-MAJOR.MINOR…
        if (Object.prototype.hasOwnProperty.call(table, k) && (typeof v !== 'string' || /\s/.test(v) || !/^[A-Za-z][A-Za-z0-9]*-\d+\.\d+(\.\d+)?([.-][0-9A-Za-z]+)*$/.test(v))) p.push(`release-versions: ${k} ${JSON.stringify(v)} is not a version string`);
    }
    return p;
}

/**
 * Release holds of a coexisting stack, by network name: independent of the chain's other stack, so holding one
 * Sepolia deployment never holds (or releases) the other.
 */
export const SP550_COEXIST_HOLDS: Partial<Record<Sp550CoexistNetwork, string>> = {};

/** The release hold that applies to a network: by name for a coexisting stack, by chain (SP550_RELEASE_HOLDS) otherwise. */
export function sp550HoldFor(network: Sp550Network): string | undefined {
    const n = SP550_NETWORKS[network];
    return n.coexist ? SP550_COEXIST_HOLDS[network as Sp550CoexistNetwork] : SP550_RELEASE_HOLDS[n.chainId];
}

/**
 * Everything wrong with a network's pins, by NETWORK (not chain): its mode's rule set with its tag policy, and for a
 * coexisting stack the overlap with the chain's shipped stack; plus the hold that applies to it. The one validation the
 * gate, the read-back comparator and sp550AddressSet share.
 */
export function sp550NetworkPinProblems(network: Sp550Network, pins: Sp550FreshDeployPins | undefined, opts: { allowRc?: boolean } = {}): { problems: string[]; hold: string | undefined } {
    const n = SP550_NETWORKS[network];
    const allowRc = !!opts.allowRc || n.allowRc;
    const problems = n.mode === 'fresh' ? sp550FreshPinProblems(pins, { allowRc }) : sp550UpgradePinProblems(pins, { allowRc });
    if (n.coexist) problems.push(...sp550CoexistOverlapProblems(network as Sp550CoexistNetwork, pins));
    // The pinned SuperPaymaster version is the release's own (SP's release-versions table), not a free-form pin.
    const rv = n.coexist ? SP550_RELEASE_VERSIONS[network as Sp550CoexistNetwork] : undefined;
    if (n.coexist) problems.push(...sp550ReleaseVersionsProblems(rv));
    if (rv && pins?.spVersion !== undefined && pins.spVersion !== rv.SuperPaymaster) problems.push(`spVersion ${JSON.stringify(pins.spVersion)} is not the release's ${JSON.stringify(rv.SuperPaymaster)} (SP release-versions)`);
    return { problems, hold: sp550HoldFor(network) };
}

/**
 * Chains whose 5.5.0 pins must not ship in a release even when complete, with the reason. Empty: the OP Mainnet hold
 * (SuperPaymaster-3.2.2's EntryPoint deposit and stake) was lifted on 2026-11-29, when the author sunset 3.2.2 and
 * withdrew its deposit.
 */
export const SP550_RELEASE_HOLDS: Record<number, string> = {};

const ZERO = '0x0000000000000000000000000000000000000000';

/** Everything wrong with a fresh-deploy pin set (empty array = usable, hold aside). */
export function sp550FreshPinProblems(pins: Sp550FreshDeployPins | undefined, opts: { allowRc?: boolean } = {}): string[] {
    const problems = sp550PinProblems(pins, opts);
    const book = pins?.addresses ?? {};
    const absent = new Set<string>(pins?.absent ?? []);
    for (const k of SP550_FRESH_REQUIRED_ADDRESS_KEYS) {
        // The certified keys are already reported by sp550PinProblems.
        if (book[k] === undefined && !(SP550_CERTIFIED_ADDRESS_KEYS as readonly string[]).includes(k)) problems.push(`addresses.${k}: unpinned`);
    }
    for (const k of SP550_FRESH_OPTIONAL_ADDRESS_KEYS) {
        if (book[k] === undefined && !absent.has(k)) problems.push(`addresses.${k}: neither pinned nor declared absent`);
        if (book[k] !== undefined && absent.has(k)) problems.push(`addresses.${k}: pinned and declared absent`);
    }
    for (const k of absent) {
        // disclosureRegistry is a top-level pin, not a book key (sp550PinProblems checks it).
        if (k !== 'disclosureRegistry' && SP550_ADDRESS_OWNER[k as AddressBookKey] !== 'sp-optional') problems.push(`absent: ${k} is not an sp-optional key`);
    }
    // DSR 2026-11-21: X402Facilitator and GTokenAuthorization name the 3.x factory, which a fresh deploy keeps.
    if (pins !== undefined && pins.xPNTsFactoryV1 === undefined) problems.push('xPNTsFactoryV1: unpinned (the 3.x xPNTsFactory X402Facilitator and GTokenAuthorization are bound to)');
    problems.push(...sp550BookOwnershipProblems(pins));
    if (pins?.superPaymaster && book.superPaymaster && pins.superPaymaster.toLowerCase() !== book.superPaymaster.toLowerCase()) {
        problems.push(`superPaymaster ${pins.superPaymaster} != addresses.superPaymaster ${book.superPaymaster}`);
    }
    // The book entries an upgrade derives from top-level pins are the same contracts in a fresh set:
    // aPNTs = aPNTsCapped, xPNTsFactory = xPNTsFactoryV2 (the factory the SDK uses is the V2 one).
    for (const [k, top] of [['aPNTs', 'aPNTsCapped'], ['xPNTsFactory', 'xPNTsFactoryV2']] as const) {
        const t = pins?.[top];
        if (t === undefined) continue; // the missing top-level pin is reported by sp550PinProblems
        if (absent.has(k)) problems.push(`addresses.${k}: declared absent, but ${top} is pinned (${t})`);
        else if (book[k] !== undefined && String(book[k]).toLowerCase() !== String(t).toLowerCase()) problems.push(`addresses.${k} ${book[k]} != ${top} ${t} (one contract)`);
    }
    problems.push(...sp550PinAliasProblems(pins));
    return problems;
}

/**
 * `addresses` names only SP-owned book keys, and so does every `codehashes.addresses.<key>` (a
 * hash for each listed entry is required by sp550PinProblems). Only this table knows which keys SP deploys.
 */
export function sp550BookOwnershipProblems(pins: Sp550CutoverPins | undefined): string[] {
    const problems: string[] = [];
    for (const k of Object.keys(pins?.addresses ?? {})) {
        const owner = SP550_ADDRESS_OWNER[k as AddressBookKey];
        if (owner === undefined) problems.push(`addresses.${k}: not an address-book key`);
        else if (owner === 'external') problems.push(`addresses.${k}: external, not pinned from SP's deploy`);
    }
    const spOwned = (k: string) => SP550_ADDRESS_OWNER[k as AddressBookKey] === 'sp' || SP550_ADDRESS_OWNER[k as AddressBookKey] === 'sp-optional';
    if (pins?.codehashes && typeof pins.codehashes === 'object') {
        for (const k of Object.keys(pins.addresses ?? {})) {
            if (spOwned(k) && pins.codehashes[`addresses.${k}`] === undefined) problems.push(`codehashes.addresses.${k}: unpinned (every pinned address needs its runtime codehash)`);
        }
        for (const name of Object.keys(pins.codehashes)) {
            if (name.startsWith('addresses.') && !spOwned(name.slice('addresses.'.length))) problems.push(`codehashes.${name}: not an SP-owned address-book key`);
        }
    }
    return problems;
}

/**
 * A pin set that passed validation: every field is set except the two that may be legitimately empty,
 * `absent` and `disclosureRegistry` (declared absent when 5.5.0 deploys none).
 */
export type Sp550ValidatedPins<T extends Sp550CutoverPins> = Required<Omit<T, 'absent' | 'disclosureRegistry'>> & Pick<T, 'absent' | 'disclosureRegistry'>;

/**
 * Upgrade pins for a chain, or throw naming every problem — the full upgrade rule set (fields,
 * codehashes, book ownership, aliases) and any release hold. Consumers use this, not the field-level
 * requireSp550CutoverPins.
 */
export function requireSp550UpgradePins(
    chainId: number,
    pins = SP550_CUTOVER_PINS[chainId],
    opts: { allowRc?: boolean } = {},
): Sp550ValidatedPins<Sp550CutoverPins> {
    // A non-integer id (e.g. the string "10" from an untyped caller) would match no entry below and fall through to the
    // field-only rules; the old hold table caught it only because object keys coerce. Refuse it outright.
    if (!Number.isSafeInteger(chainId)) throw new Error(`chain id ${String(chainId)} is not an integer`);
    // A chain SP550_NETWORKS registers only as fresh (OP Mainnet, OP Sepolia) has no in-place upgrade: refuse
    // upgrade-format pins for it, whatever the caller supplies. With the OP Mainnet hold lifted this is the only
    // thing that stops chain 10 here. A chain with no entry at all keeps the field-level rules alone.
    const hosts = Object.values(SP550_NETWORKS).filter((x) => x.chainId === chainId);
    if (hosts.length && !hosts.some((x) => x.mode === 'upgrade')) {
        throw new Error(`chain ${chainId} has no in-place SP 5.5.0 upgrade (SP550_NETWORKS registers it as a fresh deploy); validate it with requireSp550FreshDeployPins or by network`);
    }
    const problems = sp550UpgradePinProblems(pins, opts);
    const hold = SP550_RELEASE_HOLDS[chainId];
    if (hold) problems.push(`release hold: ${hold}`);
    if (problems.length) {
        throw new Error(
            `SuperPaymaster 5.5.0 cutover pins for chain ${chainId} are not usable (${problems.join('; ')}). ` +
                `They are read back from the chain after the upgrade; until then the SDK must not use 5.5.0 addresses.`,
        );
    }
    return pins as Sp550ValidatedPins<Sp550CutoverPins>;
}

/** Pins for a chain, or throw naming every problem: the full upgrade rule set (same as requireSp550UpgradePins). */
export const requireSp550CutoverPins = requireSp550UpgradePins;

/** Everything wrong with an in-place upgrade's pin set (empty array = usable, hold aside). */
export function sp550UpgradePinProblems(pins: Sp550CutoverPins | undefined, opts: { allowRc?: boolean } = {}): string[] {
    // xPNTsFactoryV1 is a fresh stack's 3.x factory: an upgrade keeps its factories, and its gate never checks that pin's wiring.
    const freshOnly = pins?.xPNTsFactoryV1 !== undefined ? ['xPNTsFactoryV1: a fresh-deploy pin; an upgrade does not pin it'] : [];
    return [...sp550PinProblems(pins, opts), ...freshOnly, ...sp550UpgradeAddressProblems(pins), ...sp550BookOwnershipProblems(pins), ...sp550PinAliasProblems(pins)];
}

/**
 * Fresh-deploy pins for a chain, or throw naming every problem and any release hold. Holds come
 * only from SP550_RELEASE_HOLDS; there is deliberately no override, so lifting one is a reviewed
 * change to that table that records the author's decision.
 */
export function requireSp550FreshDeployPins(
    chainId: number,
    pins = SP550_FRESH_DEPLOY_PINS[chainId],
    opts: { allowRc?: boolean } = {},
): Sp550ValidatedPins<Sp550FreshDeployPins> {
    // By chain only for a chain whose fresh stack is its own: a chain that also hosts a coexisting stack is validated by
    // network (sp550AddressSet), or its holds and overlap rules would be skipped. OP Sepolia hosts op-sepolia-rc8, so
    // chain 11155420 throws here until that entry is removed (FU-136, before a chain-keyed OP Sepolia release).
    const hosts = Object.values(SP550_NETWORKS).filter((x) => x.chainId === chainId);
    if (hosts.some((x) => x.coexist) || !hosts.some((x) => x.mode === 'fresh' && !x.coexist)) {
        throw new Error(`chain ${chainId} has no chain-keyed fresh SP 5.5.0 stack; validate a coexisting stack by network (sp550AddressSet / sp550NetworkPinProblems)`);
    }
    return freshPinsOrThrow(chainId, pins, opts, SP550_RELEASE_HOLDS[chainId], []);
}

function freshPinsOrThrow(chainId: number, pins: Sp550FreshDeployPins | undefined, opts: { allowRc?: boolean }, hold: string | undefined, extra: string[], extraIsComplete = false): Sp550ValidatedPins<Sp550FreshDeployPins> {
    const problems = extraIsComplete ? [...extra] : [...sp550FreshPinProblems(pins, opts), ...extra];
    if (hold) problems.push(`release hold: ${hold}`);
    if (problems.length) {
        throw new Error(
            `SuperPaymaster 5.5.0 fresh-deploy pins for chain ${chainId} are not usable (${problems.join('; ')}). ` +
                `They are read back from two RPCs after the deploy; until then the SDK must not use 5.5.0 addresses there.`,
        );
    }
    return pins as Sp550ValidatedPins<Sp550FreshDeployPins>;
}

/**
 * The only top-level pin / address-book pairs that legitimately name the same contract. Any other
 * two entries sharing an address is a mis-pin (e.g. addresses.xPNTsFactory = the SP proxy would
 * otherwise only be checked for non-empty code, and pass).
 */
export const SP550_PIN_ALIASES: ReadonlyArray<readonly [string, string]> = [
    ['superPaymaster', 'addresses.superPaymaster'],
    ['aPNTsCapped', 'addresses.aPNTs'],
    ['xPNTsFactoryV2', 'addresses.xPNTsFactory'],
    // The book's generic V4 paymaster is the community's aPNTs paymaster instance (as in the shipped books).
    ['addresses.paymasterV4', 'addresses.aPNTsPaymasterV4'],
];

/** Every pair of pinned entries that share an address without being a declared alias. */
export function sp550PinAliasProblems(pins: Sp550FreshDeployPins | undefined): string[] {
    if (!pins) return [];
    // Derived from the same list the gate checks code for, so a new pinned field is covered here too.
    const entries: [string, string][] = sp550PinnedAddressEntries(pins).filter((e): e is [string, string] => typeof e[1] === 'string' && isAddress(e[1], { strict: false })).map(([k, a]) => [k, a.toLowerCase()]);
    const allowed = (a: string, b: string) => SP550_PIN_ALIASES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
    const problems: string[] = [];
    for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
            if (entries[i][1] !== entries[j][1]) continue;
            if (!allowed(entries[i][0], entries[j][0])) {
                problems.push(`${entries[i][0]} and ${entries[j][0]} are the same address (${entries[i][1]}); only ${SP550_PIN_ALIASES.map((p) => p.join(' = ')).join(', ')} may alias`);
                continue;
            }
            // One contract, one runtime code: a declared alias carrying two different codehash pins cannot both be true.
            const [hi, hj] = [pins.codehashes?.[entries[i][0]], pins.codehashes?.[entries[j][0]]];
            if (hi !== undefined && hj !== undefined && String(hi).toLowerCase() !== String(hj).toLowerCase()) {
                problems.push(`codehashes.${entries[i][0]} ${hi} != codehashes.${entries[j][0]} ${hj}, but they are one contract (declared alias)`);
            }
        }
    }
    return problems;
}
