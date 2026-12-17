[CmdletBinding()]
param(
  [string]$OutputPath,
  [string]$YtdlpPath,
  [string]$FfmpegDirectory,
  [switch]$SkipBuild,
  [switch]$Offline,
  [switch]$SkipMediaTools,
  [switch]$SkipSmokeTest,
  [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$cargoManifest = Join-Path $projectRoot 'desktop\Cargo.toml'
$cargoPackage = Get-Content -LiteralPath $cargoManifest -Raw
if ($cargoPackage -notmatch '(?m)^version\s*=\s*"([^"]+)"') { throw 'Could not read the Rust client version.' }
if ($Matches[1] -ne $package.version) { throw "Rust client version $($Matches[1]) does not match package.json $($package.version)." }

$artifactRoot = Join-Path $projectRoot 'artifacts\windows'
if (-not $OutputPath) { $OutputPath = Join-Path $artifactRoot 'VideoDownloadManager.exe' }
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
$outputParent = Split-Path -Parent $OutputPath
New-Item -ItemType Directory -Path $outputParent -Force | Out-Null
$hashPath = "$OutputPath.sha256"
if ((Test-Path -LiteralPath $OutputPath) -and -not $Force) { throw "Output already exists; choose another path or pass -Force: $OutputPath" }
if ((Test-Path -LiteralPath $hashPath) -and -not $Force) { throw "SHA-256 output already exists; choose another path or pass -Force: $hashPath" }

$buildId = [guid]::NewGuid().ToString('N')
$stageRoot = Join-Path $artifactRoot ".desktop-build-$buildId"
$stageArtifacts = Join-Path $stageRoot 'portable'
$sourcePackage = Join-Path $stageArtifacts ("VideoDownloadManager-{0}-win-x64" -f $package.version)
$archivePath = Join-Path $stageRoot 'client-runtime.zip'
$smokeData = Join-Path $stageRoot 'smoke-data'
$buildLog = Join-Path $stageRoot 'rust-build.log'
$temporaryOutput = Join-Path $stageRoot 'VideoDownloadManager.exe'
$buildArguments = @()
if ($SkipBuild) { $buildArguments += '-SkipBuild' }
if ($Offline) { $buildArguments += '-Offline' }
if ($SkipMediaTools) { $buildArguments += '-SkipMediaTools' }
if ($SkipSmokeTest) { $buildArguments += '-SkipSmokeTest' }
if ($YtdlpPath) { $buildArguments += @('-YtdlpPath', [IO.Path]::GetFullPath($YtdlpPath)) }
if ($FfmpegDirectory) { $buildArguments += @('-FfmpegDirectory', [IO.Path]::GetFullPath($FfmpegDirectory)) }

$environmentNames = @('PATH','LIB','LIBPATH','INCLUDE','VCINSTALLDIR','VCToolsInstallDir','WindowsSdkDir','WindowsSDKVersion','UniversalCRTSdkDir','CARGO_HOME','RUSTUP_HOME','CARGO_TARGET_DIR','VDM_DESKTOP_ARCHIVE')
$savedEnvironment = @{}
foreach ($name in $environmentNames) {
  $item = Get-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
  $savedEnvironment[$name] = if ($null -eq $item) { $null } else { [string]$item.Value }
}
New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null

try {
  Push-Location $projectRoot
  try {
    Write-Host 'Preparing the existing, license-checked Windows application runtime...'
    $cachedAssets = Join-Path $artifactRoot '.cache'
    if (Test-Path -LiteralPath $cachedAssets -PathType Container) {
      $packageCache = Join-Path $stageArtifacts '.cache'
      New-Item -ItemType Directory -Path $packageCache -Force | Out-Null
      Get-ChildItem -LiteralPath $cachedAssets -File | Copy-Item -Destination $packageCache
    }
    $portableScript = Join-Path $PSScriptRoot 'build-windows-package.ps1'
    $portableArgs = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$portableScript,'-OutputDirectory',$stageArtifacts) + $buildArguments
    & powershell.exe @portableArgs
    if ($LASTEXITCODE -ne 0) { throw "Application runtime packaging failed (exit code $LASTEXITCODE)." }
    if (-not (Test-Path -LiteralPath $sourcePackage -PathType Container)) { throw "Runtime package was not created: $sourcePackage" }

    Write-Host 'Embedding the application and its packaged runtime into one executable...'
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::Open($archivePath, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
      $rootPrefix = [IO.Path]::GetFullPath($sourcePackage).TrimEnd([char[]]@('\','/')) + [IO.Path]::DirectorySeparatorChar
      $files = @(Get-ChildItem -LiteralPath $sourcePackage -Recurse -File -Force | Where-Object { $_.Name -ine 'VideoDownloadManager.exe' })
      foreach ($file in $files) {
        $absolutePath = [IO.Path]::GetFullPath($file.FullName)
        if (-not $absolutePath.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw "Runtime file escaped the package root: $absolutePath" }
        $relativeName = $absolutePath.Substring($rootPrefix.Length).Replace('\','/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
          $zip, $absolutePath, $relativeName, [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
      }
      if ($files.Count -lt 12) { throw 'The runtime package contains too few files to form a working desktop client.' }
    } finally {
      $zip.Dispose()
    }
    $payloadLength = (Get-Item -LiteralPath $archivePath).Length
    if ($payloadLength -gt 1500000000) { throw "Embedded runtime exceeds the client size limit: $payloadLength bytes." }
    Write-Host ('Embedded runtime: {0:N1} MB across {1} files.' -f ($payloadLength / 1MB), $files.Count)

    $cargoCommand = Get-Command cargo.exe -ErrorAction SilentlyContinue
    $localCargoHome = Join-Path $projectRoot 'artifacts\rust-tools\cargo'
    $localCargo = Join-Path $localCargoHome 'bin\cargo.exe'
    if (Test-Path -LiteralPath $localCargo -PathType Leaf) {
      $cargo = $localCargo
      $env:CARGO_HOME = $localCargoHome
      $localRustup = Join-Path $projectRoot 'artifacts\rust-tools\rustup'
      if (Test-Path -LiteralPath $localRustup -PathType Container) { $env:RUSTUP_HOME = $localRustup }
      $env:PATH = (Join-Path $localCargoHome 'bin') + [IO.Path]::PathSeparator + $env:PATH
    } elseif ($cargoCommand) {
      $cargo = $cargoCommand.Source
    } else {
      throw 'Rust/Cargo was not found. Install the stable x86_64-pc-windows-msvc toolchain, or use the project-local artifacts/rust-tools installation.'
    }

    $vsWhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (-not (Get-Command cl.exe -ErrorAction SilentlyContinue) -or -not (Get-Command link.exe -ErrorAction SilentlyContinue)) {
      if (-not (Test-Path -LiteralPath $vsWhere -PathType Leaf)) { throw 'The MSVC linker is missing. Install Visual Studio Build Tools with the C++ x64 build tools and Windows SDK.' }
      $installation = (& $vsWhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath).Trim()
      $vcVars = if ($installation) { Join-Path $installation 'VC\Auxiliary\Build\vcvars64.bat' } else { '' }
      if (-not $vcVars -or -not (Test-Path -LiteralPath $vcVars -PathType Leaf)) { throw 'Visual Studio x64 C++ build tools were not found.' }
      $vcEnvironment = @(& $env:ComSpec /d /c ('call "' + $vcVars + '" >nul && set'))
      if ($LASTEXITCODE -ne 0) { throw 'Could not load the Visual Studio x64 compiler environment.' }
      foreach ($line in $vcEnvironment) {
        $separator = $line.IndexOf('=')
        if ($separator -gt 0) { Set-Item -LiteralPath "Env:$($line.Substring(0,$separator))" -Value $line.Substring($separator + 1) }
      }
    }
    $env:CARGO_TARGET_DIR = Join-Path $projectRoot 'artifacts\desktop-target'
    $env:VDM_DESKTOP_ARCHIVE = $archivePath
    Write-Host 'Compiling the native Windows x64 desktop client...'
    & $cargo build --release --locked --manifest-path $cargoManifest -j 6
    $buildExitCode = $LASTEXITCODE
    if ($buildExitCode -ne 0) { throw "Rust client compilation failed (exit code $buildExitCode)." }
    $compiledExecutable = Join-Path $env:CARGO_TARGET_DIR 'release\vdm-desktop.exe'
    if (-not (Test-Path -LiteralPath $compiledExecutable -PathType Leaf)) { throw "Rust client executable is missing: $compiledExecutable" }
    Copy-Item -LiteralPath $compiledExecutable -Destination $temporaryOutput -Force

    if (-not $SkipSmokeTest) {
      Write-Host 'Testing extraction, localhost authentication, SQLite startup, and graceful shutdown...'
      $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
      $listener.Start()
      $smokePort = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
      $listener.Stop()
      $smokeArgs = @('--smoke-test','--data-dir',('"' + $smokeData + '"'),'--port',[string]$smokePort)
      $smoke = Start-Process -FilePath $temporaryOutput -ArgumentList $smokeArgs -PassThru -Wait -WindowStyle Hidden
      if ($smoke.ExitCode -ne 0) {
        $smokeLog = Join-Path $smokeData 'logs\server.log'
        $clientLog = Join-Path $smokeData 'logs\client.log'
        $details = @(
          $(if (Test-Path -LiteralPath $smokeLog) { Get-Content -LiteralPath $smokeLog -Raw } else { 'No server log was created.' }),
          $(if (Test-Path -LiteralPath $clientLog) { Get-Content -LiteralPath $clientLog -Raw } else { '' })
        ) -join "`n"
        throw "Single-file executable smoke test failed (exit code $($smoke.ExitCode)).`n$details"
      }
      if (-not (Test-Path -LiteralPath (Join-Path $smokeData 'data\vdm.db') -PathType Leaf)) { throw 'The EXE smoke test did not create its isolated SQLite database.' }
      Write-Host 'PASS  Single-file EXE starts the packaged server, authenticates health checks, and shuts down cleanly.' -ForegroundColor Green
    }

    if (-not $Force -and (Test-Path -LiteralPath $OutputPath)) { throw "Output appeared during the build; keeping the existing file: $OutputPath" }
    Copy-Item -LiteralPath $temporaryOutput -Destination $OutputPath -Force:$Force
    $sha256 = (Get-FileHash -LiteralPath $OutputPath -Algorithm SHA256).Hash.ToLowerInvariant()
    "$sha256  $([IO.Path]::GetFileName($OutputPath))" | Set-Content -LiteralPath $hashPath -Encoding ascii -Force:$Force
    Write-Host ''
    Write-Host 'Standalone Rust desktop client created:' -ForegroundColor Green
    Write-Host "  EXE:     $OutputPath"
    Write-Host ('  Size:    {0:N1} MB' -f ((Get-Item -LiteralPath $OutputPath).Length / 1MB))
    Write-Host "  SHA-256: $sha256"
    Write-Host '  Copy this EXE by itself; the bundled runtime is extracted to LocalAppData on first launch.'
    Write-Host '  Microsoft Edge WebView2 Runtime is required.'
  } finally {
    Pop-Location
  }
} finally {
  foreach ($name in $environmentNames) {
    $value = $savedEnvironment[$name]
    if ($null -eq $value) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
    else { Set-Item -LiteralPath "Env:$name" -Value $value }
  }
  $expectedStageParent = [IO.Path]::GetFullPath($artifactRoot).TrimEnd([char[]]@('\','/'))
  $resolvedStageRoot = [IO.Path]::GetFullPath($stageRoot)
  if ([IO.Path]::GetDirectoryName($resolvedStageRoot) -eq $expectedStageParent -and
      [IO.Path]::GetFileName($resolvedStageRoot) -eq ".desktop-build-$buildId" -and
      (Test-Path -LiteralPath $resolvedStageRoot -PathType Container)) {
    Remove-Item -LiteralPath $resolvedStageRoot -Recurse -Force
  } elseif (Test-Path -LiteralPath $resolvedStageRoot) {
    throw "Refusing to remove an unexpected build directory: $resolvedStageRoot"
  }
}
