@echo off
cd /d "%~dp0"
python poe2_overlay.py
if errorlevel 1 pause
