@echo off
cd /d "%~dp0"
echo Corriendo tests, espera...
just test > resultado-tests.txt 2>&1
echo.
echo Listo. Avisale a Claude que ya termino.
pause
