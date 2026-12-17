#!/bin/bash
# Publish the notarized public mdly DMG + updater zip + latest-mac.yml to the GitHub release desktop-v<version>.
#
#   scripts/publish-public-release.sh [--dry-run] [release-dir]
#
# release-dir defaults to apps/desktop/release-public/<package.json version>/ (written ONLY by
# `NOTARIZE=1 scripts/install-prod-app.sh`). REFUSES to upload unless every check passes:
#   version (package.json = latest-mac.yml = file names) · spctl says "Notarized Developer ID" on the DMG ·
#   stapler validate on the DMG and on the app inside the zip · sha512 + size in latest-mac.yml match the
#   DMG and zip · the app.asar in the zip ships no private @tektrg source (check-asar-private.mjs). Then: gh release upload --clobber to the existing (draft) release, and un-draft it with the
#   tag at TARGET (default: HEAD of origin's view of this checkout). --dry-run stops after the checks.
# Run on a Mac (spctl/xcrun). Test: scripts/tests/publish-public-release.test.sh (stubs, any OS).
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
GH_REPO="${GH_REPO:-tektrg/mdly}"
DRY=0
if [[ "${1:-}" == "--dry-run" ]]; then DRY=1; shift; fi
VERSION="$(sed -n 's/^[[:space:]]*"version": "\(.*\)",/\1/p' "$REPO_DIR/apps/desktop/package.json" | head -1)"
DIR="${1:-$REPO_DIR/apps/desktop/release-public/$VERSION}"
TAG="desktop-v$VERSION"
DMG="$DIR/mdly-$VERSION-arm64.dmg"
ZIP="$DIR/mdly-$VERSION-arm64-mac.zip"
YML="$DIR/latest-mac.yml"
FAILS=0
ok() { echo "[publish] PASS $*"; }
bad() { echo "[publish] FAIL $*" >&2; FAILS=$((FAILS + 1)); }

for f in "$DMG" "$ZIP" "$YML"; do [[ -f "$f" ]] || { echo "[publish] REFUSED: missing $f" >&2; exit 1; }; done

# 1. version
YML_VERSION="$(sed -n 's/^version: *//p' "$YML" | head -1)"
[[ "$YML_VERSION" == "$VERSION" ]] && ok "version $VERSION (package.json = latest-mac.yml)" \
	|| bad "version: package.json $VERSION, latest-mac.yml ${YML_VERSION:-none}"

# 2. Gatekeeper on the DMG
SPCTL="$(spctl -a -vvv -t install "$DMG" 2>&1 || true)"
grep -q "source=Notarized Developer ID" <<<"$SPCTL" && ok "spctl DMG: Notarized Developer ID" \
	|| bad "spctl DMG: $(tr '\n' ' ' <<<"$SPCTL")"

# 3. stapled tickets: DMG and the app inside the zip
xcrun stapler validate "$DMG" >/dev/null 2>&1 && ok "stapler DMG" || bad "stapler validate DMG"
UNZ="$(mktemp -d /tmp/mdly-publish.XXXXXX)"; trap 'rm -rf "$UNZ"' EXIT
if unzip -q "$ZIP" -d "$UNZ" 2>/dev/null && [[ -d "$UNZ/mdly.app" ]]; then
	xcrun stapler validate "$UNZ/mdly.app" >/dev/null 2>&1 && ok "stapler app in zip" || bad "stapler validate app in zip"
	# 3b. no private @tektrg source in the shipped app.asar
	node "$REPO_DIR/scripts/check-asar-private.mjs" "$UNZ/mdly.app/Contents/Resources/app.asar" \
		&& ok "app.asar: no private @tektrg source" || bad "app.asar ships private @tektrg source (see above)"
else
	bad "zip does not contain mdly.app"
fi

# 4. latest-mac.yml hashes/sizes = the files being uploaded
yml_field() { # <file-name> <field>
	awk -v n="$1" -v k="$2" '$0 ~ "- url: "n"$" {f=1; next} f && /^  - / {f=0} f && $1 == k":" {print $2; exit}' "$YML"
}
for f in "$DMG" "$ZIP"; do
	n="$(basename "$f")"
	want_sha="$(yml_field "$n" sha512)"; want_size="$(yml_field "$n" size)"
	got_sha="$(openssl dgst -sha512 -binary "$f" | base64 | tr -d '\n')"; got_size="$(wc -c <"$f" | tr -d ' ')"
	[[ -n "$want_sha" && "$want_sha" == "$got_sha" && "$want_size" == "$got_size" ]] \
		&& ok "latest-mac.yml matches $n ($got_size bytes)" \
		|| bad "latest-mac.yml vs $n: yml size=${want_size:-none} sha=${want_sha:0:12}..., file size=$got_size sha=${got_sha:0:12}..."
done

if (( FAILS > 0 )); then echo "[publish] REFUSED: $FAILS check(s) failed; nothing uploaded" >&2; exit 1; fi
echo "[publish] all checks passed for $TAG ($DIR)"
if (( DRY )); then echo "[publish] --dry-run: not uploading"; exit 0; fi

TARGET="${TARGET:-$(git -C "$REPO_DIR" rev-parse HEAD)}"
ASSETS=("$DMG" "$ZIP" "$YML")
[[ -f "$ZIP.blockmap" ]] && ASSETS+=("$ZIP.blockmap")
gh release upload "$TAG" "${ASSETS[@]}" --clobber -R "$GH_REPO"
gh release edit "$TAG" --draft=false --tag "$TAG" --target "$TARGET" -R "$GH_REPO"
echo "[publish] published $TAG at $TARGET"
