import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { CANONICAL_ADDRESSES } from './addresses.js';
import {
  SP550_ADDRESS_OWNER,
  SP550_COEXIST_PINS,
  SP550_RETIRED_STACK_ADDRESSES,
  sp550ForbiddenStackAddresses,
  sp550OverlayBook,
  type AddressBookKey,
} from './sp550Deployments.js';

const ZERO = '0x0000000000000000000000000000000000000000';

/**
 * The 15 former SP 3.2.2 values of CANONICAL_ADDRESSES[10], taken from the book before it was
 * zeroed (SP 3.2.2 was sunset on OP Mainnet 2026-11-29). paymasterV4 and aPNTsPaymasterV4 were
 * the same contract, so there are 14 distinct addresses.
 */
const SUNSET_SP322_OP_MAINNET = [
  '0x997686219F31405503D32728B1f094F115EF24e7', // registry
  '0x8d6Fe002dDacCcFBD377F684EC1825f2E1ab7ef6', // gToken
  '0x7A1216C2d814D2389698C64eD23AA1aA9Eb6343E', // staking
  '0x28eBFc5fc03B1d7648254AbF1C7B39DbFdef1a94', // sbt
  '0xA9560898dC0eE4F9Ed3F1db17dbf74dE65e925c2', // reputationSystem
  '0xA2c9A6e95f19f5D2a364CBCbB5f0b32B1B4d140E', // superPaymaster (3.2.2 contract)
  '0x58A7F6E44a57028A255794119F8b37124c9a7eB8', // paymasterFactory
  '0x67a70a578E142b950987081e7016906ae4F56Df4', // paymasterV4
  '0xc4dd13F7825409EEC13FBCBdD9D8f6d618207cca', // paymasterV4Impl
  '0x67a70a578E142b950987081e7016906ae4F56Df4', // aPNTsPaymasterV4
  '0x864971a26384d9DCC7115f0bBC428e2623F28b6e', // xPNTsFactory
  '0x1C305372ecc5a36CBef1FA371392234bCD55eB19', // blsAggregator
  '0xA88ADec5A8dc422B57488272d5aD5913d728942A', // blsValidator
  '0x31Ede6454a56293f7cf2323CA5d5F9a6230558Fb', // dvtValidator
  '0x0B41C78081B5A141eb4C3C7E7FD8E58A7Bde553B', // aPNTs
] as const;

/**
 * The full `10: {…}` block of CANONICAL_ADDRESSES as it was BEFORE the sunset zeroing (copied
 * verbatim from the book at HEAD). Guards the DSR coexisting-book invariance below: a coexisting
 * stack's overlaid book must not depend on the shipped chain-10 book's SP-owned values.
 */
const PRE_CHANGE_BOOK_10: Record<string, string> = {
  registry: '0x997686219F31405503D32728B1f094F115EF24e7',
  gToken: '0x8d6Fe002dDacCcFBD377F684EC1825f2E1ab7ef6',
  staking: '0x7A1216C2d814D2389698C64eD23AA1aA9Eb6343E',
  sbt: '0x28eBFc5fc03B1d7648254AbF1C7B39DbFdef1a94',
  reputationSystem: '0xA9560898dC0eE4F9Ed3F1db17dbf74dE65e925c2',
  superPaymaster: '0xA2c9A6e95f19f5D2a364CBCbB5f0b32B1B4d140E',
  paymasterFactory: '0x58A7F6E44a57028A255794119F8b37124c9a7eB8',
  paymasterV4: '0x67a70a578E142b950987081e7016906ae4F56Df4',
  paymasterV4Impl: '0xc4dd13F7825409EEC13FBCBdD9D8f6d618207cca',
  aPNTsPaymasterV4: '0x67a70a578E142b950987081e7016906ae4F56Df4',
  PNTsPaymasterV4: '0x0000000000000000000000000000000000000000',
  xPNTsFactory: '0x864971a26384d9DCC7115f0bBC428e2623F28b6e',
  blsAggregator: '0x1C305372ecc5a36CBef1FA371392234bCD55eB19',
  blsValidator: '0xA88ADec5A8dc422B57488272d5aD5913d728942A',
  dvtValidator: '0x31Ede6454a56293f7cf2323CA5d5F9a6230558Fb',
  entryPoint: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
  aPNTs: '0x0B41C78081B5A141eb4C3C7E7FD8E58A7Bde553B',
  priceFeed: '0x13e3Ee699D1909E989722E753853AE30b17e08c5',
  simpleAccountFactory: '0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985',
  microPaymentChannel: '0x0000000000000000000000000000000000000000',
  agentIdentityRegistry: '0x0000000000000000000000000000000000000000',
  agentReputationRegistry: '0x0000000000000000000000000000000000000000',
  agentValidationRegistry: '0x0000000000000000000000000000000000000000',
  aaStarBLSAlgorithm: '0x0000000000000000000000000000000000000000',
  aaStarValidator: '0x0000000000000000000000000000000000000000',
  aaStarBLSAggregator: '0x0000000000000000000000000000000000000000',
  sessionKeyValidator: '0x0000000000000000000000000000000000000000',
  forceExitModule: '0x0000000000000000000000000000000000000000',
  airAccountDelegate: '0x0000000000000000000000000000000000000000',
  calldataParserRegistry: '0x0000000000000000000000000000000000000000',
  airAccountFactoryV7: '0x0000000000000000000000000000000000000000',
  airAccountV7Impl: '0x0000000000000000000000000000000000000000',
  airAccountExtension: '0x0000000000000000000000000000000000000000',
  agentRegistry: '0x0000000000000000000000000000000000000000',
  policyRegistry: '0x0000000000000000000000000000000000000000',
  x402Facilitator: '0x0000000000000000000000000000000000000000',
  timelockController: '0x0000000000000000000000000000000000000000',
  timelockControllerLegacy: '0x0000000000000000000000000000000000000000',
  pnts: '0x0000000000000000000000000000000000000000',
};

