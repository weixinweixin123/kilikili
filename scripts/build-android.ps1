param()

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

function Invoke-Tool($Program, [string[]] $Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
}

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
if (!$sdk -or !$env:JAVA_HOME) { throw 'Set ANDROID_HOME and JAVA_HOME before building.' }
$tools = Join-Path $sdk 'build-tools/35.0.0'
$platform = Join-Path $sdk 'platforms/android-35/android.jar'
$java = Join-Path $env:JAVA_HOME 'bin'
if (!(Test-Path $platform) -or !(Test-Path "$tools/apksigner.bat")) {
    throw 'Install Android SDK Platform 35 and Build Tools 35.0.0.'
}

Invoke-Tool node @('node_modules/typescript/bin/tsc', '-p', 'mobile/tsconfig.json')
Invoke-Tool node @('node_modules/vite/bin/vite.js', 'build', '--config', 'mobile/vite.config.ts')

$android = (Resolve-Path 'mobile/android').Path
$staging = Join-Path (Resolve-Path 'release/android').Path ([Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null

try {
    $assets = New-Item -ItemType Directory -Path "$staging/assets"
    Copy-Item -LiteralPath 'release/android/web' -Destination $assets.FullName -Recurse
    Copy-Item -LiteralPath 'THIRD_PARTY_NOTICES.md' -Destination $assets.FullName
    Copy-Item -LiteralPath "$android/douyin-collection.js" -Destination $assets.FullName
    Copy-Item -LiteralPath "$android/douyin-search.js" -Destination $assets.FullName
    $webkit = Join-Path $staging 'webkit.aar'
    Invoke-WebRequest -UseBasicParsing 'https://dl.google.com/dl/android/maven2/androidx/webkit/webkit/1.12.1/webkit-1.12.1.aar' -OutFile $webkit
    if ((Get-FileHash -LiteralPath $webkit -Algorithm SHA256).Hash -ne '18A0A51AD129E0C8563F031D46C8A7E61169F56AE84E562A0D75686941262111') {
        throw 'AndroidX WebKit archive checksum mismatch.'
    }
    Push-Location $staging
    try {
        Invoke-Tool "$java/jar.exe" @('--extract', '--file', $webkit, 'classes.jar', 'META-INF/androidx/webkit/webkit/LICENSE.txt')
    } finally { Pop-Location }
    Copy-Item -LiteralPath "$staging/META-INF/androidx/webkit/webkit/LICENSE.txt" -Destination "$($assets.FullName)/androidx-webkit-LICENSE.txt"
    $webkitClasses = "$staging/classes.jar"
    $icons = New-Item -ItemType Directory -Path "$staging/res/mipmap-xxxhdpi" -Force
    Copy-Item -LiteralPath 'assets/kilikili.png' -Destination (Join-Path $icons.FullName 'ic_launcher.png')
    New-Item -ItemType Directory -Path "$staging/classes", "$staging/dex" | Out-Null
    $sources = @(Get-ChildItem $android -Filter '*.java' | ForEach-Object FullName)
    Invoke-Tool "$java/javac.exe" (@('--release', '8', '-encoding', 'UTF-8', '-classpath', "$platform;$webkitClasses", '-d',
        "$staging/classes") + $sources)
    Invoke-Tool "$java/jar.exe" @('--create', '--file', "$staging/app.jar", '-C', "$staging/classes", '.')
    Invoke-Tool "$tools/d8.bat" @('--min-api', '26', '--lib', $platform, '--output', "$staging/dex", "$staging/app.jar", $webkitClasses)
    Invoke-Tool "$tools/aapt2.exe" @('compile', '--dir', "$staging/res", '-o', "$staging/resources.zip")
    Invoke-Tool "$tools/aapt2.exe" @('link', '-o', "$staging/unsigned.apk", '-I', $platform, '--manifest',
        "$android/AndroidManifest.xml", "$staging/resources.zip")
    # aapt2 on Windows can preserve backslashes in nested asset names. jar writes ZIP paths with '/'.
    Invoke-Tool "$java/jar.exe" @('--update', '--file', "$staging/unsigned.apk", '-C', "$staging/dex", 'classes.dex',
        '-C', $staging, 'assets')
    $entries = & "$java/jar.exe" tf "$staging/unsigned.apk"
    if ($LASTEXITCODE -or 'assets/web/index.html' -notin $entries -or 'assets/douyin-collection.js' -notin $entries -or
        'assets/douyin-search.js' -notin $entries -or
        !($entries -match '^assets/web/assets/[^/]+\.js$') -or !($entries -match '^assets/web/assets/[^/]+\.css$')) {
        throw 'APK web assets are missing or have invalid paths.'
    }
    Invoke-Tool "$tools/zipalign.exe" @('-f', '4', "$staging/unsigned.apk", "$staging/aligned.apk")

    $keystoreDirectory = Join-Path $env:USERPROFILE '.android'
    New-Item -ItemType Directory -Force -Path $keystoreDirectory | Out-Null
    $keystore = Join-Path $keystoreDirectory 'kilikili-preview.keystore'
    if (!(Test-Path -LiteralPath $keystore)) {
        Invoke-Tool "$java/keytool.exe" @('-genkeypair', '-keystore', $keystore, '-storetype', 'PKCS12',
            '-storepass', 'android', '-alias', 'kilikili-preview', '-keyalg', 'RSA', '-keysize', '2048',
            '-validity', '10000', '-dname', 'CN=kilikili Preview')
    }
    [xml]$manifest = Get-Content -Raw "$android/AndroidManifest.xml"
    $version = $manifest.manifest.GetAttribute('versionName', 'http://schemas.android.com/apk/res/android')
    $output = Join-Path (Resolve-Path 'release/android').Path "kilikili-android-$version.apk"
    Invoke-Tool "$tools/apksigner.bat" @('sign', '--ks', $keystore, '--ks-key-alias', 'kilikili-preview',
        '--ks-pass', 'pass:android', '--v4-signing-enabled', 'false', '--out', "$staging/signed.apk", "$staging/aligned.apk")
    Invoke-Tool "$tools/apksigner.bat" @('verify', '--print-certs', "$staging/signed.apk")
    Move-Item -Force -LiteralPath "$staging/signed.apk" -Destination $output
    Write-Output $output
} finally {
    $stagePath = (Resolve-Path -LiteralPath $staging).ProviderPath
    $outputDirectory = (Resolve-Path -LiteralPath 'release/android').ProviderPath
    if ([IO.Path]::GetDirectoryName($stagePath) -eq $outputDirectory -and
        [IO.Path]::GetFileName($stagePath) -match '^[a-f0-9]{32}$') {
        [IO.Directory]::Delete($stagePath, $true)
    }
}
