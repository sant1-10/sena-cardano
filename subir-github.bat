@echo off
cd /d "%~dp0"
echo Subiendo el proyecto a GitHub...
git remote remove origin 2>nul
git remote add origin https://github.com/sant1-10/sena-cardano.git
git branch -M main
git push -u origin main > resultado-github.txt 2>&1
echo FIN >> resultado-github.txt
type resultado-github.txt
pause
