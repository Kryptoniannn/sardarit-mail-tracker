@echo off
setlocal
echo === Sardarit Mail Tracker Installer ===
echo.
set /p TARGET=Enter folder where you want to clone (default: %USERPROFILE%\Extensions): 
if "%TARGET%"=="" set TARGET=%USERPROFILE%\Extensions
if not exist "%TARGET%" mkdir "%TARGET%"
cd /d "%TARGET%"
where git >nul 2>nul
if errorlevel 1 (
  echo Git is not installed. Install Git first: https://git-scm.com/download/win
  pause
  exit /b 1
)
if exist "sardarit-mail-tracker\.git" (
  echo Repo already exists. Running update instead...
  cd /d "%TARGET%\sardarit-mail-tracker"
  git pull origin main
) else (
  git clone https://github.com/Kryptoniannn/sardarit-mail-tracker.git
)
echo.
echo Done. Load unpacked extension from:
echo   %TARGET%\sardarit-mail-tracker
echo Edge: edge://extensions ^> Developer mode ^> Load unpacked
pause