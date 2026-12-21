@echo off
setlocal
cd /d "%~dp0"

if exist "dist\VoidCTRL.exe" (
  start "" "dist\VoidCTRL.exe"
  exit /b 0
)

where bun >nul 2>nul
if %errorlevel%==0 (
  bun run src/server.ts
  exit /b %errorlevel%
)

echo VoidCTRL needs the desktop build or Bun.
echo Install Bun from https://bun.sh, then run: bun install ^&^& bun run start
pause
exit /b 1
