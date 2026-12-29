@echo off
setlocal
cd /d "%~dp0"
where py.exe >nul 2>&1
if errorlevel 1 goto python
py -3 -B swarm.py
goto done
:python
python -B swarm.py
:done
if errorlevel 1 (
  echo Check that Python 3.10 or newer is installed and the ZIP is extracted.
  pause
)
