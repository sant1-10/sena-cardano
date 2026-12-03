@echo off
cd /d "%~dp0web"
echo Instalando y compilando la web, espera...
call npm.cmd install > ..\resultado-web.txt 2>&1
call npm.cmd run build >> ..\resultado-web.txt 2>&1
echo FIN >> ..\resultado-web.txt
