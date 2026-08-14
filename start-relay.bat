@echo off
chcp 65001 >nul
cd /d "%~dp0"

:: ---- Find node (PATH first, then portable install) ----
set "NODE_EXE="
where node >nul 2>nul
if %ERRORLEVEL%==0 (
  set "NODE_EXE=node"
  goto :have_node
)
set "NODE_PORTABLE=%LOCALAPPDATA%\RelayTally\tools\node\node.exe"
if exist "%NODE_PORTABLE%" (
  set "NODE_EXE=%NODE_PORTABLE%"
  goto :have_node
)
echo [RelayTally] Node not found on this machine.
set /p "CHOICE=Download and install portable node v22.22.2? (Y/N): "
if /i not "%CHOICE%"=="Y" goto :abort_no_install
call :install_node
if not exist "%NODE_PORTABLE%" goto :abort_install_failed
set "NODE_EXE=%NODE_PORTABLE%"

:have_node
echo Starting RelayTally on port 22122 ...
:: Window title fixed so duplicate launches can focus the existing window.
start "RelayTally - 22122" "%NODE_EXE%" relay.cjs
goto :eof

:abort_no_install
echo Cancelled. Please install node from https://nodejs.org and try again.
pause
exit /b 1

:abort_install_failed
echo Install failed. Please install node manually from https://nodejs.org.
pause
exit /b 1

:install_node
set "ND_VER=22.22.2"
set "ND_ZIP=%TEMP%\relaytally-node-%ND_VER%.zip"
set "ND_URL=https://nodejs.org/dist/v%ND_VER%/node-v%ND_VER%-win-x64.zip"
set "ND_ROOT=%LOCALAPPDATA%\RelayTally\tools\node"
echo Downloading node v%ND_VER% ...
powershell -NoProfile -Command "Invoke-WebRequest -Uri '%ND_URL%' -OutFile '%ND_ZIP%'"
if not exist "%ND_ZIP%" (
  echo Download failed.
  exit /b 1
)
powershell -NoProfile -Command "Expand-Archive -Path '%ND_ZIP%' -DestinationPath '%ND_ROOT%' -Force"
if not exist "%ND_ROOT%\node-v%ND_VER%-win-x64\node.exe" (
  echo Extract failed.
  exit /b 1
)
move /Y "%ND_ROOT%\node-v%ND_VER%-win-x64\node.exe" "%ND_ROOT%\node.exe" >nul
rmdir /S /Q "%ND_ROOT%\node-v%ND_VER%-win-x64"
del /Q "%ND_ZIP%" >nul
echo Node installed at %ND_ROOT%\node.exe
exit /b 0
