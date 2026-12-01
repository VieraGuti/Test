# Build VIERA CLOUD on Windows from the pinned Moonlight source.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Check-Exit($label) { if($LASTEXITCODE -ne 0){throw "$label failed (exit $LASTEXITCODE)"} }
if(-not (Get-Command git.exe -ErrorAction SilentlyContinue)){throw 'Instala Git para Windows desde https://git-scm.com/download/win y vuelve a abrir el script.'}
$py = Get-Command py.exe -ErrorAction SilentlyContinue
if(-not $py){throw 'Instala Python 3 desde https://www.python.org/downloads/windows/ (incluye Python Launcher).'}
$sdk = if($env:ANDROID_HOME){$env:ANDROID_HOME}else{Join-Path $env:LOCALAPPDATA 'Android\Sdk'}
if(-not (Test-Path $sdk)){throw 'Android SDK no encontrado. Abre Android Studio y completa la instalación del SDK.'}
$env:ANDROID_HOME=$sdk
$env:ANDROID_SDK_ROOT=$sdk
$jdkCandidates=@($env:JAVA_HOME, 'C:\Program Files\Android\Android Studio\jbr') | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\java.exe')) }
$jdk = $null
foreach($candidate in $jdkCandidates){$v=Get-Content (Join-Path $candidate 'release') -Raw -ErrorAction SilentlyContinue;if($v -match 'JAVA_VERSION="17\.'){$jdk=$candidate;break}}
if(-not $jdk){
 $jdk=Join-Path $PSScriptRoot 'jdk17'
 if(-not (Test-Path (Join-Path $jdk 'bin\java.exe'))){
  Write-Host 'Descargando JDK 17 oficial de Adoptium...'
  $zip=Join-Path $env:TEMP ('viera-jdk17-'+[Guid]::NewGuid()+'.zip')
  $extract=Join-Path $env:TEMP ('viera-jdk17-'+[Guid]::NewGuid())
  Invoke-WebRequest -UseBasicParsing -Uri 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse' -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $extract
  $dir=Get-ChildItem $extract -Directory | Select-Object -First 1
  Move-Item $dir.FullName $jdk
  Remove-Item $zip -Force
  Remove-Item $extract -Recurse -Force
 }
}
$env:JAVA_HOME=$jdk
$env:Path=(Join-Path $jdk 'bin')+';'+$env:Path
$manager=Get-ChildItem (Join-Path $sdk 'cmdline-tools') -Filter sdkmanager.bat -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if(-not $manager){throw 'Abre Android Studio > SDK Manager > SDK Tools y activa Android SDK Command-line Tools (latest).'}
Write-Host 'Instalando componentes Android. Acepta las licencias si se solicitan.'
& $manager.FullName --sdk_root=$sdk --licenses
Check-Exit 'Licencias Android'
& $manager.FullName --sdk_root=$sdk 'platforms;android-34' 'build-tools;34.0.0' 'ndk;23.2.8568313'
Check-Exit 'SDK'
$source=Join-Path $PSScriptRoot 'moonlight-source'
if(-not (Test-Path $source)){
 & git clone --depth 1 --branch v12.1 --recurse-submodules --shallow-submodules https://github.com/moonlight-stream/moonlight-android.git $source
 Check-Exit 'Git clone'
 & py -3 brand.py $source
 Check-Exit 'Branding'
}else{Write-Host 'Usando fuente local existente. No se sobrescriben tus cambios.'}
$sdkProp=$sdk.Replace('\','/').Replace(':','\:')
[System.IO.File]::WriteAllText((Join-Path $source 'local.properties'),"sdk.dir=$sdkProp`n")
Push-Location $source
try{
 & .\gradlew.bat --no-daemon --max-workers=2 '-Dorg.gradle.jvmargs=-Xmx2048m' :app:assembleNonRootDebug
 Check-Exit 'Gradle'
}finally{Pop-Location}
$apk=Get-ChildItem (Join-Path $source 'app\build\outputs\apk\nonRoot\debug') -Filter *.apk | Select-Object -First 1
if(-not $apk){throw 'APK no encontrada'}
$dest=Join-Path $PSScriptRoot 'VieraCloud.apk'
Copy-Item $apk.FullName $dest -Force
& (Join-Path $sdk 'build-tools\34.0.0\apksigner.bat') verify --verbose $dest
Check-Exit 'Firma'
Write-Host "APK lista: $dest" -ForegroundColor Green
Get-FileHash $dest -Algorithm SHA256
Start-Process explorer.exe -ArgumentList "/select,`"$dest`""
