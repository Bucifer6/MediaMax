#!/usr/bin/env bash
# Build the iPhone / iPad store app on this Mac and upload it to App Store Connect (TestFlight).
#
#   apps/mobile/scripts/release-ios.sh [ref] [--no-carplay] [--siri | --no-siri] [--no-upload] [--keep]
#
#   ref          tag, branch or commit to build (default: the newest v* tag on main). Only a commit on main is
#                uploaded; with --no-upload any ref is built.
#   --no-carplay leave CarPlay out (default: whatever branding/defaults.json says)
#   --siri       include "Play … in Vibe" (needs the SiriKit capability on the App ID); --no-siri leaves it out
#   --no-upload  archive and export an .ipa only, without uploading (a dry run)
#   --keep       keep the build folder afterwards (it is removed by default)
#
# Signing is Xcode's automatic signing with the Apple ID signed in to Xcode on this Mac (Xcode > Settings >
# Accounts), so no credentials are stored in the repository or sent anywhere but Apple. The build runs in a
# separate git worktree, so the checkout you work in is never touched.
#
# Settings come from the environment or from apps/mobile/release-ios.local.env (git-ignored; see
# release-ios.local.env.example):
#   APPLE_TEAM_ID  your Apple developer team id (required)
#   IOS_BUNDLE_ID  bundle id of the App Store Connect record, when it differs from branding/defaults.json
#   KINORA_SIRI    1 to include Siri by default (same as --siri)
set -euo pipefail

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; exit "${1:-0}"; }

REF=''; UPLOAD=1; KEEP=0; CARPLAY=''; SIRI=''
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage 0 ;;
    --no-carplay) CARPLAY=0 ;;
    --carplay) CARPLAY=1 ;;
    --siri) SIRI=1 ;;
    --no-siri) SIRI=0 ;;
    --no-upload) UPLOAD=0 ;;
    --keep) KEEP=1 ;;
    -*) echo "Unknown option: $1" >&2; usage 1 ;;
    *) [ -z "$REF" ] || { echo "Only one ref, please." >&2; usage 1; }; REF=$1 ;;
  esac
  shift
done

ROOT=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
CONFIG=${VIBE_RELEASE_CONFIG:-$ROOT/apps/mobile/release-ios.local.env}
# shellcheck source=/dev/null
if [ -f "$CONFIG" ]; then set -a; . "$CONFIG"; set +a; fi
[ -n "$SIRI" ] || SIRI=${KINORA_SIRI:-}

fail() { echo "✗ $*" >&2; exit 1; }
step() { printf '\n▸ %s\n' "$*"; }

[ -n "${APPLE_TEAM_ID:-}" ] || fail "APPLE_TEAM_ID is not set. Copy apps/mobile/release-ios.local.env.example to release-ios.local.env and fill it in."
command -v xcodebuild >/dev/null || fail "Xcode is not installed."
# An app built with an SDK older than iOS 27.1 runs letterboxed on the iPhone Duo's inner display, and expo-hinge
# reports no hinge, which turns off the tabletop / book layouts. CI enforces the same minimum (.github/workflows/apps.yml).
IOS_SDK_MIN=27.1
# vge A B: is version A >= version B (numeric, field by field)?
vge() { awk -v a="$1" -v b="$2" 'BEGIN { n = split(a, x, "."); m = split(b, y, "."); k = n > m ? n : m;
  for (i = 1; i <= k; i++) { if (x[i] + 0 > y[i] + 0) exit 0; if (x[i] + 0 < y[i] + 0) exit 1 } exit 0 }'; }
IOS_SDK=$(xcrun --sdk iphoneos --show-sdk-version 2>/dev/null || true)
[ -n "$IOS_SDK" ] || fail "Could not read the iOS SDK version (xcrun --sdk iphoneos). Is a full Xcode selected (xcode-select -p)?"
vge "$IOS_SDK" "$IOS_SDK_MIN" || fail "iOS SDK $IOS_SDK is older than $IOS_SDK_MIN: the app would be letterboxed on iPhone Duo. Install Xcode $IOS_SDK_MIN or newer and select it with sudo xcode-select -s."
command -v pod >/dev/null || fail "CocoaPods is not installed (pod)."
command -v node >/dev/null || fail "Node.js is not installed."

