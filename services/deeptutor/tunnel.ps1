$ErrorActionPreference = "Stop"
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://127.0.0.1:8001 --no-autoupdate --protocol http2
