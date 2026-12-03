@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem ---------------------------------------------------------------
rem  PARTICLE FLOWER - Windows one-click launcher
rem  Uses the portable Node.js in ..\tools\node (no system install)
rem ---------------------------------------------------------------

set "NODE_DIR=%~dp0..\tools\node"

if not exist "%NODE_DIR%\node.exe" (
  echo.
  echo  [ERROR] Portable Node.js not found:
  echo          %NODE_DIR%
  echo.
  echo  Install Node.js LTS from https://nodejs.org and set NODE_DIR,
  echo  or ask the developer to restore the portable runtime.
  echo.
  pause
  exit /b 1
)

set "PATH=%NODE_DIR%;%PATH%"

if not exist "node_modules" (
  echo.
  echo  [1/2] Installing dependencies, this may take a minute...
  call "%NODE_DIR%\npm.cmd" install --no-fund --no-audit
  if errorlevel 1 (
    echo.
    echo  [ERROR] npm install failed. Check your network or proxy.
    pause
    exit /b 1
  )
)

echo.
echo  [2/2] Starting PARTICLE FLOWER
echo        Open in browser :  http://localhost:5173
echo        Phone on same Wi-Fi : http://^<your-IPv4^>:5173
echo        Stop server : Ctrl + C
echo.

call "%NODE_DIR%\npm.cmd" run dev
pause