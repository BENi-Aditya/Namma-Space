@echo off
setlocal
cd /d "%~dp0"
if defined NAMMA_PYTHON (
    set "PY_CMD=%NAMMA_PYTHON%"
) else (
    set "PY_CMD=python"
)
"%PY_CMD%" scripts\admin_server.py %*
