[CmdletBinding()]
param(
  [string]$OutputDirectory,
  [string]$YtdlpPath,
  [string]$FfmpegDirectory,
  [switch]$Offline,
  [switch]$SkipBuild,
  [switch]$SkipMediaTools,
  [switch]$SkipSmokeTest,
  [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$packageJson = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$version = [string]$packageJson.version
$artifactRoot = if ($OutputDirectory) {
  [IO.Path]::GetFullPath($OutputDirectory)
} else {
  Join-Path $projectRoot 'artifacts\windows'
}
$packageName = "VideoDownloadManager-$version-win-x64"
$packageDirectory = Join-Path $artifactRoot $packageName
$zipPath = Join-Path $artifactRoot "$packageName.zip"
$checksumPath = "$zipPath.sha256"
$cacheDirectory = Join-Path $artifactRoot '.cache'
$temporaryRoot = Join-Path ([IO.Path]::GetTempPath()) ("vdm-windows-package-" + [guid]::NewGuid().ToString('N'))
$dependencyWorkspace = Join-Path $temporaryRoot 'dependencies'
$nodeExtractDirectory = Join-Path $temporaryRoot 'node'
$generatedLicenses = Join-Path $temporaryRoot 'THIRD_PARTY_LICENSES.txt'

$nodeVersion = '24.24.0'
$nodeArchiveName = "node-v$nodeVersion-win-x64.zip"
$nodeArchiveUrl = "https://nodejs.org/dist/v$nodeVersion/$nodeArchiveName"
$nodeArchiveSha256 = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$ytdlpVersion = '2026.07.04'
$ytdlpUrl = "https://github.com/yt-dlp/yt-dlp/releases/download/$ytdlpVersion/yt-dlp.exe"
$ytdlpSha256 = '52fe3c26dcf71fbdc85b528589020bb0b8e383155cfa81b64dd447bbe35e24b8'

function Invoke-CheckedCommand {
  param(
    [Parameter(Mandatory = $true)][string]$Command,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [Parameter(Mandatory = $true)][string]$FailureMessage
  )
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$FailureMessage (exit code $LASTEXITCODE)."
  }
}

function Assert-Sha256 {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Expected
  )
  $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $Expected.ToLowerInvariant()) {
    throw "SHA-256 mismatch for $Path. Expected $Expected, got $actual."
  }
}

function Get-VerifiedDownload {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$Destination,
    [Parameter(Mandatory = $true)][string]$Sha256
  )
  if (Test-Path -LiteralPath $Destination -PathType Leaf) {
    try {
      Assert-Sha256 -Path $Destination -Expected $Sha256
      return
    } catch {
      if ($Offline) { throw }
      Remove-Item -LiteralPath $Destination -Force
    }
  }
  if ($Offline) {
    throw "Offline package build requires the verified cache file: $Destination"
  }
  Write-Host "Downloading $Url"
  Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Destination
  Assert-Sha256 -Path $Destination -Expected $Sha256
}

function Resolve-Csc {
  $candidates = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
  )
  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
  }
  throw '.NET Framework 4.x C# compiler was not found. Build on Windows 10/11 with .NET Framework 4.8 enabled.'
}

