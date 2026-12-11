$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$homeDir = Join-Path $here "runtime"
$venv = Join-Path $here ".venv"
$python = Join-Path $venv "Scripts\python.exe"
if (-not $env:OPENAI_API_KEY) {
  Write-Error "OPENAI_API_KEY is not set in this process. DeepTutor will not start."
}

New-Item -ItemType Directory -Force -Path $homeDir | Out-Null
if (-not (Test-Path $python)) {
  py -3 -m venv $venv
  & $python -m pip install --upgrade pip
  & $python -m pip install "deeptutor[server,partners,knowledge,parse-markitdown]==1.7.6"
}

$env:DEEPTUTOR_HOME = $homeDir
& $python -m deeptutor init --non-interactive --home $homeDir
& $python -m deeptutor config apply (Join-Path $here "setup.json") --home $homeDir
& $python -m deeptutor serve --host 127.0.0.1 --port 8001
