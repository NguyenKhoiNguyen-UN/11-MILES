@echo off
setlocal
REM Flux Automatic Asset Compiler — Standalone Windows CMD Launcher
REM Project: 11 MILES - Web Edition (Flux Studio)
REM Usage example:
REM   flux-compiler.cmd scan --master "D:\11Miles_Masters" --json
REM   flux-compiler.cmd build --master "D:\11Miles_Masters" --out "D:\11Miles_Compiled" --cache "D:\11Miles_Cache" --memory-mb 512 --workers 1

set "SCRIPT_DIR=%~dp0"
set "REPO_ROOT=%SCRIPT_DIR%..\.."

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 20+ is required on PATH to run Flux Automatic Asset Compiler.
  exit /b 1
)

pushd "%REPO_ROOT%" >nul
call npx --no-install tsx "tools\flux-asset-compiler\cli.ts" %*
set "EXIT_CODE=%ERRORLEVEL%"
popd >nul

exit /b %EXIT_CODE%