function Resolve-FfmpegBinDirectory {
  param([string]$ExplicitDirectory)

  function Test-FfmpegShimDirectory {
    param([Parameter(Mandatory = $true)][string]$Directory)

    $normalized = [IO.Path]::GetFullPath($Directory).TrimEnd([char[]]@('\', '/'))
    $leafName = Split-Path -Leaf $normalized
    if ($leafName -ieq 'shims') { return $true }

    $chocolateyRoot = if ($env:ChocolateyInstall) {
      [IO.Path]::GetFullPath($env:ChocolateyInstall)
    } else {
      'C:\ProgramData\chocolatey'
    }
    if ($normalized -ieq (Join-Path $chocolateyRoot 'bin')) { return $true }
    if ($normalized -match '(?i)[\\/]chocolatey[\\/]bin$') { return $true }

    $scoopRoots = @(
      $env:SCOOP,
      $env:SCOOP_GLOBAL,
      $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE 'scoop' }),
      'C:\ProgramData\scoop'
    ) | Where-Object { $_ }
    foreach ($scoopRoot in $scoopRoots) {
      if ($normalized -ieq (Join-Path ([IO.Path]::GetFullPath($scoopRoot)) 'shims')) {
        return $true
      }
    }
    return $false
  }

  function Test-FfmpegBinDirectory {
    param([Parameter(Mandatory = $true)][string]$Directory)

    if (-not (Test-Path -LiteralPath $Directory -PathType Container)) { return $false }
    if (Test-FfmpegShimDirectory -Directory $Directory) { return $false }
    return ((Test-Path -LiteralPath (Join-Path $Directory 'ffmpeg.exe') -PathType Leaf) -and
      (Test-Path -LiteralPath (Join-Path $Directory 'ffprobe.exe') -PathType Leaf))
  }

  if ($ExplicitDirectory) {
    $resolvedExplicitDirectory = [IO.Path]::GetFullPath($ExplicitDirectory)
    if (Test-FfmpegBinDirectory -Directory $resolvedExplicitDirectory) {
      return $resolvedExplicitDirectory
    }
    throw "FfmpegDirectory must contain real ffmpeg.exe and ffprobe.exe (not a package-manager shim directory): $resolvedExplicitDirectory"
  }

  $candidates = New-Object System.Collections.Generic.List[string]

  $chocolateyRoot = if ($env:ChocolateyInstall) { $env:ChocolateyInstall } else { 'C:\ProgramData\chocolatey' }
  $chocolateyLib = Join-Path $chocolateyRoot 'lib'
  if (Test-Path -LiteralPath $chocolateyLib -PathType Container) {
    Get-ChildItem -LiteralPath $chocolateyLib -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like 'ffmpeg*' } |
      ForEach-Object {
        $toolsDirectory = Join-Path $_.FullName 'tools'
        if (Test-Path -LiteralPath $toolsDirectory -PathType Container) {
          Get-ChildItem -LiteralPath $toolsDirectory -Filter ffmpeg.exe -File -Recurse -ErrorAction SilentlyContinue |
            Sort-Object FullName |
            ForEach-Object { $candidates.Add($_.DirectoryName) }
        }
      }
  }

  $scoopRoots = @(
    $env:SCOOP,
    $env:SCOOP_GLOBAL,
    $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE 'scoop' }),
    'C:\ProgramData\scoop'
  ) | Where-Object { $_ }
  foreach ($scoopRoot in ($scoopRoots | Select-Object -Unique)) {
    foreach ($package in @('ffmpeg', 'ffmpeg-shared')) {
      $candidates.Add((Join-Path $scoopRoot "apps\$package\current\bin"))
    }
  }

  $commands = @(Get-Command ffmpeg.exe -All -ErrorAction SilentlyContinue)
  foreach ($command in $commands) {
    if ($command.Source) { $candidates.Add((Split-Path -Parent $command.Source)) }
  }

  foreach ($candidate in $candidates | Select-Object -Unique) {
    if (Test-FfmpegBinDirectory -Directory $candidate) {
      return $candidate
    }
  }
  throw 'FFmpeg was not found. Pass -FfmpegDirectory with a folder containing ffmpeg.exe and ffprobe.exe, or use -SkipMediaTools.'
}

function Copy-FfmpegNotices {
  param(
    [Parameter(Mandatory = $true)][string]$BinDirectory,
    [Parameter(Mandatory = $true)][string]$Destination
  )
  New-Item -ItemType Directory -Path $Destination -Force | Out-Null
  $searchRoots = @($BinDirectory, (Split-Path -Parent $BinDirectory), (Split-Path -Parent (Split-Path -Parent $BinDirectory))) |
    Select-Object -Unique
  foreach ($root in $searchRoots) {
    foreach ($name in @('LICENSE', 'LICENSE.txt', 'COPYING', 'COPYING.GPLv3', 'README.txt')) {
      $candidate = Join-Path $root $name
      if (Test-Path -LiteralPath $candidate -PathType Leaf) {
        Copy-Item -LiteralPath $candidate -Destination (Join-Path $Destination $name) -Force
      }
    }
  }
  $startInfo = New-Object Diagnostics.ProcessStartInfo
  $startInfo.FileName = Join-Path $BinDirectory 'ffmpeg.exe'
  $startInfo.Arguments = '-L'
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $process = [Diagnostics.Process]::Start($startInfo)
  $standardOutput = $process.StandardOutput.ReadToEnd()
  $standardError = $process.StandardError.ReadToEnd()
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) { throw "ffmpeg -L failed with exit code $($process.ExitCode)." }
  ($standardOutput + $standardError) |
    Set-Content -LiteralPath (Join-Path $Destination 'LICENSE-OUTPUT.txt') -Encoding utf8
  $process.Dispose()
  @(
    'FFmpeg project: https://ffmpeg.org/',
    'Source code: https://ffmpeg.org/download.html',
    'The exact enabled components and license are recorded in LICENSE-OUTPUT.txt.'
  ) | Set-Content -LiteralPath (Join-Path $Destination 'SOURCE.txt') -Encoding utf8
}

