@echo off
rem Gets or renews the Tailscale certificate and points config.json at it, with the
rem copy of vigie that serve.bat runs. A running server loads the new certificate
rem on its next restart.
setlocal
cd /d "%~dp0"
if not exist "target\serve\vigie.exe" (
  echo target\serve\vigie.exe not found: run serve.bat once first
  exit /b 1
)
"target\serve\vigie.exe" tailscale
exit /b %ERRORLEVEL%