const BOOK_10 = CANONICAL_ADDRESSES[10] as unknown as Record<string, string>;

describe('OP Mainnet (chain 10) no longer names the sunset SP 3.2.2 stack', () => {
  it('zeroes every SP-owned key of CANONICAL_ADDRESSES[10]', () => {
    for (const [key, owner] of Object.entries(SP550_ADDRESS_OWNER)) {
      if (owner === 'external') continue;
      if (key === 'timelockControllerLegacy') continue; // history key, not a book entry
      expect(BOOK_10[key as AddressBookKey], `key ${key}`).toBe(ZERO);
    }
  });

  it('keeps entryPoint, priceFeed and simpleAccountFactory (external) at their literal values', () => {
    expect(BOOK_10.entryPoint).toBe('0x0000000071727De22E5E9d8BAf0edAc6f37da032');
    expect(BOOK_10.priceFeed).toBe('0x13e3Ee699D1909E989722E753853AE30b17e08c5');
    expect(BOOK_10.simpleAccountFactory).toBe('0x91E60e0613810449d098b0b5Ec8b51A0FE8c8985');
  });

  it('leaves no former 3.2.2 address in the chain-10 book or in config.op-mainnet.json', () => {
    const bookValues = Object.values(BOOK_10).map((v) => v.toLowerCase());
    const here = path.dirname(fileURLToPath(import.meta.url));
    const config = JSON.parse(fs.readFileSync(path.resolve(here, '../../../config.op-mainnet.json'), 'utf8')) as Record<string, string>;
    const configValues = Object.values(config).map((v) => v.toLowerCase());
    for (const sunset of SUNSET_SP322_OP_MAINNET) {
      expect(bookValues).not.toContain(sunset.toLowerCase());
      expect(configValues).not.toContain(sunset.toLowerCase());
    }
  });
});

describe('coexisting-book invariance (DSR): the rc.8 overlay does not depend on the chain-10 book', () => {
  const pins = SP550_COEXIST_PINS['op-sepolia-rc8'];
  const pinsWithoutAbsent = { ...pins, absent: [] };

  it('sp550OverlayBook is identical for the pre-change and current chain-10 book (read-back pins)', () => {
    expect(sp550OverlayBook(BOOK_10, pins)).toEqual(sp550OverlayBook(PRE_CHANGE_BOOK_10, pins));
  });

  it('sp550OverlayBook is identical for the pre-change and current chain-10 book (empty absent list)', () => {
    expect(sp550OverlayBook(BOOK_10, pinsWithoutAbsent)).toEqual(sp550OverlayBook(PRE_CHANGE_BOOK_10, pinsWithoutAbsent));
  });
});

describe('the retired SP 3.2.2 stack stays forbidden to a coexisting stack on chain 10 (Codex c10canon H3)', () => {
  it('every former 3.2.2 address is in the forbidden set although the book is zero', () => {
    const forbidden = sp550ForbiddenStackAddresses(10, CANONICAL_ADDRESSES[10] as unknown as Record<string, unknown>);
    for (const a of new Set(SUNSET_SP322_OP_MAINNET.map((x) => x.toLowerCase()))) {
      expect(forbidden.get(a), a).toMatch(/\(retired stack\)$/);
    }
    expect(Object.values(SP550_RETIRED_STACK_ADDRESSES[10]).map((a) => a.toLowerCase()).sort())
      .toEqual([...new Set(SUNSET_SP322_OP_MAINNET.map((x) => x.toLowerCase()))].sort());
  });
  it('a chain with no retired stack gets exactly its shipped book\'s non-zero SP-owned entries', () => {
    const shipped = CANONICAL_ADDRESSES[11155420] as unknown as Record<string, string>;
    const forbidden = sp550ForbiddenStackAddresses(11155420, shipped);
    const expected = Object.entries(SP550_ADDRESS_OWNER)
      .filter(([k, o]) => (o !== 'external' || k === 'timelockControllerLegacy') && typeof shipped[k] === 'string' && !/^0x0{40}$/i.test(shipped[k]))
      .map(([k]) => shipped[k].toLowerCase());
    expect([...forbidden.keys()].sort()).toEqual([...new Set(expected)].sort());
  });
});