function Assert-PackageContents {
  param([Parameter(Mandatory = $true)][string]$Root)

  $required = @(
    'VideoDownloadManager.exe',
    'runtime\node.exe',
    'server\dist\index.js',
    'web\dist\index.html',
    'node_modules\express\package.json',
    'node_modules\playwright-core\package.json',
    '.env.example',
    'LICENSE',
    'THIRD_PARTY_LICENSES.txt'
  )
  foreach ($relativePath in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $Root $relativePath) -PathType Leaf)) {
      throw "Package is missing required file: $relativePath"
    }
  }
  if (-not $SkipMediaTools) {
    foreach ($relativePath in @('bin\yt-dlp.exe', 'bin\ffmpeg.exe', 'bin\ffprobe.exe')) {
      if (-not (Test-Path -LiteralPath (Join-Path $Root $relativePath) -PathType Leaf)) {
        throw "Package is missing required media tool: $relativePath"
      }
    }
  }

  $reparsePoints = @(Get-ChildItem -LiteralPath $Root -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue)
  if ($reparsePoints.Count -ne 0) {
    throw "Package contains $($reparsePoints.Count) symbolic link or junction entries."
  }

  $forbiddenNames = @('.env', 'vdm.db', 'cookies.txt')
  $forbidden = @(Get-ChildItem -LiteralPath $Root -Recurse -Force -File | Where-Object {
    $forbiddenNames -contains $_.Name.ToLowerInvariant() -or
    $_.Name -match '\.(?:db|sqlite|sqlite3|cookies\.txt|cookies\.json)$'
  })
  if ($forbidden.Count -ne 0) {
    throw "Package contains private runtime data: $($forbidden.FullName -join ', ')"
  }
}

if ($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem) {
  throw 'The Windows x64 package must be built on 64-bit Windows.'
}
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
  throw 'Node.js 22.13+ or 24.x is required to build the package.'
}
if (-not (Get-Command corepack -ErrorAction SilentlyContinue)) {
  throw 'Corepack is required to build the package.'
}

$nodeVersionText = (& node.exe --version).Trim()
if ($nodeVersionText -notmatch '^v(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)$') {
  throw "Unable to parse Node.js version: $nodeVersionText"
}
$nodeBuildVersion = [version]("{0}.{1}.{2}" -f $Matches.major, $Matches.minor, $Matches.patch)
if (($nodeBuildVersion.Major -ne 22 -and $nodeBuildVersion.Major -ne 24) -or
    ($nodeBuildVersion.Major -eq 22 -and $nodeBuildVersion -lt [version]'22.13.0')) {
  throw "Node.js 22.13+ (22.x) or 24.x is required; found $nodeBuildVersion."
}

New-Item -ItemType Directory -Path $artifactRoot -Force | Out-Null
New-Item -ItemType Directory -Path $cacheDirectory -Force | Out-Null
if ((Test-Path -LiteralPath $packageDirectory) -or (Test-Path -LiteralPath $zipPath)) {
  if (-not $Force) {
    throw "Package output already exists. Remove it or rerun with -Force: $packageDirectory"
  }
  if (Test-Path -LiteralPath $packageDirectory) { Remove-Item -LiteralPath $packageDirectory -Recurse -Force }
  if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
  if (Test-Path -LiteralPath $checksumPath) { Remove-Item -LiteralPath $checksumPath -Force }
}

