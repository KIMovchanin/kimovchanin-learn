@echo off
setlocal
cd /d "%~dp0"
where.exe go >nul 2>&1
if errorlevel 1 (
  echo Install Go 1.26.2 or newer from https://go.dev/dl/
  exit /b 1
)
set "CGO_ENABLED=0"
go build -trimpath -ldflags="-s -w" -o learn.exe .
if errorlevel 1 exit /b 1
echo Built learn.exe
