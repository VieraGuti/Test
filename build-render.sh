#!/usr/bin/env bash
set -euo pipefail
ROOT="$(mktemp -d)"
export ANDROID_HOME="$ROOT/sdk" ANDROID_SDK_ROOT="$ROOT/sdk"
export GRADLE_USER_HOME="$ROOT/gradle-home"
mkdir -p output "$ANDROID_HOME/cmdline-tools"
if ! java -version 2>&1 | grep -Eq 'version "(17|21)\.'; then
 mkdir -p "$ROOT/jdk"
 curl -fsSL --retry 3 'https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse' -o "$ROOT/jdk.tgz"
 tar -xzf "$ROOT/jdk.tgz" -C "$ROOT/jdk" --strip-components=1
 export JAVA_HOME="$ROOT/jdk"; export PATH="$JAVA_HOME/bin:$PATH"
fi
git clone --depth 1 --branch v12.1 --recurse-submodules --shallow-submodules https://github.com/moonlight-stream/moonlight-android.git "$ROOT/source"
git -C "$ROOT/source" rev-parse HEAD
python3 brand.py "$ROOT/source"
curl -fsSL --retry 3 'https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip' -o "$ROOT/sdk.zip"
unzip -qo "$ROOT/sdk.zip" -d "$ROOT"
mv "$ROOT/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
SDK="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
yes | "$SDK" --licenses >/dev/null || true
"$SDK" 'platforms;android-34' 'build-tools;34.0.0' 'ndk;23.2.8568313'
printf 'sdk.dir=%s\nndk.dir=%s\n' "$ANDROID_HOME" "$ANDROID_HOME/ndk/23.2.8568313" > "$ROOT/source/local.properties"
cd "$ROOT/source"
chmod +x gradlew
./gradlew --no-daemon --max-workers=2 -Dorg.gradle.jvmargs=-Xmx1024m :app:assembleNonRootDebug
cd -
APK="$(find "$ROOT/source/app/build/outputs/apk/nonRoot/debug" -name '*.apk' -print -quit)"
test -n "$APK"
cp "$APK" output/VieraCloud.apk
"$ANDROID_HOME/build-tools/34.0.0/apksigner" verify --verbose output/VieraCloud.apk
"$ANDROID_HOME/build-tools/34.0.0/aapt" dump badging output/VieraCloud.apk > "$ROOT/badging.txt"
head -n 1 "$ROOT/badging.txt"
grep -q "com.vieraguti.cloud.debug" "$ROOT/badging.txt"
unzip -l output/VieraCloud.apk | grep 'lib/arm64-v8a/' > "$ROOT/libs.txt"
cat "$ROOT/libs.txt"
# Corresponding GPL source, including all submodules and build scripts.
rm -f "$ROOT/source/local.properties"
cp README.md "$ROOT/source/VIERA-README.md"
cp brand.py build-render.sh "$ROOT/source/"
(cd "$ROOT/source" && zip -qr "$OLDPWD/output/VieraCloud-Source.zip" . -x '*/.git/*' '.git/*' '*/.git' '*/build/*' '*/.gradle/*' '.gradle/*' '*/.cxx/*')
(cd windows && zip -q ../output/VieraCloud-Windows.zip VieraCloud.cmd VieraCloud.ps1)
(cd output && sha256sum VieraCloud.apk VieraCloud-Windows.zip VieraCloud-Source.zip > SHA256SUMS.txt)
cp index.html output/
node --check server.js
