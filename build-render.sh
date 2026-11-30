#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
ROOT="$(mktemp -d)"
mkdir -p "$ROOT" output
export ANDROID_HOME="$ROOT/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
if ! java -version 2>&1 | grep -Eq 'version "(17|21)\.'; then
  mkdir -p "$ROOT/jdk"
  curl -fL --retry 3 'https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse' -o "$ROOT/jdk.tgz"
  tar -xzf "$ROOT/jdk.tgz" -C "$ROOT/jdk" --strip-components=1
  export JAVA_HOME="$ROOT/jdk"
  export PATH="$JAVA_HOME/bin:$PATH"
fi
mkdir -p "$ANDROID_HOME/cmdline-tools"
curl -fL --retry 3 'https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip' -o "$ROOT/sdk.zip"
unzip -q -o "$ROOT/sdk.zip" -d "$ROOT"
mv "$ROOT/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
SDK="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
yes | "$SDK" --licenses >/dev/null || true
"$SDK" 'platforms;android-35' 'build-tools;35.0.0' 'platform-tools'
curl -fL --retry 3 'https://services.gradle.org/distributions/gradle-8.9-bin.zip' -o "$ROOT/gradle.zip"
unzip -q -o "$ROOT/gradle.zip" -d "$ROOT"
"$ROOT/gradle-8.9/bin/gradle" --no-daemon --max-workers=2 -Dorg.gradle.jvmargs=-Xmx1024m :app:assembleWipesideDebug :app:assembleZentralDebug
cp app/build/outputs/apk/wipeside/debug/*.apk output/WIPESIDE.apk
cp app/build/outputs/apk/zentral/debug/*.apk output/ZentralCenter.apk
for apk in output/*.apk; do "$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose "$apk"; done
(cd output && sha256sum *.apk > SHA256SUMS.txt && zip -q Android-APKs.zip WIPESIDE.apk ZentralCenter.apk SHA256SUMS.txt)
cat > output/index.html <<'EOF'
<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Android APKs</title><body style="font:18px system-ui;background:#17171b;color:white;padding:2rem"><h1>Aplicaciones Android beta</h1><p>WIPESIDE v0.2: panel nativo de lectura, inicio de sesión mediante navegador integrado. Zentral Center: versión WebView. APK de prueba firmados en modo debug.</p><p><a style="color:#ff7373" href="WIPESIDE.apk" download>WIPESIDE.apk</a></p><p><a style="color:#ff7373" href="ZentralCenter.apk" download>ZentralCenter.apk</a></p><p><a style="color:#ff7373" href="Android-APKs.zip" download>Descargar las dos apps en ZIP</a></p><p><a style="color:white" href="SHA256SUMS.txt">SHA256</a></p></body></html>
EOF
