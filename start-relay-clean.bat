@echo off
chcp 65001 >nul
cd /d "%~dp0"

:: ---- Force-restart: kill old process on 22122, then start fresh. ----
:: Find node (PATH first, then portable install).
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
echo Node not found. Please run start-relay.bat first to install it.
pause
exit /b 1

:have_node
echo Force-restarting RelayTally (clears anything on port 22122) ...
start "RelayTally - 22122" "%NODE_EXE%" relay.cjs --force
