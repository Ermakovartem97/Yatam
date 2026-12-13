@echo off
cd /d "%~dp0"
"%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /optimize+ /out:YatamConnect.exe /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll Windows.cs Startup.cs
if errorlevel 1 (
  if not defined CI pause
  exit /b 1
)
"%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /optimize+ /out:YatamConnectSetup.exe /resource:YatamConnect.exe,Client Setup.cs Startup.cs
if errorlevel 1 exit /b 1
if not exist YatamConnectSetup.exe exit /b 1
