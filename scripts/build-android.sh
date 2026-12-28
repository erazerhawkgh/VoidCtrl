#!/usr/bin/env bash
# Build and sign public/VoidCTRL-Android.apk without Gradle.
# Needs JDK 17 (JAVA_HOME) and the Android SDK with platform 34 and
# build-tools 34.0.0 (ANDROID_SDK_ROOT), plus `zip`.
# The web files from public/ are bundled as assets/www/ with forward slashes,
# so Android AssetManager can open www/index.html.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
jdk="${JAVA_HOME:?Set JAVA_HOME to a JDK 17}"
sdk="${ANDROID_SDK_ROOT:?Set ANDROID_SDK_ROOT to the Android SDK}"
bt="$sdk/build-tools/34.0.0"
platform="$sdk/platforms/android-34/android.jar"
app="$root/android/app/src/main"
keystore="$root/android/voidctrl.keystore"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export PATH="$jdk/bin:$PATH"

version_code="$(sed -n 's/.*versionCode = \([0-9][0-9]*\).*/\1/p' "$root/android/app/build.gradle.kts")"
version_name="$(sed -n 's/.*versionName = "\([^"]*\)".*/\1/p' "$root/android/app/build.gradle.kts")"
echo "Building VoidCTRL Android $version_name ($version_code)"

# 1. Assets: keep the public web files at assets/www/ with plain folder names.
mkdir -p "$work/assets/www"
cp -R "$root/public/fonts" "$root/public/icons" "$work/assets/www/"
for f in index.html dmx.html app.js dmx.js dmx.css styles.css manifest.webmanifest; do
  cp "$root/public/$f" "$work/assets/www/$f"
done

# 2. Resources and manifest.
"$bt/aapt2" compile --dir "$app/res" -o "$work/res.zip"
"$bt/aapt2" link -o "$work/base.apk" -I "$platform" \
  --manifest "$app/AndroidManifest.xml" \
  -A "$work/assets" --java "$work/gen" \
  --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$version_code" --version-name "$version_name" "$work/res.zip"

# 3. Java to classes.dex.
mkdir -p "$work/classes" "$work/dex"
find "$app/java" -name '*.java' > "$work/sources.txt"
javac -source 8 -target 8 -Xlint:-options \
  -bootclasspath "$platform:$bt/core-lambda-stubs.jar" \
  -cp "$root/android/libs/zxing-core.jar" -d "$work/classes" @"$work/sources.txt"
find "$work/classes" -name '*.class' > "$work/classes.txt"
"$bt/d8" --release --lib "$platform" --min-api 24 --output "$work/dex" \
  $(cat "$work/classes.txt") "$root/android/libs/zxing-core.jar"
(cd "$work/dex" && zip -q "$work/base.apk" classes.dex)

# 4. Align and sign with the VoidCTRL Android key (v1 + v2 + v3).
if [ ! -f "$keystore" ]; then
  echo "Keystore missing: $keystore" >&2
  exit 1
fi
"$bt/zipalign" -f -p 4 "$work/base.apk" "$work/aligned.apk"
"$bt/apksigner" sign --ks "$keystore" --ks-key-alias voidctrl \
  --ks-pass pass:voidctrl --key-pass pass:voidctrl --v4-signing-enabled false \
  --out "$root/public/VoidCTRL-Android.apk" "$work/aligned.apk"
"$bt/apksigner" verify --print-certs "$root/public/VoidCTRL-Android.apk"
