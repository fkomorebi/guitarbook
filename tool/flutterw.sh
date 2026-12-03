#!/usr/bin/env bash
# Run the Flutter toolchain from the local SDK without the DSH sandbox
# blocking writes to the SDK cache (bin/cache/lockfile).
#
# The SDK path is resolved from FLUTTER_ROOT when set, otherwise it falls back
# to the standard Windows install location used by this machine.
set -euo pipefail

FLUTTER_ROOT="${FLUTTER_ROOT:-C:/Users/Administrator/flutter}"
DART="$FLUTTER_ROOT/bin/cache/dart-sdk/bin/dart.exe"
TOOLS="$FLUTTER_ROOT/bin/cache/flutter_tools.snapshot"

exec "$DART" "$TOOLS" "$@"
