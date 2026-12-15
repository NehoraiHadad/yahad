#Requires -RunAsAdministrator
# Run after a native installation or upgrade, under the Docker Desktop user.
$ErrorActionPreference = 'Stop'
$state = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'Yahad.FirstInstall'
$path = Join-Path $state 'Secrets\waha.keys'
if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw 'WAHA has not been provisioned for this installation. Install the 0.7.0 update first.'
}
$keys = [IO.File]::ReadAllText($path)
if ($keys -cnotmatch '\A[0-9A-F]{64}\z') { throw 'Invalid WAHA configuration.' }
$compose = Join-Path $PSScriptRoot '..\deploy\waha.compose.yaml'
$previous = $env:WAHA_API_KEY
try {
    $env:WAHA_API_KEY = $keys
    docker compose -f $compose up -d
    if ($LASTEXITCODE -ne 0) { throw 'WAHA could not start. Check Docker Desktop in Linux container mode.' }
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        try {
            $version = Invoke-RestMethod -Uri 'http://127.0.0.1:3100/api/server/version' -Headers @{'X-Api-Key'=$env:WAHA_API_KEY} -TimeoutSec 3 -MaximumRedirection 0
        } catch {
            Start-Sleep -Seconds 2
            continue
        }
        if ($version.engine -ne 'GOWS' -or $version.version -ne '2026.11.1') { throw 'Unexpected WAHA engine or version.' }
        Write-Output 'WAHA GOWS is ready. Open the parent screen in Yahad to link the phone.'
        return
    }
    throw 'WAHA did not become ready. Check the installation and local port 3100.'
} finally {
    $env:WAHA_API_KEY = $previous
    Remove-Variable keys
}
