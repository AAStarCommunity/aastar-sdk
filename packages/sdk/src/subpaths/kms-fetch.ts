// Workers-safe KMS ceremony client (#490, part A): plain fetch, no node:* / axios / viem
// in its import closure. Imports the dedicated `@aastar/airaccount/kms-fetch` subpath (NOT
// the server barrel) so the bundled `@aastar/sdk/kms-fetch` stays small — tsup inlines it
// via `noExternal: [/^@aastar\//]`, and that entry alone has an empty import closure.
export * from '@aastar/airaccount/kms-fetch';
