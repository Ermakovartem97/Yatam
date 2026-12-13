@echo off
cd /d "%~dp0"
"%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /optimize+ /out:YatamConnect.exe /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll Windows.cs
if errorlevel 1 (
  if not defined CI pause
  exit /b 1
)
