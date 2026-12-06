require("./compileCache.cjs");
if (process.argv.includes("--export-universalki-profile")) {
  require("./migration/ProfileExport.cjs");
} else {
  require("./main.cjs");
}
