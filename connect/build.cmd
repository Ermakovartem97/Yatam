@echo off
setlocal
cd /d "%~dp0"
set "compiler=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if /i "%~1"=="setup" goto setup
"%compiler%" /nologo /target:winexe /codepage:65001 /optimize+ /out:YatamConnect.exe /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll Windows.cs Startup.cs
if errorlevel 1 exit /b 1
if /i "%~1"=="client" exit /b 0
:setup
"%compiler%" /nologo /target:winexe /codepage:65001 /optimize+ /out:YatamConnectSetup.exe /resource:YatamConnect.exe,Client Setup.cs Startup.cs
if errorlevel 1 exit /b 1
if not exist YatamConnectSetup.exe exit /b 1
exit /b 0
