@echo off
REM BRIDGE - publica o app na sua conta gratuita da Cloudflare (precisa do Node.js: nodejs.org)
cd /d %~dp0
chcp 65001 >nul
where node >nul 2>nul || (echo Instale o Node.js LTS em https://nodejs.org e rode este arquivo de novo. & pause & exit /b 1)
node configurar.mjs
pause
