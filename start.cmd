@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto :use_bundled

set "NODE_EXE=node"
goto :run

:use_bundled
set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%NODE_EXE%" (
  echo.
  echo  Node.js 20+ was not found.
  echo  Install Node.js, or run: node server\index.js
  echo.
  pause
  exit /b 1
)

:run
echo.
echo  Starting Gomoku L3 server...
echo  Open http://localhost:8080 once it is ready.
echo.
"%NODE_EXE%" server\index.js
pause
