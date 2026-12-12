import { describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assertContractsDeployed } from '../tests/regression/config.js';

// This file spawns a script (spawnSync blocks vitest's timer loop): every suite names its timeout.
const SPAWN_VERDICT_TIMEOUT_MS = 60_000;
const ROOT = path.resolve(import.meta.dirname, '..');
const ZERO = '0x0000000000000000000000000000000000000000';
const A = (n: number) => '0x' + n.toString(16).padStart(40, '0');

describe('assertContractsDeployed: a zero or missing contract refuses (Codex c10canon H2)', { timeout: SPAWN_VERDICT_TIMEOUT_MS }, () => {
    it('names every zero or missing key and passes a deployed set', () => {
        expect(() => assertContractsDeployed({ a: A(1), b: ZERO }, ['a', 'b', 'c'], 'x')).toThrow(/x: not deployed in this config \(zero or missing\): b, c;/);
        expect(() => assertContractsDeployed({ a: A(1), b: A(2) }, ['a', 'b'], 'x')).not.toThrow();
    });
    it('l4-gasless-op-mainnet checks its contracts at runner entry, before output, gas wait, keystores or UserOps', () => {
        const src = fs.readFileSync(path.join(ROOT, 'scripts/l4-gasless-op-mainnet.ts'), 'utf8');
        const entry = src.indexOf('export async function runGaslessDataCollection(');
        const guard = src.indexOf('assertContractsDeployed(config.contracts', entry);
        expect(entry).toBeGreaterThan(0);
        expect(guard).toBeGreaterThan(entry);
        const body = src.slice(entry);
        const at = (t: string) => { const i = body.indexOf(t); return i < 0 ? Infinity : entry + i; };
        for (const later of ['writeFileSync(', 'waitForAcceptableGasPrice(', 'getPrivateKeyFromCast(', 'createSmartAccount(', 'deploySmartAccount(', 'submitGaslessUserOperation(']) {
            expect(at(later), later).toBeGreaterThan(guard);
        }
        for (const k of ['superPaymaster', 'registry', 'paymasterV4Impl', 'aPNTs', 'paymasterFactory']) {
            expect(src.slice(guard, guard + 300)).toContain(`'${k}'`);
        }
        // A refusal is a failing exit, not a logged error with status 0.
        expect(src).toContain('.catch((e) => { console.error(e); process.exitCode = 1; })');
    });
});

describe('collect_paymaster_baselines: a zero paymaster from the config is refused before any RPC (Codex c10canon H1)', { timeout: SPAWN_VERDICT_TIMEOUT_MS }, () => {
    it('exits non-zero naming the zero address, with an unreachable RPC', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-'));
        const cfg = path.join(dir, 'config.json');
        fs.writeFileSync(cfg, JSON.stringify({ entryPoint: '0x0000000071727De22E5E9d8BAf0edAc6f37da032', paymasterV4: ZERO }));
        const r = spawnSync('pnpm', ['exec', 'tsx', 'packages/analytics/scripts/collect_paymaster_baselines.ts',
            '--network', 'op-mainnet', '--rpc-url', 'http://127.0.0.1:9', '--contracts-config', cfg, '--from-block', '1', '--to-block', '2', '--out', path.join(dir, 'out.csv')],
            { cwd: ROOT, encoding: 'utf8', timeout: SPAWN_VERDICT_TIMEOUT_MS - 5_000 });
        expect(r.status).not.toBe(0);
        expect(`${r.stdout}${r.stderr}`).toMatch(/Zero address for --paymaster: this contract is not deployed/);
        expect(fs.existsSync(path.join(dir, 'out.csv'))).toBe(false);
    });
    it('the receipt-gas enrichment mode, which uses neither address, is not blocked by a zeroed config', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-'));
        const cfg = path.join(dir, 'config.json');
        fs.writeFileSync(cfg, JSON.stringify({ entryPoint: ZERO, paymasterV4: ZERO }));
        const csv = path.join(dir, 'tx.csv');
        fs.writeFileSync(csv, 'TxHash\n');
        const r = spawnSync('pnpm', ['exec', 'tsx', 'packages/analytics/scripts/collect_paymaster_baselines.ts',
            '--network', 'op-mainnet', '--rpc-url', 'http://127.0.0.1:9', '--contracts-config', cfg, '--enrich-receipt-gas', 'true', '--tx-hashes-csv', csv, '--out', path.join(dir, 'out.csv')],
            { cwd: ROOT, encoding: 'utf8', timeout: SPAWN_VERDICT_TIMEOUT_MS - 5_000 });
        const out = `${r.stdout}${r.stderr}`;
        expect(out).not.toMatch(/Zero address/);
        expect(out).toMatch(/Empty CSV/); // reached the enrichment branch
    });
});