New-Item -ItemType Directory -Path $temporaryRoot -Force | Out-Null
try {
  Push-Location $projectRoot
  try {
    if (-not $SkipBuild) {
      Write-Host 'Installing locked dependencies...'
      $installArgs = @('pnpm', 'install', '--frozen-lockfile', '--prefer-offline')
      if ($Offline) { $installArgs[-1] = '--offline' }
      Invoke-CheckedCommand -Command 'corepack' -Arguments $installArgs -FailureMessage 'Dependency installation failed'

      Write-Host 'Building server and web application...'
      Invoke-CheckedCommand -Command 'corepack' -Arguments @('pnpm', 'build') -FailureMessage 'Application build failed'
    }
    if (-not (Test-Path -LiteralPath 'server\dist\index.js') -or
        -not (Test-Path -LiteralPath 'web\dist\index.html')) {
      throw 'Build output is missing. Run without -SkipBuild first.'
    }
    Invoke-CheckedCommand -Command 'node' -Arguments @('scripts\generate-third-party-licenses.mjs', $generatedLicenses) -FailureMessage 'License generation failed'
    $storePath = (& corepack pnpm store path).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $storePath) { throw 'Unable to resolve the pnpm store path.' }
  } finally {
    Pop-Location
  }

  Write-Host 'Installing production dependencies into a flat staging layout...'
  New-Item -ItemType Directory -Path (Join-Path $dependencyWorkspace 'server') -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $dependencyWorkspace 'web') -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $projectRoot 'package.json') -Destination $dependencyWorkspace
  Copy-Item -LiteralPath (Join-Path $projectRoot 'pnpm-lock.yaml') -Destination $dependencyWorkspace
  Copy-Item -LiteralPath (Join-Path $projectRoot 'pnpm-workspace.yaml') -Destination $dependencyWorkspace
  Copy-Item -LiteralPath (Join-Path $projectRoot 'server\package.json') -Destination (Join-Path $dependencyWorkspace 'server')
  Copy-Item -LiteralPath (Join-Path $projectRoot 'web\package.json') -Destination (Join-Path $dependencyWorkspace 'web')
  Push-Location $dependencyWorkspace
  try {
    $productionInstallArgs = @(
      'pnpm', 'install', '--prod', '--frozen-lockfile', '--ignore-scripts',
      '--config.node-linker=hoisted', '--store-dir', $storePath,
      $(if ($Offline) { '--offline' } else { '--prefer-offline' })
    )
    Invoke-CheckedCommand -Command 'corepack' -Arguments $productionInstallArgs -FailureMessage 'Production dependency installation failed'
  } finally {
    Pop-Location
  }

  New-Item -ItemType Directory -Path $packageDirectory -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $packageDirectory 'server\dist') -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $packageDirectory 'web\dist') -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $packageDirectory 'runtime') -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $packageDirectory 'bin') -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $packageDirectory 'licenses') -Force | Out-Null

  Copy-Item -Path (Join-Path $projectRoot 'server\dist\*') -Destination (Join-Path $packageDirectory 'server\dist') -Recurse
  Copy-Item -Path (Join-Path $projectRoot 'web\dist\*') -Destination (Join-Path $packageDirectory 'web\dist') -Recurse
  Copy-Item -LiteralPath (Join-Path $dependencyWorkspace 'node_modules') -Destination $packageDirectory -Recurse
  Copy-Item -LiteralPath (Join-Path $projectRoot 'package.json') -Destination $packageDirectory
  Copy-Item -LiteralPath (Join-Path $projectRoot 'server\package.json') -Destination (Join-Path $packageDirectory 'server')
  Copy-Item -LiteralPath (Join-Path $projectRoot '.env.example') -Destination $packageDirectory
  Copy-Item -LiteralPath (Join-Path $projectRoot 'LICENSE') -Destination $packageDirectory
  Copy-Item -LiteralPath (Join-Path $projectRoot 'THIRD_PARTY_NOTICES.md') -Destination $packageDirectory
  Copy-Item -LiteralPath $generatedLicenses -Destination (Join-Path $packageDirectory 'THIRD_PARTY_LICENSES.txt')

  Write-Host "Adding verified Node.js $nodeVersion runtime..."
  $nodeArchive = Join-Path $cacheDirectory $nodeArchiveName
  Get-VerifiedDownload -Url $nodeArchiveUrl -Destination $nodeArchive -Sha256 $nodeArchiveSha256
  Expand-Archive -LiteralPath $nodeArchive -DestinationPath $nodeExtractDirectory
  $nodeDistribution = Join-Path $nodeExtractDirectory "node-v$nodeVersion-win-x64"
  Copy-Item -LiteralPath (Join-Path $nodeDistribution 'node.exe') -Destination (Join-Path $packageDirectory 'runtime\node.exe')
  New-Item -ItemType Directory -Path (Join-Path $packageDirectory 'licenses\node') -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $nodeDistribution 'LICENSE') -Destination (Join-Path $packageDirectory 'licenses\node\LICENSE')
  if (Test-Path -LiteralPath (Join-Path $nodeDistribution 'README.md')) {
    Copy-Item -LiteralPath (Join-Path $nodeDistribution 'README.md') -Destination (Join-Path $packageDirectory 'licenses\node\README.md')
  }

  if (-not $SkipMediaTools) {
    $resolvedYtdlp = if ($YtdlpPath) { [IO.Path]::GetFullPath($YtdlpPath) } else { Join-Path $cacheDirectory "yt-dlp-$ytdlpVersion.exe" }
    if (-not $YtdlpPath) {
      Get-VerifiedDownload -Url $ytdlpUrl -Destination $resolvedYtdlp -Sha256 $ytdlpSha256
    }
    if (-not (Test-Path -LiteralPath $resolvedYtdlp -PathType Leaf) -or (Get-Item -LiteralPath $resolvedYtdlp).Length -lt 5MB) {
      throw 'YtdlpPath must point to the official standalone yt-dlp.exe, not a Python console launcher.'
    }
    Copy-Item -LiteralPath $resolvedYtdlp -Destination (Join-Path $packageDirectory 'bin\yt-dlp.exe')
    Copy-Item -LiteralPath (Join-Path $projectRoot 'packaging\licenses\yt-dlp-LICENSE') -Destination (Join-Path $packageDirectory 'licenses\yt-dlp-LICENSE')

    $resolvedFfmpegDirectory = Resolve-FfmpegBinDirectory -ExplicitDirectory $FfmpegDirectory
    foreach ($executableName in @('ffmpeg.exe', 'ffprobe.exe')) {
      Copy-Item -LiteralPath (Join-Path $resolvedFfmpegDirectory $executableName) -Destination (Join-Path $packageDirectory 'bin')
    }
    Get-ChildItem -LiteralPath $resolvedFfmpegDirectory -Filter '*.dll' -File -ErrorAction SilentlyContinue |
      Copy-Item -Destination (Join-Path $packageDirectory 'bin')
    Copy-FfmpegNotices -BinDirectory $resolvedFfmpegDirectory -Destination (Join-Path $packageDirectory 'licenses\ffmpeg')
  }

  Write-Host 'Compiling the Windows launcher...'
  $assemblyInfo = Join-Path $temporaryRoot 'AssemblyInfo.cs'
  $numericVersion = if ($version -match '^(\d+)\.(\d+)\.(\d+)') { "$($Matches[1]).$($Matches[2]).$($Matches[3]).0" } else { '1.1.0.0' }
  @(
    'using System.Reflection;',
    '[assembly: AssemblyTitle("Video Download Manager")]',
    '[assembly: AssemblyProduct("Video Download Manager")]',
    '[assembly: AssemblyCompany("Video Download Manager contributors")]',
    '[assembly: AssemblyCopyright("Copyright (c) Video Download Manager contributors")]',
    ('[assembly: AssemblyVersion("{0}")]' -f $numericVersion),
    ('[assembly: AssemblyFileVersion("{0}")]' -f $numericVersion)
  ) | Set-Content -LiteralPath $assemblyInfo -Encoding utf8
  $launcherOutput = Join-Path $packageDirectory 'VideoDownloadManager.exe'
  Invoke-CheckedCommand -Command (Resolve-Csc) -Arguments @(
    '/nologo', '/target:winexe', '/optimize+', '/platform:x64', '/codepage:65001',
    "/out:$launcherOutput",
    '/reference:System.dll', '/reference:System.Core.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
    (Join-Path $projectRoot 'packaging\windows\VideoDownloadManagerLauncher.cs'),
    $assemblyInfo
  ) -FailureMessage 'Windows launcher compilation failed'

  $versionLines = @(
    "Video Download Manager $version",
    "Node.js $nodeVersion",
    $(if ($SkipMediaTools) { 'Media tools not bundled' } else {
      "yt-dlp $(& (Join-Path $packageDirectory 'bin\yt-dlp.exe') --version | Select-Object -First 1)"
    })
  )
  if (-not $SkipMediaTools) {
    $versionLines += (& (Join-Path $packageDirectory 'bin\ffmpeg.exe') -version | Select-Object -First 1)
  }
  $versionLines | Set-Content -LiteralPath (Join-Path $packageDirectory 'VERSIONS.txt') -Encoding utf8

  @(
    'Video Download Manager - Windows x64 portable package',
    '',
    $(if ($SkipMediaTools) { 'For real downloads, install yt-dlp, ffmpeg and ffprobe on PATH before starting this app.' }),
    '1. Double-click VideoDownloadManager.exe.',
    '2. The browser opens after the local service is ready.',
    '3. Use the tray icon to reopen the page, open downloads, view logs, or exit.',
    '',
    'User configuration, database, and logs:',
    '  %LOCALAPPDATA%\VideoDownloadManager',
    'Default downloads: the VideoDownloadManager subdirectory of the Windows Downloads known folder.',
    '',
    'Chrome or Edge must be installed for interactive Instagram/Douyin login and Douyin web extraction.',
    'This unsigned launcher may trigger Windows SmartScreen until a signed public release is available.'
  ) | Set-Content -LiteralPath (Join-Path $packageDirectory 'README-WINDOWS.txt') -Encoding utf8

  Assert-PackageContents -Root $packageDirectory

  Write-Host 'Creating portable ZIP...'
  $archiveCreated = $false
  for ($attempt = 1; $attempt -le 4; $attempt++) {
    try {
      Compress-Archive -LiteralPath $packageDirectory -DestinationPath $zipPath -CompressionLevel Optimal
      $archiveCreated = $true
      break
    } catch {
      if ($attempt -ge 4 -or $_.Exception.Message -notmatch '(?i)being used by another process|sharing violation|access is denied') {
        throw
      }
      if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
      Write-Warning "A packaged runtime file is temporarily locked; retrying ZIP creation ($attempt/3)."
      Start-Sleep -Seconds (2 * $attempt)
    }
  }
  if (-not $archiveCreated) { throw 'Portable ZIP creation failed after retrying temporary file locks.' }

  if (-not $SkipSmokeTest) {
    Write-Host 'Testing the extracted ZIP from a path containing spaces and Unicode...'
    $smokeExtractRoot = Join-Path $temporaryRoot 'VDM Package 测试'
    $smokeRoot = Join-Path $smokeExtractRoot $packageName
    $smokeData = Join-Path $temporaryRoot 'VDM Data 测试'
    Expand-Archive -LiteralPath $zipPath -DestinationPath $smokeExtractRoot
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $smokePort = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
    $listener.Stop()
    $smokeInfo = New-Object Diagnostics.ProcessStartInfo
    $smokeInfo.FileName = Join-Path $smokeRoot 'VideoDownloadManager.exe'
    $smokeInfo.Arguments = '--smoke-test --data-dir "' + $smokeData + '" --port ' + $smokePort
    $smokeInfo.UseShellExecute = $false
    $smokeInfo.CreateNoWindow = $true
    $smokeProcess = [Diagnostics.Process]::Start($smokeInfo)
    $smokeProcess.WaitForExit()
    if ($smokeProcess.ExitCode -ne 0) {
      $smokeLog = Join-Path $smokeData 'logs\server.log'
      $details = if (Test-Path -LiteralPath $smokeLog) { Get-Content -LiteralPath $smokeLog -Raw } else { 'No smoke-test log was created.' }
      throw "Extracted package smoke test failed with exit code $($smokeProcess.ExitCode).`n$details"
    }
    if (-not (Test-Path -LiteralPath (Join-Path $smokeData 'data\vdm.db') -PathType Leaf)) {
      throw 'Extracted package smoke test did not create its isolated database.'
    }
  }

  $zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  "$zipHash  $([IO.Path]::GetFileName($zipPath))" | Set-Content -LiteralPath $checksumPath -Encoding ascii

  Write-Host ''
  Write-Host 'Windows package created successfully:' -ForegroundColor Green
  Write-Host "  Launcher: $packageDirectory\VideoDownloadManager.exe"
  Write-Host "  ZIP:      $zipPath"
  Write-Host "  SHA-256:  $zipHash"
} finally {
  if (Test-Path -LiteralPath $temporaryRoot) {
    $dir = Get-Item -LiteralPath $temporaryRoot -Force
    $parent = (Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName.TrimEnd('\')
    if ($dir.Parent.FullName -ne $parent -or $dir.Name -notmatch '^vdm-windows-package-[a-f0-9]{32}$' -or
        ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw "Unexpected temporary build directory: $temporaryRoot"
    }
    Remove-Item -LiteralPath $dir.FullName -Recurse -Force -ErrorAction SilentlyContinue
  }
}
