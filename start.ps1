[CmdletBinding()]
param(
  [switch]$SkipBuild,
  [switch]$CheckOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$minimumNodeVersion = [version]'22.13.0'
$maximumNodeVersionExclusive = [version]'25.0.0'

function Invoke-Pnpm {
  param(
    [Parameter(Mandatory = $true)]
    [string[]]$PnpmArguments,
    [Parameter(Mandatory = $true)]
    [string]$Action
  )

  & corepack pnpm @PnpmArguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Action failed with exit code $LASTEXITCODE."
  }
}

function Assert-ServerRuntimeDependencies {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ServerDirectory
  )

  $dependencyCheck = @'
const path = require('node:path');
const serverDirectory = process.argv[1];
const packageJson = require(path.join(serverDirectory, 'package.json'));
for (const dependency of Object.keys(packageJson.dependencies ?? {})) {
  require.resolve(dependency, { paths: [serverDirectory] });
}
'@

  & node -e $dependencyCheck $ServerDirectory
  if ($LASTEXITCODE -ne 0) {
    throw 'Server runtime dependencies are missing or unreadable. Run start.ps1 without -SkipBuild to repair them.'
  }
}

function Invoke-Doctor {
  & node (Join-Path $projectRoot 'scripts\doctor.mjs')
  if ($LASTEXITCODE -ne 0) {
    throw 'Runtime diagnostics failed. Resolve the FAIL items above and retry.'
  }
}

Push-Location $projectRoot
try {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js was not found. Install Node.js 22.13+ (22.x) or Node.js 24.x first.'
  }

  $nodeVersionText = (& node --version).Trim()
  if ($LASTEXITCODE -ne 0 -or $nodeVersionText -notmatch '^v(?<version>\d+\.\d+\.\d+)') {
    throw 'Unable to determine the installed Node.js version.'
  }
  $nodeVersion = [version]$Matches.version
  if ($nodeVersion -lt $minimumNodeVersion) {
    throw "Node.js 22.13+ (22.x) or Node.js 24.x is required; found $nodeVersion."
  }
  if ($nodeVersion -ge $maximumNodeVersionExclusive) {
    throw 'Node.js 25 or newer is not supported because Corepack is no longer bundled. Use Node.js 22 or 24 LTS.'
  }
  if ($nodeVersion.Major -ne 22 -and $nodeVersion.Major -ne 24) {
    throw "Node.js 22 or 24 LTS is required; found $nodeVersion."
  }

  $envFile = Join-Path $projectRoot '.env'
  if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
    $exampleEnv = Join-Path $projectRoot '.env.example'
    if (-not (Test-Path -LiteralPath $exampleEnv -PathType Leaf)) {
      throw '.env.example is missing.'
    }
    Copy-Item -LiteralPath $exampleEnv -Destination $envFile
    Write-Host 'Created .env from .env.example. Review it before remote deployment.' -ForegroundColor Yellow
  }

  $serverEntry = Join-Path $projectRoot 'server\dist\index.js'
  $webEntry = Join-Path $projectRoot 'web\dist\index.html'
  if ($SkipBuild) {
    if (-not (Test-Path -LiteralPath $serverEntry -PathType Leaf) -or
        -not (Test-Path -LiteralPath $webEntry -PathType Leaf)) {
      throw 'Build output is missing. Run start.ps1 without -SkipBuild first.'
    }
    Assert-ServerRuntimeDependencies -ServerDirectory (Join-Path $projectRoot 'server')
  } else {
    if (-not (Get-Command corepack -ErrorAction SilentlyContinue)) {
      throw 'Corepack was not found. Install a Node.js distribution that includes Corepack.'
    }
    & corepack pnpm --version | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw 'pnpm is unavailable through Corepack.'
    }

    Write-Host 'Synchronizing dependencies...'
    Invoke-Pnpm -PnpmArguments @('install', '--frozen-lockfile', '--prefer-offline') -Action 'Dependency installation'

    Write-Host 'Building the application...'
    Invoke-Pnpm -PnpmArguments @('--filter', '@vdm/server', 'build') -Action 'Server build'
    Invoke-Pnpm -PnpmArguments @('--filter', '@vdm/web', 'build') -Action 'Web build'
    Assert-ServerRuntimeDependencies -ServerDirectory (Join-Path $projectRoot 'server')
  }

  Invoke-Doctor

  if ($CheckOnly) {
    Write-Host 'Startup preflight completed successfully.' -ForegroundColor Green
    return
  }

  Write-Host ''
  Write-Host 'Starting Video Download Manager. Use the URL printed below; press Ctrl+C to stop.' -ForegroundColor Green
  & node $serverEntry
  if ($LASTEXITCODE -ne 0) {
    throw "Server exited with code $LASTEXITCODE."
  }
} catch {
  Write-Host ''
  Write-Host ("Startup failed: {0}" -f $_.Exception.Message) -ForegroundColor Red
  exit 1
} finally {
  Pop-Location
}
