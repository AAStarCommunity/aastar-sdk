import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const sdk = fileURLToPath(new URL('..', import.meta.url));
const consumer = `
  import {
    createKmsCeremonyClient, KmsRedirectRefusedError, KmsHttpError, KmsTimeoutError,
    type KmsCeremonyClient, type KmsCeremonyClientOptions, type KmsCeremonyCallContext,
    type RegistrationResponseJSON, type PublicKeyCredentialCreationOptionsJSON,
    type PublicKeyCredentialRequestOptionsJSON,
  } from '@aastar/sdk/kms-fetch';

  const options: KmsCeremonyClientOptions = { baseUrl: 'https://kms.test', transport: 'trusted-server' };
  const client: KmsCeremonyClient = createKmsCeremonyClient(options);
  const ctx: KmsCeremonyCallContext = { origin: 'https://app.test' };
  declare const Credential: RegistrationResponseJSON;
  async function run() {
    const { ChallengeId, Options }: { ChallengeId: string; Options: PublicKeyCredentialCreationOptionsJSON }
      = await client.beginRegistration({}, ctx);
    await client.completeRegistration({ ChallengeId, Credential }, ctx);
    const request: PublicKeyCredentialRequestOptionsJSON = (await client.beginAuthentication({}, ctx)).Options;
  }
  declare const error: unknown;
  if (error instanceof KmsHttpError || error instanceof KmsTimeoutError || error instanceof KmsRedirectRefusedError) {
    const endpoint: string = error.endpoint;
  }
`;

// Model an installation with only the published manifest, standalone declarations
// and TypeScript libs. Workspace links and the SDK's devDependencies are invisible.
it.each([
  ['Node16 ESM', 'mts', 'ts', ts.ModuleKind.Node16, ts.ModuleResolutionKind.Node16],
  ['Node16 CommonJS', 'cts', 'cts', ts.ModuleKind.Node16, ts.ModuleResolutionKind.Node16],
  ['Bundler', 'ts', 'ts', ts.ModuleKind.ESNext, ts.ModuleResolutionKind.Bundler],
  ['Legacy Node', 'ts', 'ts', ts.ModuleKind.CommonJS, ts.ModuleResolutionKind.Node10],
] as const)('compiles isolated %s named imports from @aastar/sdk/kms-fetch', (_, ext, declaration, module, moduleResolution) => {
  const options: ts.CompilerOptions = {
    module, moduleResolution, target: ts.ScriptTarget.ES2020, strict: true, noEmit: true,
    skipLibCheck: false, types: [], lib: ['lib.es2020.d.ts', 'lib.webworker.d.ts'],
  };
  const root = resolve(sdk, '__tests__/isolated');
  const entry = root + '/consumer.' + ext;
  const install = root + '/node_modules/@aastar/sdk';
  const file = '/dist/kms-fetch.d.' + declaration;
  const source = readFileSync(sdk + file, 'utf8');
  expect(source).not.toContain('@aastar/');
  const files = new Map([
    [entry, consumer],
    [install + '/package.json', readFileSync(resolve(sdk, 'package.json'), 'utf8')],
    [install + file, source],
  ]);
  const host = ts.createCompilerHost(options);
  const libs = dirname(ts.getDefaultLibFilePath(options)) + '/';
  host.directoryExists = undefined;
  host.realpath = undefined;
  host.fileExists = (path) => files.has(path) || (path.startsWith(libs) && ts.sys.fileExists(path));
  host.readFile = (path) => files.get(path) ?? (path.startsWith(libs) ? ts.sys.readFile(path) : undefined);
  const program = ts.createProgram([entry], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(ts.formatDiagnostics(diagnostics, host)).toBe('');
  expect(program.getSourceFile(install + file)).toBeDefined();
}, 30_000);
