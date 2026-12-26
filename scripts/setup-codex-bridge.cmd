@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-codex-bridge.ps1" %*
if errorlevel 1 (pause & exit /b 1)
pause

