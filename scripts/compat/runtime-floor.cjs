// Prototype banner for the future executable. No 0.7.x entry imports this file.
(function checkRuntime(version) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (parts && (Number(parts[1]) > 24 || Number(parts[1]) === 24 && Number(parts[2]) >= 19)) {
    return;
  }

  process.stderr.write("html-inbox: Node.js 24.19.0 or newer is required. For Node 20 use html-inbox@0.7.\n");
  process.exit(1);
})(process.versions.node);
