import * as dotenv from 'dotenv';
console.log('🔍 DATA SOURCE: tests/regression/config.ts (TS Source)');
/**
 * Network Configuration Loader for Regression Tests
 * 
 * Contract addresses are loaded from the SDK's config.<network>.json files
 * so regression runs stay stable even if other repos are under active development.
 */

import { type Address, type Hex, type Chain } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia, optimismSepolia, optimism, mainnet } from 'viem/chains';
import { anvil, localhost } from 'viem/chains';
import * as path from 'path';
import * as fs from 'fs';
import { TEST_CHAIN_IDS, readChainIdOverRpc, reportedChainId, resolveUserOpCostCap, type ChainIdReader } from './userop-chain-gate.js';
export { TEST_CHAIN_IDS, readChainIdOverRpc, reportedChainId, resolveUserOpCostCap, refuseMainnetUserOps, verifiedTestChainEndpoints, type ChainIdReader } from './userop-chain-gate.js';

// Anvil Default Private Key (Account #0)
const ANVIL_DEFAULT_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

export type NetworkName = 'anvil' | 'sepolia' | 'op-sepolia' | 'op-mainnet' | 'mainnet';

export const BLOCK_EXPLORERS: Record<NetworkName, string> = {
    'anvil': 'http://127.0.0.1:8545',
    'sepolia': 'https://sepolia.etherscan.io',
    'op-sepolia': 'https://sepolia-optimism.etherscan.io',
    'op-mainnet': 'https://optimistic.etherscan.io',
    'mainnet': 'https://etherscan.io'
};

/**
 * Load contract addresses from config files
 * Priority: SDK root config.{network}.json > .env
 */
function loadDeployments(network: NetworkName): Record<string, Address> {
    // Priority 1: SDK root config.{network}.json
    const sdkConfigPath = path.resolve(process.cwd(), `config.${network}.json`);
    
    if (fs.existsSync(sdkConfigPath)) {
        try {
            const config = JSON.parse(fs.readFileSync(sdkConfigPath, 'utf8'));
            console.log(`✅ Loaded contract addresses from: ${sdkConfigPath}`);
            console.log(`   Keys found: ${Object.keys(config).join(', ')}`);
            return config as Record<string, Address>;
        } catch (error) {
            console.warn(`⚠️  Failed to parse SDK config: ${error}`);
        }
    }
    
    // Priority 2: .env (final fallback)
    console.warn(`⚠️  No config files found for network: ${network}`);
    console.warn(`   Checked: ${sdkConfigPath}`);
    console.warn(`   Using addresses from .env`);
    return {};
}

export interface ContractAddresses {
    registry: Address;
    gToken: Address;
    gTokenStaking: Address;
    superPaymaster: Address;
    sbt: Address;
    reputation: Address;
    paymasterFactory: Address;
    xPNTsFactory: Address;
    aPNTs: Address; // Global aPNTs token for SuperPaymaster deposits
    dvtValidator?: Address;
    blsAggregator?: Address;
    blsValidator?: Address;
    entryPoint: Address;
    paymasterV4Impl?: Address;
    paymasterV4?: Address;  // AAStar Community default PM proxy
    simpleAccountFactory: Address;
    priceFeed: Address;
}

export interface NetworkConfig {
    name: NetworkName;
    chain: Chain;
    rpcUrl: string;
    bundlerUrl: string; // Added bundlerUrl
    contracts: ContractAddresses;
    testAccount: {
        privateKey: `0x${string}`;
        address: Address;
    };
    supplierAccount?: { // Added supplierAccount
        privateKey: Hex;
    };
    explorerUrl: string;
}

/**
 * Load environment configuration for a specific network
 */
