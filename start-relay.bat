@echo off
chcp 65001 >nul
cd /d "%~dp0"
title RelayTally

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
@echo Node not found.
@pause
@exit /b 1

:have_node
@echo [1/2] direct :22122 starting ...
start /b "" "%NODE_EXE%" relay.cjs --log

@echo [2/2] clash  :22124 starting ...
start /b "" "%NODE_EXE%" relay.cjs --port 22124 --clash http://127.0.0.1:7897 --no-web --log

ping -n 6 127.0.0.1 >nul
cls

@echo.
@echo  ==========================================================
@echo.
@echo   RelayTally
@echo.
@echo   Direct   127.0.0.1:22122  --^>  opencode.ai
@echo   Clash    127.0.0.1:22124  --^>  opencode.ai (via proxy)
@echo.
@echo   Web UI   http://127.0.0.1:22123/
@echo   Free     http://127.0.0.1:22123/free-models
@echo   Data     %LOCALAPPDATA%\RelayTally
@echo.
@echo  ==========================================================
@echo.
@echo   Close window = stop all    ^|    Scroll up for logs
@echo.
@pause