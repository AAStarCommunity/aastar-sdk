import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Use the exact esbuild installed for tsup, including under pnpm's isolated linker.
const require = createRequire(import.meta.url);
const { buildSync } = createRequire(require.resolve('tsup'))('esbuild');
const sdk = fileURLToPath(new URL('..', import.meta.url));
const wrapper = 'src/subpaths/kms-fetch.ts';
const client = '../airaccount/src/server/services/kms-ceremony-client.ts';

// esbuild omits computed specifiers from its metafile. Neither entry needs
// runtime loading, including via an alias of require.
function checkLoaders(file: string, source: string): void {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      throw new Error(`Dynamic import in ${file}`);
    }
    if (ts.isIdentifier(node) && node.text === 'require') {
      throw new Error(`Runtime require in ${file}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

it.each([wrapper, client])('forbids computed dependencies in %s', (file) => {
  checkLoaders(file, readFileSync(resolve(sdk, file), 'utf8'));
  expect(() => checkLoaders(file, 'const dep = "node:fs"; export const lazy = () => import(dep);'))
    .toThrow(/Dynamic import/);
  expect(() => checkLoaders(file, 'const dep = "node:fs"; (require)(dep);')).toThrow(/Runtime require/);
});

function inputs(entry: string, format: 'esm' | 'cjs'): string[] {
  const { metafile, warnings } = buildSync({
    absWorkingDir: sdk,
    entryPoints: [entry],
    platform: 'browser',
    format,
    bundle: true,
    ignoreAnnotations: true,
    metafile: true,
    write: false,
    logLevel: 'silent',
    // Keep unused value imports visible and inspect even tree-shaken inputs.
    tsconfigRaw: {
      compilerOptions: {
        ...JSON.parse(readFileSync(resolve(sdk, 'tsconfig.json'), 'utf8')).compilerOptions,
        verbatimModuleSyntax: true,
      },
    },
  });
  expect(warnings).toEqual([]);
  for (const input of Object.keys(metafile.inputs)) {
    for (const edge of metafile.inputs[input].imports) {
      expect(edge.external, edge.path).not.toBe(true);
    }
  }
  return Object.keys(metafile.inputs).sort();
}

describe.each(['esm', 'cjs'] as const)('kms-fetch %s dependency graph', (format) => {
  it('bundles just the SDK wrapper and the ceremony implementation', () => {
    expect(inputs(wrapper, format)).toEqual([client, wrapper]);
  });

  it('resolves the public factory, delivers its timeout and ships only local generated chunks', () => {
    // Use Node's native export conditions and no test-runner handles to keep a stalled fetch alive.
    const esm = format === 'esm';
    const load = esm
      ? `import { fileURLToPath } from 'node:url';
         import * as api from '@aastar/sdk/kms-fetch';
         const entry = fileURLToPath(import.meta.resolve('@aastar/sdk/kms-fetch'));`
      : `const api = require('@aastar/sdk/kms-fetch');
         const entry = require.resolve('@aastar/sdk/kms-fetch');`;
    const path = execFileSync(process.execPath, ['--input-type=' + (esm ? 'module' : 'commonjs'), '-e', `
      ${load}
      const client = api.createKmsCeremonyClient({
        baseUrl: 'https://kms.test', transport: 'trusted-server', timeoutMs: 30,
        fetch: () => new Promise(() => {}),
      });
      client.beginRegistration({}, { origin: 'https://app.test' }).catch(error => {
        if (!(error instanceof api.KmsTimeoutError)) throw error;
        console.log(entry);
      });
    `], { cwd: sdk, encoding: 'utf8', timeout: 3000 }).trim();
    const entry = relative(sdk, path).split(sep).join('/');
    expect(entry).toBe(esm ? 'dist/kms-fetch.js' : 'dist/kms-fetch.cjs');
    const sources = new Set<string>();
    for (const file of inputs(entry, format)) {
      if (file !== entry) expect(file).toMatch(/^dist\/chunk-[\w-]+\.(?:js|cjs)$/);
      // tsup may emit a shared helper with no original sources.
      const map = JSON.parse(readFileSync(resolve(sdk, file + '.map'), 'utf8'));
      for (const source of map.sources) sources.add(resolve(sdk, dirname(file), source));
    }
    expect(sources.has(resolve(sdk, client))).toBe(true);
    for (const source of sources) expect([resolve(sdk, wrapper), resolve(sdk, client)]).toContain(source);
  });
});

describe.each(['esm', 'cjs'] as const)('AirAccount %s public entries', (format) => {
  const load = (path: string) => format === 'esm' ? import(path) : require(path);

  it('keeps mutable defaults and existing constructors local to each bundle', async () => {
    const root = await load('@aastar/airaccount');
    for (const [path, name] of [
      ['auth/passkey', 'PasskeyManager'], ['core/bls', 'BLSManager'], ['core/erc4337', 'UserOpBuilder'],
    ]) {
      const entry = await load('@aastar/airaccount/' + path);
      expect(root[name]).toBeTypeOf('function');
      expect(entry[name]).toBeTypeOf('function');
      expect.soft(root[name], name).not.toBe(entry[name]);
    }
    const passkey = await load('@aastar/airaccount/auth/passkey');
    expect(root.DEFAULT_PASSKEY_ROUTES).toEqual(passkey.DEFAULT_PASSKEY_ROUTES);
    expect(root.DEFAULT_PASSKEY_ROUTES).not.toBe(passkey.DEFAULT_PASSKEY_ROUTES);
  });

  it('recognizes ceremony errors with constructors from the factory entry', async () => {
    const server = await load('@aastar/airaccount/server');
    const standalone = await load('@aastar/airaccount/kms-fetch');
    for (const [entry, other] of [[server, standalone], [standalone, server]]) {
      for (const [name, status] of [
        ['KmsHttpError', 500], ['KmsRedirectRefusedError', 302], ['KmsTimeoutError', 0],
      ] as const) {
        const ceremony = entry.createKmsCeremonyClient({
          baseUrl: 'https://kms.test',
          transport: 'trusted-server',
          fetch: async () => {
            if (!status) throw new DOMException('Aborted', 'AbortError');
            return new Response(null, { status });
          },
        });
        const result = ceremony.beginRegistration({}, { origin: 'https://app.test' });
        await expect(result).rejects.toBeInstanceOf(entry[name]);
        await expect(result).rejects.not.toBeInstanceOf(other[name]);
      }
    }
  });
});