export function loadNetworkConfig(network: NetworkName): NetworkConfig {
    // Load ENV file
    const envFile = `.env.${network}`;
    const envPath = path.resolve(process.cwd(), envFile);
    
    console.log(`📄 Loading config from: ${envPath}`);
    dotenv.config({ path: envPath });
    
    // Debug ENV loading
    console.log(`    🔍 DEBUG: PRIVATE_KEY_SUPPLIER present? ${!!process.env.PRIVATE_KEY_SUPPLIER}`);
    if (process.env.PRIVATE_KEY_SUPPLIER) {
        console.log(`    🔍 DEBUG: Supplier Key Length: ${process.env.PRIVATE_KEY_SUPPLIER.length}`);
    }

    // Get chain
    const chains: Record<NetworkName, Chain> = {
        'anvil': anvil,
        'sepolia': sepolia,
        'op-sepolia': optimismSepolia,
        'op-mainnet': optimism,
        'mainnet': mainnet
    };

    const chain = chains[network];

    // Validate required ENV vars
    // NOTE: TEST_PRIVATE_KEY is optional if using cast wallet or other external signers
    const required = ['RPC_URL'];

    for (const key of required) {
        if (!process.env[key]) {
            throw new Error(`Missing required ENV var: ${key} in ${envFile}`);
        }
    }

    // Helper to get address with fallback naming
    const getAddress = (primary: string, fallback?: string): Address => {
        const addr = process.env[primary] || (fallback && process.env[fallback]);
        if (!addr) {
            throw new Error(`Missing address: ${primary}${fallback ? ` or ${fallback}` : ''} in ${envFile}`);
        }
        return addr as Address;
    };

    // Load contract addresses from SuperPaymaster deployments (with .env fallback)
    const deployments = loadDeployments(network);
    
    // Third-party addresses that should be read from ENV first (infrastructure)
    const THIRD_PARTY_KEYS = ['entryPoint', 'simpleAccountFactory', 'priceFeed'];
    
    const getContractAddress = (deploymentKey: string, envKey: string, envFallback?: string): Address => {
        // For third-party contracts, prioritize ENV over config.json (to avoid sync overwrites)
        // EXCEPT on anvil where everything is deployed locally and config.json is the source of truth
        if (network !== 'anvil' && THIRD_PARTY_KEYS.includes(deploymentKey)) {
            const envAddr = process.env[envKey] || (envFallback && process.env[envFallback]);
            if (envAddr) {
                console.log(`    ✅ Found Third-Party in ENV: ${deploymentKey} -> ${envAddr}`);
                return envAddr as Address;
            }
            // If missing in ENV, fallback to deployments (some networks might have them synced)
        }
        
        // 1. Try deployments first (for internal protocol contracts)
        if (deployments[deploymentKey]) {
            return deployments[deploymentKey];
        }
        
        // 2. Fallback to .env (for external deps or if sync hasn't run)
        const addr = process.env[envKey] || (envFallback && process.env[envFallback]);
        if (!addr) {
            throw new Error(`CRITICAL: Missing contract address for ${deploymentKey}. Checked: config.${network}.json and ENV (vars: ${envKey}, ${envFallback})`);
        }
        console.log(`    ⚠️  Using ENV fallback for internal contract: ${deploymentKey} -> ${addr}`);
        return addr as Address;
    };

    let supplierPrivateKey = process.env.PRIVATE_KEY_SUPPLIER as Hex | undefined;
    if (!supplierPrivateKey && network === 'anvil') {
        supplierPrivateKey = ANVIL_DEFAULT_KEY;
        console.log(`    ⚠️  Using Anvil Default Key for Supplier`);
    }

    return {
        name: network,
        chain,
        rpcUrl: process.env.RPC_URL!,
        bundlerUrl: process.env.BUNDLER_URL || process.env.RPC_URL!, // Sourced from ENV
        contracts: {
            registry: getContractAddress('registry', 'REGISTRY_ADDRESS'),
            gToken: getContractAddress('gToken', 'GTOKEN_ADDRESS'),
            gTokenStaking: getContractAddress('staking', 'GTOKEN_STAKING_ADDRESS', 'STAKING_ADDRESS'),
            sbt: getContractAddress('sbt', 'SBT_ADDRESS', 'MYSBT_ADDRESS'),
            reputation: getContractAddress('reputationSystem', 'REPUTATION_ADDRESS', 'REPUTATION_SYSTEM'),
            superPaymaster: getContractAddress('superPaymaster', 'SUPER_PAYMASTER_ADDRESS', 'PAYMASTER_SUPER'),
            paymasterFactory: getContractAddress('paymasterFactory', 'PAYMASTER_FACTORY_ADDRESS', 'PAYMASTER_FACTORY'),
            xPNTsFactory: getContractAddress('xPNTsFactory', 'XPNTS_FACTORY_ADDRESS', 'XPNTS_FACTORY'),
            aPNTs: getContractAddress('aPNTs', 'APNTS_ADDRESS', 'APNTS_TOKEN'),
            blsAggregator: getContractAddress('blsAggregator', 'BLS_AGGREGATOR_ADDRESS', 'BLS_AGGREGATOR'),
            // blsValidator is DEPRECATED (the aggregator verifies BLS inline), so recent
            // deployments no longer emit it. Treat as optional — never hard-fail the suite
            // on its absence. (Type is already `blsValidator?: Address`; it's unused downstream.)
            blsValidator: (deployments['blsValidator'] as Address) || (process.env.BLS_VALIDATOR_ADDRESS as Address) || (process.env.BLS_VALIDATOR as Address) || undefined,
            dvtValidator: getContractAddress('dvtValidator', 'DVT_VALIDATOR_ADDRESS', 'DVT_VALIDATOR'),
            entryPoint: getContractAddress('entryPoint', 'ENTRY_POINT_ADDRESS'),
            paymasterV4Impl: getContractAddress('paymasterV4Impl', 'PAYMASTER_V4_IMPL', 'PAYMASTER_ADDRESS'),
            paymasterV4: deployments['paymasterV4'] as Address || process.env.PAYMASTER_V4_PROXY as Address || undefined,
            priceFeed: getContractAddress('priceFeed', 'PRICE_FEED_ADDRESS'),
            simpleAccountFactory: getContractAddress('simpleAccountFactory', 'SIMPLE_ACCOUNT_FACTORY_ADDRESS'),
        },
        testAccount: {
            privateKey: (process.env.TEST_PRIVATE_KEY || '0x0000000000000000000000000000000000000000000000000000000000000000') as `0x${string}`,
            address: (process.env.TEST_ACCOUNT_ADDRESS as Address) || (process.env.TEST_PRIVATE_KEY ? privateKeyToAccount(process.env.TEST_PRIVATE_KEY as Hex).address : '0x0000000000000000000000000000000000000000')
        },
        supplierAccount: supplierPrivateKey ? { privateKey: supplierPrivateKey } : undefined,
        explorerUrl: BLOCK_EXPLORERS[network] || ''
    };
}

