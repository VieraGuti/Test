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
cp output/Vision.apk output/Vision-0.3.apk
"$ANDROID_HOME/build-tools/35.0.0/aapt" dump badging output/Vision-0.3.apk > "$ROOT/apk-badging.txt"
head -n 1 "$ROOT/apk-badging.txt"
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose output/Vision.apk
(cd output && sha256sum Vision-0.3.apk > SHA256SUMS.txt && zip -q Vision.zip Vision-0.3.apk SHA256SUMS.txt)
node --check server.js
cat > output/index.html <<'EOF'
<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>VIERA VISION</title><body style="font:18px system-ui;background:#101923;color:#f5ffff;padding:2rem"><h1>VIERA VISION</h1><p>Android nativo · Beta 0.3</p><p>Instala la misma APK en los dos teléfonos.</p><a style="color:#51e0ce" href="/Vision-0.3.apk" download>Descargar APK 0.3</a><p><a style="color:#51e0ce" href="/Vision.zip" download>Descargar ZIP (alternativa)</a></p><p><a style="color:white" href="/SHA256SUMS.txt">SHA256</a></p><p>Usa solo con consentimiento. El emparejamiento es privado.</p></body></html>
EOF
