/**
 * Compile-time interoperability with @simplewebauthn/browser 13.x (#490 review, M1).
 *
 * The ceremony client's JSON WebAuthn types must assign to AND from SimpleWebAuthn's:
 *  - our creation/request options → the `optionsJSON` parameter of `startRegistration` /
 *    `startAuthentication`, in both directions;
 *  - SimpleWebAuthn's `RegistrationResponseJSON` → the `Credential` of our
 *    `completeRegistration` request.
 *
 * This file is type-checked by `vitest run --typecheck` (the package's `test` script,
 * which CI runs via `pnpm -r test`): any incompatibility is a compile error here.
 * It contains no runtime assertions — nothing is executed.
 */
import type {
  AuthenticationExtensionsClientOutputs as SwaExtensionOutputs,
  PublicKeyCredentialCreationOptionsJSON as SwaCreationOptions,
  PublicKeyCredentialRequestOptionsJSON as SwaRequestOptions,
  RegistrationResponseJSON as SwaRegistrationResponse,
} from '@simplewebauthn/browser';
import type { startAuthentication, startRegistration } from '@simplewebauthn/browser';

import type {
  AuthenticationExtensionsClientOutputsJSON,
  KmsCeremonyClient,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '../services/kms-ceremony-client.js';

type StartRegistrationOptionsJSON = Parameters<typeof startRegistration>[0]['optionsJSON'];
type StartAuthenticationOptionsJSON = Parameters<typeof startAuthentication>[0]['optionsJSON'];
type CompleteRegistrationCredential = Parameters<KmsCeremonyClient['completeRegistration']>[0]['Credential'];

// ── Creation options: both ways against startRegistration ──────────

// ours → SimpleWebAuthn (hand our Options to startRegistration)
const creationToSwa: SwaCreationOptions = {} as PublicKeyCredentialCreationOptionsJSON;
const startRegFromOurs: Parameters<typeof startRegistration>[0] = { optionsJSON: {} as PublicKeyCredentialCreationOptionsJSON };
// SimpleWebAuthn → ours (feed startRegistration's parameter type into our options type)
const creationFromSwa: PublicKeyCredentialCreationOptionsJSON = {} as SwaCreationOptions;
const swaFromOurs: StartRegistrationOptionsJSON = {} as PublicKeyCredentialCreationOptionsJSON;

// ── Request options: both ways against startAuthentication ────────

const requestToSwa: SwaRequestOptions = {} as PublicKeyCredentialRequestOptionsJSON;
const startAuthFromOurs: Parameters<typeof startAuthentication>[0] = { optionsJSON: {} as PublicKeyCredentialRequestOptionsJSON };
const requestFromSwa: PublicKeyCredentialRequestOptionsJSON = {} as SwaRequestOptions;
const swaRequestFromOurs: StartAuthenticationOptionsJSON = {} as PublicKeyCredentialRequestOptionsJSON;

// ── Registration response: SimpleWebAuthn → our completeRegistration ──

const credentialFromSwa: CompleteRegistrationCredential = {} as SwaRegistrationResponse;
const credentialToOurs: RegistrationResponseJSON = {} as SwaRegistrationResponse;

// ── Extension outputs: structural compatibility both ways ────────────

// SimpleWebAuthn's AuthenticationExtensionsClientOutputs must assign both ways — this is
// the `clientExtensionResults` member of `RegistrationResponseJSON`.
const extOutFromSwa: AuthenticationExtensionsClientOutputsJSON = {} as SwaExtensionOutputs;
const extOutToSwa: SwaExtensionOutputs = {} as AuthenticationExtensionsClientOutputsJSON;

// Referenced so the file is not pure dead code under noUnusedLocals.
export const interopAssignments = [
  creationToSwa,
  startRegFromOurs,
  creationFromSwa,
  swaFromOurs,
  requestToSwa,
  startAuthFromOurs,
  requestFromSwa,
  swaRequestFromOurs,
  credentialFromSwa,
  credentialToOurs,
  extOutFromSwa,
  extOutToSwa,
];
