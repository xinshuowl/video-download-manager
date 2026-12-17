@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Video Download Manager
set "VDM_EXIT_CODE=1"
set "VDM_PAUSE_ON_EXIT="
if "%~1"=="" set "VDM_PAUSE_ON_EXIT=1"

pushd "%~dp0"
if errorlevel 1 (
  echo Unable to open the application directory.
  goto :finish
)

if not exist "start.ps1" (
  echo Missing start.ps1. Keep this launcher in the project directory.
  goto :restore
)

if not exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" (
  echo Windows PowerShell was not found.
  goto :restore
)

echo Starting Video Download Manager...
echo The application URL will appear after startup. Press Ctrl+C to stop.
echo.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
set "VDM_EXIT_CODE=%ERRORLEVEL%"

:restore
popd

:finish
if not "%VDM_EXIT_CODE%"=="0" (
  echo.
  echo Startup failed. Exit code: %VDM_EXIT_CODE%
  echo Review the error messages above before retrying.
)
if defined VDM_PAUSE_ON_EXIT (
  echo.
  echo Press any key to close this window.
  pause >nul
)
endlocal & exit /b %VDM_EXIT_CODE%