/**
 * Validate network configuration
 */
export function validateConfig(config: NetworkConfig): void {
    console.log(`✅ Network: ${config.name}`);
    console.log(`✅ Chain ID: ${config.chain.id}`);
    console.log(`✅ RPC: ${config.rpcUrl}`);
    console.log(`✅ Test Account: ${config.testAccount.address}`);
    console.log(`✅ Contract Suite:`);
    console.log(`   - Registry: ${config.contracts.registry}`);
    console.log(`   - GToken: ${config.contracts.gToken}`);
    console.log(`   - SuperPaymaster: ${config.contracts.superPaymaster}`);
    console.log(`✅ Explorer: ${config.explorerUrl}`);
}

/** A network config for a script that SENDS gasless operations, carrying the per-UserOp cost ceiling it must pass on. */
export type GaslessNetworkConfig = NetworkConfig & {
    /** (PVG + VGL + CGL + pmVGL + pmPostOp) x maxFeePerGas ceiling, wei; undefined only on a TEST_CHAIN_IDS chain. */
    maxUserOpCostWei: bigint | undefined;
};

/** Options for loadGaslessNetworkConfig (defaults: the process argv / env, eth_chainId over HTTP). */
export type GaslessLoadOptions = {
    argv?: readonly string[];
    env?: NodeJS.ProcessEnv;
    read?: ChainIdReader;
    /**
     * Ask the configured bundler (config.bundlerUrl) for its chain too. Default true; a script that sends to a bundler
     * it selects itself passes false and checks THAT bundler with refuseMainnetUserOps(config.rpcUrl, <its bundler>).
     */
    checkConfiguredBundler?: boolean;
};

