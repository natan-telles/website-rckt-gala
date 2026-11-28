@echo off
REM Rocket Gala 26' - sobe o site em modo desenvolvimento (http://localhost:3000)
cd /d "%~dp0"
title Rocket Gala - servidor de desenvolvimento

echo Conferindo dependencias (rapido quando ja esta tudo instalado)...
call npm install
if errorlevel 1 (
  echo.
  echo Falha no npm install. Confira se o Node.js esta instalado.
  pause
  exit /b 1
)

if not exist .env.local (
  echo.
  echo Aviso: .env.local nao existe. O site abre em modo demonstracao (sem Supabase/Pix).
  echo Copie .env.example para .env.local e preencha as chaves quando quiser testar de verdade.
  echo.
)

start "" http://localhost:3000
call npm run dev
pause
