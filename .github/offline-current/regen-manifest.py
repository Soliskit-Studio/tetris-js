#!/usr/bin/env python3
"""Regenerate the offline browser dependency manifest from the installed tree.

Runs inside the dependency-updates workflow after an install step so the
manifest follows the locked playwright-core version in the same commit.
"""

import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent

lock = json.loads((ROOT / "package-lock.json").read_text())["packages"][
    "node_modules/playwright-core"
]
bundle_path = ROOT / "node_modules/playwright-core/lib/coreBundle.js"
installed = json.loads((ROOT / "node_modules/playwright-core/package.json").read_text())
if installed["version"] != lock["version"]:
    raise SystemExit("installed playwright-core does not match the lockfile")
bundle = bundle_path.read_text()
start = bundle.index('      "ubuntu24.04-x64": {')
end = bundle.index("        lib2package:", start)
table = bundle[start:end]
groups = ["tools", "chromium", "webkit"]
derived = set()
for group in groups:
    match = re.search(r"        " + group + r": \[([^\]]+)\]", table)
    if not match:
        raise SystemExit(f"group {group} not found in the bundle table")
    derived.update(re.findall(r'"([a-zA-Z0-9.+-]+)"', match[1]))
git_head = subprocess.run(
    ["npm", "view", f"playwright-core@{lock['version']}", "gitHead"],
    check=True,
    capture_output=True,
    text=True,
).stdout.strip()
manifest = {
    "schema": 1,
    "version": lock["version"],
    "platform": "ubuntu24.04-x64",
    "groups": groups,
    "sourceGitHead": git_head,
    "integrity": lock["integrity"],
    "bundleSha256": hashlib.sha256(bundle_path.read_bytes()).hexdigest(),
    "dependencyTableSha256": hashlib.sha256(table.encode()).hexdigest(),
    "packages": sorted(derived),
}
manifest["manifestSha256"] = hashlib.sha256(
    json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode()
).hexdigest()
out = ROOT / ".github/offline-current/browser-dependencies.json"
out.write_text(json.dumps(manifest, indent=2) + "\n")
print(f"browser-dependencies.json regenerated for playwright-core {lock['version']}")