# CocoaPods fails under a non-UTF-8 locale.
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

step "Finding what to build"
# Every branch is fetched by name, so origin/main (for the check below) and origin/<branch> are current even in a
# clone with a narrower fetch setting (a refspec on the command line replaces the configured ones).
git -C "$ROOT" fetch --quiet --tags origin '+refs/heads/*:refs/remotes/origin/*' \
  || fail "git fetch from origin failed (offline, or a local tag differs from origin's: git fetch --tags origin says which)."
[ -n "$REF" ] && [ "$UPLOAD" = 0 ] || git -C "$ROOT" rev-parse -q --verify refs/remotes/origin/main >/dev/null \
  || fail "origin has no main branch, so what is on main cannot be told."
# A shallow checkout cuts main's history, so neither the newest tag on main nor whether a commit is on main can be told.
shallow() { [ "$(git -C "$ROOT" rev-parse --is-shallow-repository)" = true ]; }
UNSHALLOW="This checkout is shallow, so what is on main cannot be told. Run git fetch --unshallow origin, then try again."
if [ -z "$REF" ]; then
  # versionsort.suffix: a release (v1.1.0) sorts above its pre-releases (v1.1.0-beta.1).
  # Only tags on main count: a stray higher tag elsewhere is never picked.
  REF=$(git -C "$ROOT" -c versionsort.suffix=- tag --list 'v*' --merged refs/remotes/origin/main --sort=-v:refname | head -1)
  [ -n "$REF" ] || { ! shallow || fail "$UNSHALLOW"; fail "No v* tag on main found; pass a ref."; }
