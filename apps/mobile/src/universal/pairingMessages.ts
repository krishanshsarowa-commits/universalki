import { isUniversalKiBuild } from "./universalBuild";

/** Where the code is on the PC, under the scan box. */
export const PAIRING_SCAN_HINT = isUniversalKiBuild
  ? "On your PC, open UniversalKi and go to Settings → Phones → Pair a phone"
  : "Scan the code from t3 pair or desktop Connections settings";

export const PAIRING_CODE_PLACEHOLDER = isUniversalKiBuild ? "XXXX XXXX XXXX" : "Pairing code";

export const PAIRING_FORM_NOTE = isUniversalKiBuild
  ? "For your PC at home or over HTTPS (Cloudflare Tunnel or Tailscale). Your PC keeps its own sign-ins and keys."
  : "For machines on your local network or tailnet. The machine keeps its own provider credentials.";

export const REFUSED_PAIRING_CODE =
  "That code didn't work. Codes last 2 minutes and work once. Your PC already shows a new one: scan it again.";

/**
 * The PC gives one answer for a wrong, used or expired code, on purpose, and the phone shows it
 * as "The environment credential is invalid." UniversalKi says what to do instead.
 */
export function pairingErrorMessage(
  error: string | null,
  universalKi: boolean = isUniversalKiBuild,
): string | null {
  if (error === null || !universalKi) return error;
  return /environment credential is invalid/i.test(error) ? REFUSED_PAIRING_CODE : error;
}
