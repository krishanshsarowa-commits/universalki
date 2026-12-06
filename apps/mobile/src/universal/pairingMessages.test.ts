import { describe, expect, it } from "vite-plus/test";

import { pairingErrorMessage, REFUSED_PAIRING_CODE } from "./pairingMessages";

describe("pairingErrorMessage", () => {
  it("explains a refused code in UniversalKi", () => {
    expect(pairingErrorMessage("The environment credential is invalid.", true)).toBe(
      REFUSED_PAIRING_CODE,
    );
  });

  it("leaves other failures as they are", () => {
    expect(pairingErrorMessage("192.168.1.20 did not answer in time", true)).toBe(
      "192.168.1.20 did not answer in time",
    );
    expect(pairingErrorMessage(null, true)).toBeNull();
  });

  it("keeps T3's message in T3's own variants", () => {
    expect(pairingErrorMessage("The environment credential is invalid.", false)).toBe(
      "The environment credential is invalid.",
    );
  });
});