fi
if git -C "$ROOT" rev-parse -q --verify "refs/tags/$REF^{commit}" >/dev/null; then COMMIT=$(git -C "$ROOT" rev-parse "refs/tags/$REF^{commit}")
elif git -C "$ROOT" rev-parse -q --verify "origin/$REF^{commit}" >/dev/null; then COMMIT=$(git -C "$ROOT" rev-parse "origin/$REF^{commit}")
elif git -C "$ROOT" rev-parse -q --verify "$REF^{commit}" >/dev/null; then COMMIT=$(git -C "$ROOT" rev-parse "$REF^{commit}")
else fail "Unknown ref: $REF"; fi
VERSION=$(git -C "$ROOT" show "$COMMIT:apps/mobile/package.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))')
echo "  $REF → version $VERSION (commit ${COMMIT:0:9})"
# Only main is released: a tag or branch that is not on main (pushed by mistake, or by anyone else who can push tags)
# is refused for upload. A dry run (--no-upload) builds any ref.
if [ "$UPLOAD" = 1 ] && ! git -C "$ROOT" merge-base --is-ancestor "$COMMIT" refs/remotes/origin/main; then
  ! shallow || fail "$UNSHALLOW"
  fail "$REF (commit ${COMMIT:0:9}) is not on main, so it is not uploaded. Merge it into main first, or add --no-upload for a test build."
fi

STAMP=$(date +%Y%m%d-%H%M%S)
WORK="${TMPDIR:-/tmp}/vibe-release-ios-$STAMP"
LOGS="$HOME/Library/Logs/vibe-release-ios/$VERSION-$STAMP"
mkdir -p "$LOGS"
cleanup() {
  if [ "$KEEP" = 1 ]; then echo "  Build folder kept: $WORK"
  else git -C "$ROOT" worktree remove --force "$WORK" >/dev/null 2>&1 || rm -rf "$WORK"; fi
}
trap cleanup EXIT

step "Preparing a clean copy (logs: $LOGS)"
git -C "$ROOT" worktree add --quiet --detach "$WORK" "$COMMIT"
cd "$WORK/apps/mobile"
npm ci --no-audit --no-fund > "$LOGS/npm.log" 2>&1 || fail "npm ci failed; see $LOGS/npm.log"

step "Generating the iOS project"
export VIBE_APP_VERSION=$VERSION
[ -z "$CARPLAY" ] || export KINORA_CARPLAY=$CARPLAY
[ -z "$SIRI" ] || export KINORA_SIRI=$SIRI
npm run prebuild:store:ios > "$LOGS/prebuild.log" 2>&1 || fail "Prebuild failed; see $LOGS/prebuild.log"
PROJECT=$(ls -d ios/*.xcodeproj | head -1)
WORKSPACE=$(ls -d ios/*.xcworkspace | head -1)
SCHEME=$(basename "$WORKSPACE" .xcworkspace)
if [ -n "${IOS_BUNDLE_ID:-}" ]; then
  sed -i '' -E "s/PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/PRODUCT_BUNDLE_IDENTIFIER = $IOS_BUNDLE_ID;/" "$PROJECT/project.pbxproj"
fi
PLIST="ios/$SCHEME/Info.plist"
ENTITLEMENTS=$(ls ios/"$SCHEME"/*.entitlements 2>/dev/null | head -1 || true)
BUILD=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$PLIST")
BUNDLE=$(sed -n -E 's/.*PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);.*/\1/p' "$PROJECT/project.pbxproj" | head -1)
HAS_CARPLAY=$([ -n "$ENTITLEMENTS" ] && grep -q carplay-audio "$ENTITLEMENTS" && echo yes || echo no)
HAS_SIRI=$([ -n "$ENTITLEMENTS" ] && grep -q developer.siri "$ENTITLEMENTS" && echo yes || echo no)
echo "  $SCHEME $VERSION ($BUILD), bundle id $BUNDLE, CarPlay: $HAS_CARPLAY, Siri: $HAS_SIRI"

step "Archiving (this takes a while)"
ARCHIVE="$WORK/$SCHEME.xcarchive"
if ! xcodebuild -workspace "$WORKSPACE" -scheme "$SCHEME" -configuration Release -destination 'generic/platform=iOS' \
  -archivePath "$ARCHIVE" -allowProvisioningUpdates DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic \
  archive > "$LOGS/archive.log" 2>&1; then
  grep -E 'error:' "$LOGS/archive.log" | sort -u | head -10 >&2 || true
  if grep -q 'Entitlement com.apple.developer.carplay-audio not found' "$LOGS/archive.log"; then
    echo "  The App ID $BUNDLE has no CarPlay capability: enable it in Certificates, Identifiers & Profiles, or rerun with --no-carplay." >&2
  fi
  if grep -q 'Entitlement com.apple.developer.siri not found' "$LOGS/archive.log"; then
    echo "  The App ID $BUNDLE has no SiriKit capability: enable it, or rerun with --no-siri." >&2
  fi
  fail "Archive failed; see $LOGS/archive.log"
fi
echo "  Archive succeeded."

step "$([ "$UPLOAD" = 1 ] && echo 'Uploading to App Store Connect' || echo 'Exporting the .ipa (no upload)')"
cat > "$WORK/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$([ "$UPLOAD" = 1 ] && echo upload || echo export)</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
EOF
if ! xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$WORK/ExportOptions.plist" \
  -exportPath "$WORK/export" -allowProvisioningUpdates > "$LOGS/export.log" 2>&1; then
  grep -iE 'error' "$LOGS/export.log" | grep -v 'Upload Symbols Failed' | head -10 >&2 || true
  if grep -qiE 'already been (used|uploaded)|bundle version must be higher|redundant binary' "$LOGS/export.log"; then
    echo "  Build $BUILD of $VERSION is already in App Store Connect: release a newer version first." >&2
  fi
  if grep -q 'App record with bundle identifier' "$LOGS/export.log"; then
    echo "  No App Store Connect app uses $BUNDLE: set IOS_BUNDLE_ID to the record's bundle id." >&2
  fi
  fail "$([ "$UPLOAD" = 1 ] && echo Upload || echo Export) failed; see $LOGS/export.log"
fi

if [ "$UPLOAD" = 1 ]; then
  echo
  echo "✓ Uploaded $SCHEME $VERSION ($BUILD) from $REF, CarPlay: $HAS_CARPLAY, Siri: $HAS_SIRI."
  echo "  It appears in TestFlight once Apple has processed it (usually 10-30 minutes)."
else
  mkdir -p "$LOGS/ipa" && cp "$WORK"/export/*.ipa "$LOGS/ipa/" 2>/dev/null || true
  echo
  echo "✓ Dry run: $SCHEME $VERSION ($BUILD) archived and exported, not uploaded. CarPlay: $HAS_CARPLAY, Siri: $HAS_SIRI."
  echo "  .ipa: $LOGS/ipa/"
fi
