param(
    [Parameter(Mandatory = $false)]
    [string]$OutputPath = (Join-Path $PSScriptRoot "build\NativeMessagingHost.exe")
)

$ErrorActionPreference = "Stop"
$sourcePath = Join-Path $PSScriptRoot "NativeMessagingHost.cs"
$compilerPath = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path -LiteralPath $sourcePath)) {
    throw "Fonte do host nativo não encontrada: $sourcePath"
}
if (-not (Test-Path -LiteralPath $compilerPath)) {
    throw "Compilador C# do .NET Framework não encontrado: $compilerPath"
}

$outputDirectory = Split-Path -Parent $OutputPath
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
& $compilerPath /nologo /target:exe "/out:$OutputPath" `
    /reference:System.Windows.Forms.dll `
    /reference:System.Drawing.dll `
    /reference:System.Web.Extensions.dll `
    $sourcePath

if ($LASTEXITCODE -ne 0) {
    throw "Falha ao compilar o host nativo (código $LASTEXITCODE)."
}

Write-Output "Host compilado: $OutputPath"
