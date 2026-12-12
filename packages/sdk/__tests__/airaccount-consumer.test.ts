import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const fixture = fileURLToPath(new URL('./airaccount-consumer/', import.meta.url));

it('keeps AirAccount declarations free of TS 5.3 import attributes', () => {
  const dist = resolve(fixture, '../../../airaccount/dist');
  const files = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter((file) => /\.d\.c?ts$/.test(file));
  expect(files).toContain('index.d.cts');
  for (const file of files) {
    const source = readFileSync(resolve(dist, file), 'utf8');
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
    function visit(node: ts.Node): void {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isImportTypeNode(node)) {
        expect(node.attributes, file).toBeUndefined();
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
});

it('checks all seven AirAccount entries without the fixture-only abitype mapping', () => {
  const config = ts.readConfigFile(resolve(fixture, 'tsconfig.json'), ts.sys.readFile).config;
  delete config.compilerOptions.paths;
  const { fileNames, options, errors } = ts.parseJsonConfigFileContent(config, ts.sys, fixture);
  expect(errors).toEqual([]);
  expect(options.skipLibCheck).toBe(false);
  const program = ts.createProgram(fileNames, options);
  const counts: Record<string, number> = {};
  const unexpected: ts.Diagnostic[] = [];
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const { file, start, length, code } = diagnostic;
    const dependency = file?.fileName.match(/\/node_modules\/(viem|ox)\/_types\//)?.[1];
    const target = file && start !== undefined && length !== undefined && file.text.slice(start, start + length);
    if (dependency && target === "'abitype'" && (code === 1479 || code === 1541)) {
      const key = dependency + '/TS' + code;
      counts[key] = (counts[key] ?? 0) + 1;
    } else {
      unexpected.push(diagnostic);
    }
  }
  expect(ts.formatDiagnostics(unexpected, ts.createCompilerHost(options))).toBe('');
  // Pinned TS 5.7.2 and lockfile. Re-evaluate these counts when dependencies change.
  expect(counts).toEqual({
    'ox/TS1479': 7, 'ox/TS1541': 5,
    'viem/TS1479': 5, 'viem/TS1541': 134,
  });
}, 60_000);
