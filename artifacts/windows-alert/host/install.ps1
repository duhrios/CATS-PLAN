param(
    [Parameter(Mandatory = $true)]
    [string]$ExtensionId
)

$ErrorActionPreference = "Stop"
if ($ExtensionId -notmatch "^[a-p]{32}$") {
    throw "ID inválido. Informe o ID de 32 letras exibido em chrome://extensions."
}

$installDirectory = Join-Path $env:LOCALAPPDATA "ControleCarrinhos\NativeHost"
$sourcePath = Join-Path $PSScriptRoot "NativeMessagingHost.cs"
$sourceHash = (Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash.Substring(0, 12).ToLowerInvariant()
$hostPath = Join-Path $installDirectory "NativeMessagingHost-$sourceHash.exe"
$manifestPath = Join-Path $installDirectory "com.controlecarrinhos.alerts.json"
$buildScript = Join-Path $PSScriptRoot "build-host.ps1"

New-Item -ItemType Directory -Path $installDirectory -Force | Out-Null
if (-not (Test-Path -LiteralPath $hostPath)) {
    & $buildScript -OutputPath $hostPath
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $hostPath)) {
        throw "O host nativo não foi compilado."
    }
}

$manifest = [ordered]@{
    name = "com.controlecarrinhos.alerts"
    description = "Janela nativa de alertas do Controle de Carrinhos"
    path = $hostPath
    type = "stdio"
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
$manifestJson = $manifest | ConvertTo-Json -Depth 4
$utf8WithoutBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
[System.IO.File]::WriteAllText($manifestPath, $manifestJson, $utf8WithoutBom)

$registryPaths = @(
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.controlecarrinhos.alerts",
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.controlecarrinhos.alerts"
)
foreach ($registryPath in $registryPaths) {
    New-Item -Path $registryPath -Force | Out-Null
    Set-Item -Path $registryPath -Value $manifestPath
}

Write-Output "Host registrado para Chrome e Edge nesta conta do Windows."
