import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { afterEach, expect, it, vi } from "vite-plus/test";

import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod", ""])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, production, or universalki.",
  );
});

it.each([
  [undefined, "com.t3tools.t3code"],
  ["development", "com.t3tools.t3code.dev"],
  ["preview", "com.t3tools.t3code.preview"],
  ["production", "com.t3tools.t3code"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  // Copied thread links open this app only while app.t3.codes lists it.
  const host = new URL(DEFAULT_HOSTED_APP_URL).host;
  expect(config.ios?.associatedDomains).toContain(`applinks:${host}`);
  expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
    `${config.ios?.appleTeamId}.${identifier}`,
  );
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host, pathPrefix: "/threads/" },
  ]);
  expect(assetLinks.map((link) => link.target.package_name)).toContain(identifier);
});

it("builds UniversalKi with its own identity and none of T3's hosted services", async () => {
  const config = await loadConfig("universalki");
  expect(config.name).toBe("UniversalKi");
  expect(config.ios?.bundleIdentifier).toBe("com.universalki.app");
  expect(config.android?.package).toBe("com.universalki.app");
  expect(config.scheme).toBe("universalki");
  expect(config.version).toBe("0.9.1");
  expect(config.android?.versionCode).toBe(10);
  expect(config.userInterfaceStyle).toBe("dark");
  expect(config.owner).toBeUndefined();
  expect(config.updates).toEqual({ enabled: false });
  expect(config.android?.intentFilters).toEqual([]);
  expect(config.android?.googleServicesFile).toBeUndefined();
  expect(config.ios?.associatedDomains).toEqual([]);
  expect(config.extra?.relay).toEqual({ url: null });
  expect(config.extra?.clerk).toEqual({ publishableKey: null, jwtTemplate: null });
  expect(config.extra?.observability).toEqual({
    tracesUrl: null,
    tracesDataset: null,
    tracesToken: null,
  });
  // A local stand-in ID (expo-observe will not start without one), never T3's Expo project.
  expect(config.extra?.eas?.observe).toEqual({ endpointUrl: "https://observe.invalid" });
  expect(config.extra?.eas?.projectId).toMatch(/^[\da-f-]{36}$/);
  expect(config.extra?.eas?.projectId).not.toBe("d763fcb8-d37c-41ea-a773-b54a0ab4a454");
  const text = JSON.stringify(config);
  for (const host of ["u.expo.dev", "relay.t3.codes", "api.axiom.co", "app.t3.codes"])
    expect(text).not.toContain(host);
  expect(config.plugins).toContain("./plugins/withoutGoogleUsageReports.cjs");
  expect(config.plugins).toContain("./plugins/withAndroidReleaseSigning.cjs");
});

it("accepts UNIVERSALKI_ANDROID_VERSION_CODE overrides and rejects invalid values", async () => {
  vi.stubEnv("UNIVERSALKI_ANDROID_VERSION_CODE", "11");
  const bumped = await loadConfig("universalki");
  expect(bumped.android?.versionCode).toBe(11);

  vi.stubEnv("UNIVERSALKI_ANDROID_VERSION_CODE", "0");
  await expect(loadConfig("universalki")).rejects.toThrow(
    "UNIVERSALKI_ANDROID_VERSION_CODE must be a positive integer.",
  );

  vi.stubEnv("UNIVERSALKI_ANDROID_VERSION_CODE", "eight");
  await expect(loadConfig("universalki")).rejects.toThrow(
    "UNIVERSALKI_ANDROID_VERSION_CODE must be a positive integer.",
  );
});

it("keeps T3's production build's Google usage reports and signing as T3 ships them", async () => {
  const config = await loadConfig("production");
  expect(config.plugins).not.toContain("./plugins/withoutGoogleUsageReports.cjs");
  expect(config.plugins).not.toContain("./plugins/withAndroidReleaseSigning.cjs");
  expect(config.android?.versionCode).toBeUndefined();
});
