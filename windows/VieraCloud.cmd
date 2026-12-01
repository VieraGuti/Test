@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -STA -ExecutionPolicy RemoteSigned -File "%~dp0VieraCloud.ps1"
if errorlevel 1 pause
