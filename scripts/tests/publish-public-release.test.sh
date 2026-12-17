#!/bin/bash
# Refusal logic of scripts/publish-public-release.sh, with stubbed spctl/xcrun/gh (runs on any OS).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
V="$(sed -n 's/^[[:space:]]*"version": "\(.*\)",/\1/p' "$ROOT/apps/desktop/package.json" | head -1)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
cat >"$T/bin/spctl" <<'S'
#!/bin/bash
[[ -n "${STUB_SPCTL_REJECT:-}" ]] && { echo "$4: rejected"; echo "source=no usable signature"; exit 3; }
echo "$4: accepted"; echo "source=Notarized Developer ID"
S
cat >"$T/bin/xcrun" <<'S'
#!/bin/bash
[[ -n "${STUB_STAPLE_FAIL:-}" && "$3" == *"$STUB_STAPLE_FAIL"* ]] && exit 65
exit 0
S
printf '#!/bin/bash\necho "gh $*" >>"$GH_LOG"\n' >"$T/bin/gh"
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" GH_LOG="$T/gh.log"

setup() { # fresh, consistent release dir; LEAK=1 packs a private-source file into app.asar
	local d="$T/rel"; rm -rf "$d"; mkdir -p "$d/z/mdly.app/Contents/Resources"
	echo dmg >"$d/mdly-$V-arm64.dmg"; touch "$d/z/mdly.app/x"
	node "$ROOT/scripts/tests/make-fake-asar.mjs" "$d/z/mdly.app/Contents/Resources/app.asar" package.json \
		node_modules/@tektrg/table-core/dist/index.js ${LEAK:+node_modules/@tektrg/table-core/src/index.ts}; (cd "$d/z" && python3 -m zipfile -c "../mdly-$V-arm64-mac.zip" mdly.app)
	sha() { openssl dgst -sha512 -binary "$1" | base64 | tr -d '\n'; }
	{ echo "version: $V"; echo "files:"
	  for f in "mdly-$V-arm64-mac.zip" "mdly-$V-arm64.dmg"; do
		echo "  - url: $f"; echo "    sha512: $(sha "$d/$f")"; echo "    size: $(wc -c <"$d/$f" | tr -d ' ')"; done
	  echo "path: mdly-$V-arm64-mac.zip"; } >"$d/latest-mac.yml"
	echo "$d"
}
PASS=0; FAILN=0
expect() { # <want-exit 0|1> <name> <cmd...>
	local want="$1" name="$2"; shift 2; : >"$GH_LOG"
	"$@" >/dev/null 2>&1; local rc=$?
	if [[ ( "$want" == 0 && $rc == 0 ) || ( "$want" == 1 && $rc != 0 && ! -s "$GH_LOG" ) ]]; then PASS=$((PASS+1)); else FAILN=$((FAILN+1)); echo "FAIL: $name (rc=$rc, gh calls: $(cat "$GH_LOG"))"; fi
}
S="$ROOT/scripts/publish-public-release.sh"
D="$(setup)"; expect 0 "good dir passes dry-run" bash "$S" --dry-run "$D"
D="$(setup)"; expect 0 "good dir uploads" bash "$S" "$D"; grep -q "release upload desktop-v$V" "$GH_LOG" && grep -q -- "--draft=false" "$GH_LOG" || { FAILN=$((FAILN+1)); echo "FAIL: upload/undraft not called"; }
D="$(setup)"; expect 1 "spctl rejected" env STUB_SPCTL_REJECT=1 bash "$S" "$D"
D="$(setup)"; expect 1 "DMG not stapled" env STUB_STAPLE_FAIL=.dmg bash "$S" "$D"
D="$(setup)"; expect 1 "app in zip not stapled" env STUB_STAPLE_FAIL=mdly.app bash "$S" "$D"
D="$(setup)"; echo changed >>"$D/mdly-$V-arm64.dmg"; expect 1 "DMG changed after yml" bash "$S" "$D"
D="$(setup)"; echo x >>"$D/mdly-$V-arm64-mac.zip"; expect 1 "zip changed after yml" bash "$S" "$D"
D="$(setup)"; sed -i.bak "s/^version: .*/version: 0.0.1/" "$D/latest-mac.yml"; expect 1 "version mismatch" bash "$S" "$D"
D="$(LEAK=1 setup)"; expect 1 "private source in app.asar" bash "$S" "$D"
D="$(setup)"; rm "$D/latest-mac.yml"; expect 1 "missing yml" bash "$S" "$D"
echo "publish-public-release: $PASS passed, $FAILN failed"; (( FAILN == 0 ))
