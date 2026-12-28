@echo off
setlocal
cd /d "%~dp0\.."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0dev-profile.ps1" %*
set "rc=%errorlevel%"
if not "%rc%"=="0" (
  echo.
  echo dev-profile exited with code %rc%.
  echo %cmdcmdline% | findstr /i /c:"/c" >nul
  if errorlevel 1 pause
)
exit /b %rc%
