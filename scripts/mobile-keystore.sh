#!/usr/bin/env bash
# Creates the Android upload keystore for HomeHub and writes apps/mobile/android/key.properties (not in git),
# so `flutter build apk --release` signs with it.
#
#   scripts/mobile-keystore.sh [KEYSTORE_PATH]
#
# KEYSTORE_PATH defaults to ~/.homehub/homehub-upload.jks and must be outside the repo.
# The password is asked for (or taken from HOMEHUB_KEYSTORE_PASSWORD, for scripted use).
# Optional: HOMEHUB_KEY_ALIAS (default "upload"), HOMEHUB_KEY_DNAME (default "CN=HomeHub").
# --force replaces an existing android/key.properties (an existing keystore file is never overwritten).
#
# Back up the keystore file and its password. Without them no update can be installed over the app.
set -euo pipefail

force=0
args=()
for a in "$@"; do
  case "$a" in
    --force) force=1 ;;
    -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "Unknown option: $a" >&2; exit 2 ;;
    *) args+=("$a") ;;
  esac
done
[ "${#args[@]}" -le 1 ] || { echo "Usage: $0 [--force] [KEYSTORE_PATH]" >&2; exit 2; }

repo="$(cd "$(dirname "$0")/.." && pwd -P)"
props="$repo/apps/mobile/android/key.properties"
store="${args[0]:-$HOME/.homehub/homehub-upload.jks}"
alias_name="${HOMEHUB_KEY_ALIAS:-upload}"
dname="${HOMEHUB_KEY_DNAME:-CN=HomeHub}"

command -v keytool >/dev/null 2>&1 || { echo "keytool not found. Install a JDK (17+) and put its bin folder on PATH." >&2; exit 1; }

mkdir -p "$(dirname "$store")"
store="$(cd "$(dirname "$store")" && pwd -P)/$(basename "$store")"
case "$store/" in
  "$repo"/*) echo "Refusing: $store is inside the repo. Keep the keystore outside it (and back it up)." >&2; exit 1 ;;
esac
[ ! -e "$store" ] || { echo "Refusing: $store already exists. Use another path, or point key.properties at it by hand." >&2; exit 1; }
[ ! -e "$props" ] || [ "$force" = 1 ] || { echo "Refusing: $props already exists (use --force to replace it)." >&2; exit 1; }

pass="${HOMEHUB_KEYSTORE_PASSWORD:-}"
if [ -z "$pass" ]; then
  read -r -s -p "Keystore password (6+ characters): " pass; echo
  read -r -s -p "Again: " again; echo
  [ "$pass" = "$again" ] || { echo "Passwords differ." >&2; exit 1; }
fi
[ "${#pass}" -ge 6 ] || { echo "The password must have at least 6 characters." >&2; exit 1; }

# PKCS12 keystore: one password for the store and the key. The password goes through the environment,
# not the command line, so it does not show up in the process list.
HH_KS_PASS="$pass" keytool -genkeypair -v \
  -keystore "$store" -storetype PKCS12 -storepass:env HH_KS_PASS -keypass:env HH_KS_PASS \
  -alias "$alias_name" -keyalg RSA -keysize 4096 -validity 10000 -dname "$dname" >/dev/null

# Gradle reads key.properties as a Java properties file: use forward slashes (also on Windows) and
# escape the characters that are special there.
store_for_props="$store"
command -v cygpath >/dev/null 2>&1 && store_for_props="$(cygpath -m "$store")"
esc() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/:/\\:/g' -e 's/=/\\=/g' -e 's/#/\\#/g' -e 's/!/\\!/g'; }

umask 077
{
  echo "# Release signing for HomeHub. Not in git. Created by scripts/mobile-keystore.sh"
  echo "storeFile=$(esc "$store_for_props")"
  echo "storePassword=$(esc "$pass")"
  echo "keyAlias=$(esc "$alias_name")"
  echo "keyPassword=$(esc "$pass")"
} > "$props"

echo "Created keystore: $store_for_props"
echo "Wrote:            $props"
echo "SHA-256 of the signing certificate:"
HH_KS_PASS="$pass" keytool -list -v -keystore "$store" -storepass:env HH_KS_PASS -alias "$alias_name" | grep -m1 'SHA256:' || true
echo
echo "Now back up $store_for_props and its password (password manager + a copy off this computer)."
echo "Then: cd apps/mobile && flutter build apk --release"
