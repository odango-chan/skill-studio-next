// Dev-host fixture used only to start the VS Code Extension Host for the
// installed C VSIX plugin-resource acceptance. It intentionally contains no
// product code: the C extension under test is loaded from the isolated
// `--extensions-dir` (a real installed VSIX), never from extensionDevelopmentPath.
exports.activate = function activate() {};
exports.deactivate = function deactivate() {};
