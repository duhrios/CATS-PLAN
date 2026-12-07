$ErrorActionPreference = "Stop"
$registryPaths = @(
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.controlecarrinhos.alerts",
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.controlecarrinhos.alerts"
)

foreach ($registryPath in $registryPaths) {
    if (Test-Path -LiteralPath $registryPath) {
        Remove-Item -LiteralPath $registryPath -Force
    }
}

$installDirectory = Join-Path $env:LOCALAPPDATA "ControleCarrinhos\NativeHost"
foreach ($fileName in @("NativeMessagingHost.exe", "com.controlecarrinhos.alerts.json")) {
    $filePath = Join-Path $installDirectory $fileName
    if (Test-Path -LiteralPath $filePath) {
        Remove-Item -LiteralPath $filePath -Force
    }
}
if (Test-Path -LiteralPath $installDirectory) {
    Get-ChildItem -LiteralPath $installDirectory -Filter "NativeMessagingHost-*.exe" -File |
        Remove-Item -Force
    $remainingFiles = Get-ChildItem -LiteralPath $installDirectory -Force |
        Select-Object -First 1
    if (-not $remainingFiles) {
        Remove-Item -LiteralPath $installDirectory -Force
    }
}

Write-Output "Host nativo removido desta conta do Windows."
