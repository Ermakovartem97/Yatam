@echo off
setlocal
cd /d "%~dp0"
call build.cmd
if errorlevel 1 (
  echo Cannot build Yatam Connect. Check .NET Framework 4.8 and folder permissions.
  pause
  exit /b 1
)
start "" "YatamConnectSetup.exe"
