// A relative type-only edge lets tsup inline the structural types in both
// declaration formats. Runtime imports still use Core's package exports.
export type { CommitteeSigner, GuardianSpec, InitConfig, TokenConfig } from '../../../core/dist/index.js';
