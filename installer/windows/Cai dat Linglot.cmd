@echo off
rem Linglot installer: double-click this file. It asks Windows for administrator rights once,
rem then runs install.mjs with the Node that ships beside it. All messages come from install.mjs.
rem The elevated run starts in System32, so the folder it was started from is passed as --cwd (for --import-keys).
setlocal
chcp 65001 >nul
if not exist "%~dp0node\node.exe" (
  echo Hay giai nen ^(Extract All^) toan bo tep Linglot-CaiDat.zip roi bam dup lai "Cai dat Linglot.cmd".
  echo Please extract ^(Extract All^) the whole Linglot-CaiDat.zip first, then double-click "Cai dat Linglot.cmd" again.
  pause
  exit /b 1
)
rem fltmc only succeeds for an elevated administrator (exit code, no text to read).
fltmc >nul 2>&1
if not errorlevel 1 goto run
if "%~1"=="--elevated" goto refused
set "LINGLOT_SELF=%~f0"
set "LINGLOT_ARGS=%*"
set "LINGLOT_CWD=%CD%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $q = [char]34; $a = '--elevated --user-sid ' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value + ' --cwd ' + $q + $env:LINGLOT_CWD.TrimEnd([char]92) + [char]92 + '.' + $q + ' ' + $env:LINGLOT_ARGS; Start-Process -Verb RunAs -FilePath $env:LINGLOT_SELF -ArgumentList $a -ErrorAction Stop; exit 0 } catch { exit 1 }"
if errorlevel 1 goto refused
exit /b 0

:refused
"%~dp0node\node.exe" "%~dp0install.mjs" --elevation-refused
pause
exit /b 1

:run
"%~dp0node\node.exe" "%~dp0install.mjs" %*
set "LINGLOT_EXIT=%errorlevel%"
echo.
pause
exit /b %LINGLOT_EXIT%
