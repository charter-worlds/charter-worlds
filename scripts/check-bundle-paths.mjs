// SPDX-License-Identifier: MIT
// Copyright (c) 2026 MCP Tool Shop

// Work on both dist/ and the unpacked npm archive. Never print the offending
// string or a whole minified line. Web URLs have a multi-letter scheme.
export function checkBundlePaths(relativePath, bytes) {
  if (!/^(?:package\/dist\/)?(?:client|player)\/.*\.(?:[cm]?js|css|html|json|map)$/i.test(relativePath)) return;
  if (/\b[a-z]:[\\/]/i.test(bytes.toString('utf8'))) {
    throw new Error('Absolute drive path in browser bundle ' + relativePath);
  }
}
