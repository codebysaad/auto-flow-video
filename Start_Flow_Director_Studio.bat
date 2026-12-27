@echo off
cd /d "%~dp0"
echo Starting Flow Director Studio on http://localhost:3456 ...
start /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3456"
npm start
pause
