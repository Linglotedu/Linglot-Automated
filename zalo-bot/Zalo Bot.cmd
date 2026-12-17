@echo off
title Zalo Bot
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and try again. & pause & exit /b 1)
if not exist "node_modules\zca-js" (echo Installing libraries... & call npm install --no-fund --no-audit)
if not exist "keys.env" copy "keys.env.example" "keys.env" >nul
node bot.mjs
echo.
echo The bot has stopped.
pause
