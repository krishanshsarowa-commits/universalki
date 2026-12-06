const { withAndroidManifest } = require("expo/config-plugins");

// UniversalKi talks only to the owner's PC. ML Kit's QR scanner uploads usage reports through
// datatransport, whose only upload backend ("cct") is registered on this service; without it,
// queued reports are deleted unsent. Scanning runs on the phone and is unaffected.
const TRANSPORT_BACKEND_DISCOVERY =
  "com.google.android.datatransport.runtime.backends.TransportBackendDiscovery";
const TOOLS_NAMESPACE = "http://schemas.android.com/tools";

module.exports = function withoutGoogleUsageReports(config) {
  return withAndroidManifest(config, (nextConfig) => {
    const manifest = nextConfig.modResults.manifest;
    const application = manifest.application?.[0];
    if (application == null) {
      throw new Error("withoutGoogleUsageReports: AndroidManifest.xml has no application element.");
    }

    manifest.$ ??= {};
    manifest.$["xmlns:tools"] = TOOLS_NAMESPACE;
    application.service = (application.service ?? []).filter(
      (service) => service.$?.["android:name"] !== TRANSPORT_BACKEND_DISCOVERY,
    );
    application.service.push({
      $: { "android:name": TRANSPORT_BACKEND_DISCOVERY, "tools:node": "remove" },
    });
    return nextConfig;
  });
};
