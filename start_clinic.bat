@echo off
cd /d %~dp0
set NODE_ENV=production
set PORT=3000
node app.js
pause
