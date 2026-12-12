import root = require('@aastar/airaccount');
import server = require('@aastar/airaccount/server');
import bls = require('@aastar/airaccount/core/bls');
import erc4337 = require('@aastar/airaccount/core/erc4337');
import passkey = require('@aastar/airaccount/auth/passkey');
import hardware = require('@aastar/airaccount/auth/hardware');
import standalone = require('@aastar/airaccount/kms-fetch');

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
