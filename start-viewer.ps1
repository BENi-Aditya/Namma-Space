$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir
$PyCmd = if ($env:NAMMA_PYTHON) { $env:NAMMA_PYTHON } else { "python" }
& $PyCmd scripts\serve_viewer.py $args
