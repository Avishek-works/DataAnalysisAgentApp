# Stop test server, wipe local DB + uploads, start fresh production server on :3124
Set-Location (Split-Path $PSScriptRoot -Parent | Split-Path -Parent)
Get-NetTCPConnection -LocalPort 3124 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
Start-Sleep 2
Remove-Item -Recurse -Force data, storage, server.log -ErrorAction SilentlyContinue
$env:NEXT_TELEMETRY_DISABLED = '1'
Start-Process cmd -ArgumentList '/c', 'npx next start -p 3124 > server.log 2>&1' -WindowStyle Hidden
for ($i = 0; $i -lt 30; $i++) { Start-Sleep 1; try { if ((Invoke-WebRequest http://localhost:3124/login -UseBasicParsing).StatusCode -eq 200) { break } } catch {} }
"server ready"
