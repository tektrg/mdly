#!/bin/bash
# scripts/check-asar-private.mjs on synthetic asars (runs on any OS with node).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0
mk() { # <out.asar> <path>... — minimal asar (header only matters to the guard)
	node "$ROOT/scripts/tests/make-fake-asar.mjs" "$@"
}
expect() { # <want-exit> <label> <asar>
	node "$ROOT/scripts/check-asar-private.mjs" "$3" >"$T/out" 2>&1; local got=$?
	if [[ "$got" == "$1" ]]; then echo "PASS $2"; else echo "FAIL $2 (exit $got, want $1)"; cat "$T/out"; FAILS=$((FAILS + 1)); fi
}
mk "$T/clean.asar" package.json out/main/index.js \
	node_modules/@tektrg/table-core/package.json node_modules/@tektrg/table-core/dist/index.js \
	node_modules/other/src/x.ts node_modules/other/README.md
expect 0 "clean asar passes (non-@tektrg src/ts ignored)" "$T/clean.asar"
for leak in src/index.ts fixtures/a.json scripts/build.mjs dist/index.js.map dist/index.d.ts README.md tests/a.test.js tsconfig.json; do
	mk "$T/leak.asar" package.json node_modules/@tektrg/diagram-kit/package.json "node_modules/@tektrg/diagram-kit/$leak"
	expect 1 "leak @tektrg/diagram-kit/$leak fails" "$T/leak.asar"
done
mk "$T/nested.asar" package.json node_modules/x/node_modules/@tektrg/table-core/src/a.js
expect 1 "nested node_modules leak fails" "$T/nested.asar"
expect 1 "missing file fails" "$T/missing.asar"
(( FAILS == 0 )) && echo "all passed" || { echo "$FAILS failed"; exit 1; }
