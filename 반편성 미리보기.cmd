@echo off
setlocal
pushd "%~dp0app" || exit /b 1
if not exist "dist\index.html" (
  call npm.cmd run build
  if errorlevel 1 goto failed
)
call npm.cmd run preview -- --host 127.0.0.1 --open
if errorlevel 1 goto failed
popd
exit /b 0
:failed
popd
pause
exit /b 1
