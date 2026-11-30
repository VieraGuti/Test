#!/usr/bin/env bash
set -euo pipefail
ROOT="$(mktemp -d)"
mkdir -p output
export ANDROID_HOME="$ROOT/sdk" ANDROID_SDK_ROOT="$ROOT/sdk"
if ! java -version 2>&1 | grep -Eq 'version "(17|21)\.'; then
 mkdir -p "$ROOT/jdk"
 curl -fsSL --retry 3 'https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse' -o "$ROOT/jdk.tgz"
 tar -xzf "$ROOT/jdk.tgz" -C "$ROOT/jdk" --strip-components=1
 export JAVA_HOME="$ROOT/jdk"; export PATH="$JAVA_HOME/bin:$PATH"
fi
mkdir -p "$ANDROID_HOME/cmdline-tools"
curl -fsSL --retry 3 'https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip' -o "$ROOT/sdk.zip"
unzip -qo "$ROOT/sdk.zip" -d "$ROOT"
mv "$ROOT/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
SDK="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
yes | "$SDK" --licenses >/dev/null || true
"$SDK" 'platforms;android-35' 'build-tools;35.0.0' >/dev/null
curl -fsSL --retry 3 'https://services.gradle.org/distributions/gradle-8.9-bin.zip' -o "$ROOT/gradle.zip"
unzip -qo "$ROOT/gradle.zip" -d "$ROOT"
"$ROOT/gradle-8.9/bin/gradle" --no-daemon --max-workers=2 -Dorg.gradle.jvmargs=-Xmx1024m :app:assembleDebug
cp app/build/outputs/apk/debug/*.apk output/Vision.apk
cp output/Vision.apk output/Vision-0.7.apk
"$ANDROID_HOME/build-tools/35.0.0/aapt" dump badging output/Vision-0.7.apk > "$ROOT/apk-badging.txt"
head -n 1 "$ROOT/apk-badging.txt"
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose output/Vision.apk
(cd output && sha256sum Vision-0.7.apk > SHA256SUMS.txt && zip -q Vision.zip Vision-0.7.apk SHA256SUMS.txt)
node --check server.js
node pairing-test.js
cat > output/index.html <<'EOF'
<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Vision</title><style>body{margin:0;background:#101114;color:#eee;font:16px system-ui}main{max-width:400px;margin:12vh auto;padding:24px}h1{font-size:38px;letter-spacing:-2px}a{display:block;color:#111;background:#c8f76a;padding:16px;text-decoration:none;text-align:center;border-radius:12px;font-weight:600;margin:12px 0}.secondary{background:#24262c;color:#eee}small{color:#999}</style><main><h1>Vision</h1><a href="/Vision-0.7.apk" download>Descargar para Android</a><a class="secondary" href="/Vision.zip" download>Archivo ZIP</a><small>Versión 0.7 · <a class="secondary" href="/SHA256SUMS.txt">SHA-256</a></small></main></html>
EOF
