# Avvia Connsole con un client Citrix simulato, senza toccare quello installato.
# Uso:  powershell -ExecutionPolicy Bypass -File scripts\citrix-sim\start.ps1 [-Connsole percorso\Connsole.exe]
param([string]$Connsole)
$ErrorActionPreference = 'Stop'

$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
if (-not $Connsole) {
    $Connsole = Get-ChildItem (Join-Path $root 'dist-win') -Filter 'Connsole-v*.exe' |
        Sort-Object { [version]($_.BaseName -replace '^Connsole-v', '') } | Select-Object -Last 1 -ExpandProperty FullName
}
$target = Join-Path $env:TEMP 'ConnsoleCitrixSim'
New-Item -ItemType Directory -Force $target | Out-Null

$compiler = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$launcher = Join-Path $target 'wfcrun32.exe'
& $compiler /nologo /target:winexe "/out:$launcher" /r:System.Windows.Forms.dll /r:System.Drawing.dll (Join-Path $PSScriptRoot 'CitrixSim.cs')
if ($LASTEXITCODE -ne 0) { throw 'Compilazione del simulatore non riuscita' }
Copy-Item $launcher (Join-Path $target 'wfica32.exe') -Force
Copy-Item $launcher (Join-Path $target 'Citrix.DesktopViewer.App.exe') -Force

$env:CONNSOLE_CITRIX_DIR = $target
Start-Process $Connsole
Write-Host "Connsole avviato con il simulatore. In una scheda Citrix apri: $(Join-Path $PSScriptRoot 'prova.ica')"
