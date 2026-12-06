const { withAppBuildGradle } = require("expo/config-plugins");

const MARKER_START = "// UNIVERSALKI_RELEASE_SIGNING_START";
const MARKER_END = "// UNIVERSALKI_RELEASE_SIGNING_END";

const SIGNING_LOADER_BLOCK = `${MARKER_START}
def universalkiSigningProps = new Properties()
def universalkiSigningFilePath = findProperty('universalkiSigningFile') ?: System.getenv('UNIVERSALKI_ANDROID_SIGNING_FILE')
def universalkiRequireReleaseSigning = (findProperty('universalkiRequireReleaseSigning') ?: System.getenv('UNIVERSALKI_REQUIRE_RELEASE_SIGNING') ?: 'false').toString().toBoolean()
def universalkiHasReleaseSigning = false
if (universalkiSigningFilePath) {
    def universalkiSigningFile = file(universalkiSigningFilePath)
    if (!universalkiSigningFile.exists()) {
        throw new GradleException("UniversalKi release signing file not found: \${universalkiSigningFile.absolutePath}")
    }
    universalkiSigningFile.withInputStream { universalkiSigningProps.load(it) }
    ['storeFile', 'storePassword', 'keyAlias', 'keyPassword'].each { requiredKey ->
        if (!universalkiSigningProps.getProperty(requiredKey)?.trim()) {
            throw new GradleException("UniversalKi signing file is missing required property: \${requiredKey}")
        }
    }
    def universalkiKeystoreFile = file(universalkiSigningProps.getProperty('storeFile'))
    if (!universalkiKeystoreFile.exists()) {
        throw new GradleException("UniversalKi release keystore not found: \${universalkiKeystoreFile.absolutePath}")
    }
    universalkiHasReleaseSigning = true
} else if (universalkiRequireReleaseSigning) {
    throw new GradleException("UniversalKi release signing is required: pass -PuniversalkiSigningFile=<path> or set UNIVERSALKI_ANDROID_SIGNING_FILE.")
}
${MARKER_END}
`;

const RELEASE_SIGNING_CONFIG_BLOCK = `        if (universalkiHasReleaseSigning) {
            release {
                storeFile file(universalkiSigningProps.getProperty('storeFile'))
                storePassword universalkiSigningProps.getProperty('storePassword')
                keyAlias universalkiSigningProps.getProperty('keyAlias')
                keyPassword universalkiSigningProps.getProperty('keyPassword')
            }
        }`;

function applyAndroidReleaseSigning(contents) {
  if (contents.includes(MARKER_START)) {
    return contents;
  }

  const androidBlockMatch = /^android\s*\{/m.exec(contents);
  if (!androidBlockMatch) {
    throw new Error("withAndroidReleaseSigning: could not find top-level android { block.");
  }

  let updated =
    contents.slice(0, androidBlockMatch.index) +
    `${SIGNING_LOADER_BLOCK}\n` +
    contents.slice(androidBlockMatch.index);

  const signingConfigsPattern = /(signingConfigs\s*\{\s*debug\s*\{[\s\S]*?\n\s*\})(\n\s*\})/;
  if (!signingConfigsPattern.test(updated)) {
    throw new Error("withAndroidReleaseSigning: could not find signingConfigs.debug block.");
  }
  updated = updated.replace(signingConfigsPattern, `$1\n${RELEASE_SIGNING_CONFIG_BLOCK}$2`);

  const releaseSigningPattern =
    /(buildTypes\s*\{[\s\S]*?\brelease\s*\{[\s\S]*?signingConfig\s+)signingConfigs\.debug\b/;
  if (!releaseSigningPattern.test(updated)) {
    throw new Error(
      "withAndroidReleaseSigning: could not find signingConfig signingConfigs.debug in buildTypes.release.",
    );
  }
  updated = updated.replace(
    releaseSigningPattern,
    "$1universalkiHasReleaseSigning ? signingConfigs.release : signingConfigs.debug",
  );

  return updated;
}

function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (nextConfig) => {
    if (nextConfig.modResults.language !== "groovy") {
      throw new Error(
        `withAndroidReleaseSigning: expected groovy build.gradle, got ${nextConfig.modResults.language}.`,
      );
    }
    nextConfig.modResults.contents = applyAndroidReleaseSigning(nextConfig.modResults.contents);
    return nextConfig;
  });
}

withAndroidReleaseSigning.applyAndroidReleaseSigning = applyAndroidReleaseSigning;

module.exports = withAndroidReleaseSigning;
