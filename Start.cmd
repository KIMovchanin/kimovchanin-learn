@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if not exist learn.exe call Build.cmd
if not exist learn.exe (
  pause
  exit /b 1
)
"%~dp0learn.exe" %*
if errorlevel 1 pause
