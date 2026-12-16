@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if not exist learn.exe call Build.cmd
if not exist learn.exe (
  pause
  exit /b 1
)
if not exist "%~dp0data\admin.key" (
  "%~dp0learn.exe" -set-password
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
"%~dp0learn.exe" %*
if errorlevel 1 pause
