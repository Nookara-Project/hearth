# Hearth Cloud installer for Windows:  irm https://cdn.nookara.cc/hearth/cloud/install.ps1 | iex
$ErrorActionPreference = 'Stop'
$base = if ($env:HEARTH_CDN) { $env:HEARTH_CDN } else { 'https://cdn.nookara.cc/hearth/cloud' }
function Fail($m) { Write-Host "Hearth Cloud: $m" -ForegroundColor Red; exit 1 }

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail 'needs Node.js 22 or newer: https://nodejs.org  (or: winget install OpenJS.NodeJS.LTS)' }
$major = [int](& node -p "process.versions.node.split('.')[0]")
if ($major -lt 22) { Fail "needs Node.js 22 or newer (this PC has $(& node -v))" }

$meta = Invoke-RestMethod "$base/latest.json"
$app = if ($env:HEARTH_APP) { $env:HEARTH_APP } else { Join-Path $env:LOCALAPPDATA 'Hearth Cloud\app' }
$tmp = Join-Path $env:TEMP ("hearth-" + [guid]::NewGuid())
New-Item -ItemType Directory -Force $tmp | Out-Null
try {
  Write-Host "Downloading Hearth Cloud $($meta.version)..."
  $tgz = Join-Path $tmp 'h.tgz'
  Invoke-WebRequest "$base/$($meta.file)" -OutFile $tgz -UseBasicParsing
  if ((Get-FileHash $tgz -Algorithm SHA256).Hash.ToLower() -ne $meta.sha256) { Fail "the download didn't match its checksum; try again" }
  tar -xzf $tgz -C $tmp
  $src = Join-Path $tmp 'hearth-cloud'
  Write-Host 'Installing its packages...'
  Push-Location $src; & npm install --omit=dev --omit=optional --no-audit --no-fund --loglevel=error; $ok = $?; Pop-Location
  if (-not $ok) { Fail 'npm install failed' }
  New-Item -ItemType Directory -Force (Split-Path $app) | Out-Null
  if (Test-Path $app) { Remove-Item -Recurse -Force $app }
  Move-Item $src $app
  $bin = Join-Path $env:LOCALAPPDATA 'Hearth Cloud\bin'
  New-Item -ItemType Directory -Force $bin | Out-Null
  Set-Content -Encoding ascii (Join-Path $bin 'hearth.cmd') "@echo off`r`nnode `"$app\cli\hearth.mjs`" %*"
  $path = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (($path -split ';') -notcontains $bin) { [Environment]::SetEnvironmentVariable('Path', "$path;$bin", 'User'); $env:Path += ";$bin" }
  Write-Host ''
  Write-Host "Hearth Cloud $($meta.version) is installed. Open a new terminal, then:" -ForegroundColor Green
  Write-Host '  hearth login            sign in with Nookara (enter a code at nookara.cc/device)'
  Write-Host '  hearth auth claude      sign in Claude Code (or: hearth key set anthropic)'
  Write-Host '  hearth service install  run it in the background when you log in'
} finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
