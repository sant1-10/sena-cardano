@echo off
cd /d "%~dp0web"
echo Abriendo la web en el navegador. No cierres esta ventana mientras la uses.
call npm.cmd run dev -- --open
