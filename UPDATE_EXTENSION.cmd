@echo off
setlocal
cd /d "%~dp0"
echo === Sardarit Mail Tracker Updater ===
where git >nul 2>nul
if errorlevel 1 (
  echo Git is not installed. Install Git, then run this again.
  pause
  exit /b 1
)
git fetch origin
git reset --hard origin/main
if errorlevel 1 (
  echo.
  echo Update failed. Check internet/GitHub access.
  pause
  exit /b 1
)
echo.
echo Update complete.
echo Now reload the extension:
echo   Edge: edge://extensions ^> Sardarit Mail Tracker ^> Reload
echo   OpenCode: restart OpenCode or remove/re-add the extension folder.
pause
