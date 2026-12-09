# Flux Automatic Asset Compiler — Standalone Windows PowerShell Launcher
# Project: 11 MILES - Web Edition (Flux Studio)
# Usage example:
#   .\tools\flux-asset-compiler\flux-compiler.ps1 scan --master "D:\11Miles_Masters"
#   .\tools\flux-asset-compiler\flux-compiler.ps1 build --master "D:\11Miles_Masters" --out "D:\11Miles_Compiled" --cache "D:\11Miles_Cache" --memory-mb 512 --workers 1

param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CompilerArgs
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js 20+ is required on PATH to run Flux Automatic Asset Compiler."
  exit 1
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Push-Location $RepoRoot
try {
  & npx --no-install tsx "tools/flux-asset-compiler/cli.ts" @CompilerArgs
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
