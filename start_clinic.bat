@echo off
cd /d %~dp0
set NODE_ENV=production
set PORT=3000
if exist .env (
  node --env-file=.env app.js
) else (
  node app.js
)
pause
