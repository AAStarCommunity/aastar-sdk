// viem and ox ship CommonJS declarations that reference ESM-only abitype types.
// Keep the actual abitype definitions, explicitly selecting their import mode.
export type * from '../../../core/node_modules/abitype/dist/types/exports/index.js' with { 'resolution-mode': 'import' };