/**
 * loadNetworkConfig for scripts that send gasless operations through the SDK (PaymasterClient.submitGaslessUserOperation,
 * SuperPaymasterClient.submitGaslessTransaction, executeGasless…). Loads .env.<network> first, then asks the RPC (and
 * the configured bundler) which chain they are on, refusing a mismatch with the network, then resolves the ceiling:
 * required on any chain outside TEST_CHAIN_IDS. Every send call must pass `maxUserOpCostWei: config.maxUserOpCostWei`
 * (scripts/check-gasless-cost-cap.ts holds every such file to it).
 */
export async function loadGaslessNetworkConfig(network: NetworkName, o: GaslessLoadOptions = {}): Promise<GaslessNetworkConfig> {
    const config = loadNetworkConfig(network);
    const bundler = o.checkConfiguredBundler === false ? undefined : (config.bundlerUrl || undefined);
    const chainId = await reportedChainId(config.rpcUrl, bundler, config.chain.id, o.read ?? readChainIdOverRpc);
    return { ...config, maxUserOpCostWei: resolveUserOpCostCap(chainId, o.argv ?? process.argv, o.env ?? process.env) };
}

/**
 * The same checks at the top of an EXPORTED function that takes a GaslessNetworkConfig, so a caller that builds the
 * config by hand (`{ ...loadNetworkConfig('op-mainnet'), maxUserOpCostWei: undefined }`) is refused there too: the RPC
 * must report the config's chain, and outside TEST_CHAIN_IDS the ceiling must be a positive bigint.
 */
/**
 * Throw unless every named contract of a network config is a non-zero address. A zero entry means "not deployed"
 * (OP Mainnet's SP 3.2.2 was sunset and its config zeroed); a runner that encodes it into a UserOp, its paymaster
 * field or a calldata argument would send against nothing.
 */
export function assertContractsDeployed<T extends object>(contracts: T, keys: readonly (keyof T & string)[], label: string): void {
    const bad = keys.filter((k) => {
        const v: unknown = contracts[k];
        return typeof v !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v) || /^0x0{40}$/i.test(v);
    });
    if (bad.length) throw new Error(`${label}: not deployed in this config (zero or missing): ${bad.join(', ')}; refusing before any account deployment or UserOp`);
}

export async function assertGaslessNetworkConfig(config: GaslessNetworkConfig, o: { read?: ChainIdReader; checkConfiguredBundler?: boolean } = {}): Promise<void> {
    const bundler = o.checkConfiguredBundler === false ? undefined : (config.bundlerUrl || undefined);
    const chainId = await reportedChainId(config.rpcUrl, bundler, config.chain.id, o.read ?? readChainIdOverRpc);
    const cap = config.maxUserOpCostWei;
    if (cap !== undefined && (typeof cap !== 'bigint' || cap <= 0n)) throw new Error(`maxUserOpCostWei must be a positive bigint (got ${String(cap)})`);
    if (!TEST_CHAIN_IDS.has(chainId) && cap === undefined) throw new Error(`chain ${chainId} is not a test chain: a gasless send there needs an explicit per-UserOp cost ceiling (no default)`);
}
