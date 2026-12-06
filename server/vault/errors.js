/** Human-readable vault failure mapping. Never throws; never leaks key material. */
import { explainError } from '@bloxchain/sdk';

const HINTS = {
  TargetNotWhitelisted: 'The token or target is not allowlisted on the vault. Ask the human to update the vault policy; do not retry with other tokens.',
  NoPermission: 'The vault policy denies this call. Do not retry with other targets or selectors; ask the human.',
  SignerNotAuthorized: 'The signing key is not authorized for this call. Check which key signed; do not retry unchanged.',
  ResourceNotFound: 'The function is not registered on the vault, so it cannot be called through it. Ask the human.',
};

const FALLBACK_HINT = 'The vault refused the call. Ask the human before retrying; do not probe other targets.';

/**
 * Explain a vault failure as a JSON-safe rejected result.
 * @param {unknown} error anything thrown by signTransfer/broadcast/forceBroadcast.
 * @returns {{status: 'rejected', kind: string, errorName: string, message: string, hint: string}}
 */
export function explainVaultError(error) {
  try {
    const explained = explainError(error);
    const errorName = explained?.errorName || 'Unknown';
    return {
      status: 'rejected',
      kind: explained?.kind || 'unknown',
      errorName,
      message: explained?.message || 'The vault call failed.',
      hint: HINTS[errorName] || FALLBACK_HINT,
    };
  } catch {
    return {
      status: 'rejected',
      kind: 'unknown',
      errorName: 'Unknown',
      message: 'The vault call failed.',
      hint: FALLBACK_HINT,
    };
  }
}
