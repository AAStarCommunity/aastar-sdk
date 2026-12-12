import * as root from '@aastar/airaccount';
import * as server from '@aastar/airaccount/server';
import * as bls from '@aastar/airaccount/core/bls';
import * as erc4337 from '@aastar/airaccount/core/erc4337';
import * as passkey from '@aastar/airaccount/auth/passkey';
import * as hardware from '@aastar/airaccount/auth/hardware';
import * as standalone from '@aastar/airaccount/kms-fetch';

// Compile only. Exercise the established signatures independently in both formats.
const url = 'https://example.test';
const account: root.AirAccountClient = new root.AirAccountClient({ apiURL: url, bls: { seedNodes: [] } });
const http: server.KmsHttpClient = new server.KmsHttpClient({ kmsEndpoint: url });
const committee: bls.BLSManager = new bls.BLSManager({ seedNodes: [] });
const builder: erc4337.UserOpBuilder = new erc4337.UserOpBuilder();
const manager: passkey.PasskeyManager = new passkey.PasskeyManager(url);
const ledger: Promise<hardware.LedgerSigner> = hardware.connectLedger();
const client: standalone.KmsCeremonyClient = standalone.createKmsCeremonyClient({ baseUrl: url });
const serverClient: server.KmsCeremonyClient = server.createKmsCeremonyClient({
  baseUrl: url, transport: 'trusted-server',
});
