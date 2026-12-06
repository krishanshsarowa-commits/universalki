import {
  decodeThirdPartyLicenseManifest,
  type ThirdPartyLicenseManifest,
} from "@t3tools/shared/thirdPartyLicenses";
import { UNIVERSALKI_CUSTOM_LICENSE_ENTRIES } from "../../universal/t3CodeLicense";
import { isUniversalKiBuild } from "../../universal/universalBuild";

import { m } from "../../i18n/messages";

let cachedManifest: ThirdPartyLicenseManifest | undefined;

export function getMobileThirdPartyLicenses(): ThirdPartyLicenseManifest {
  if (cachedManifest) return cachedManifest;
  const generatedManifest: unknown = require("@t3tools/mobile-third-party-licenses");
  const manifest = decodeThirdPartyLicenseManifest(generatedManifest, m);
  // UniversalKi credits T3 Code (MIT) and the Orange Galaxy theme method (MIT) first.
  cachedManifest = isUniversalKiBuild
    ? { ...manifest, entries: [...UNIVERSALKI_CUSTOM_LICENSE_ENTRIES, ...manifest.entries] }
    : manifest;
  return cachedManifest;
}
