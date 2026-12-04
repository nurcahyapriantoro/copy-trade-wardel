$RootDir = Split-Path -Parent $PSScriptRoot
$LockFile = Join-Path $RootDir "data\watchdog.lock"
if (Test-Path $LockFile) {
  $p = Get-Content $LockFile -ErrorAction SilentlyContinue
  if ($p) { Stop-Process -Id ([int]$p) -Force -ErrorAction SilentlyContinue }
  Remove-Item $LockFile -Force -ErrorAction SilentlyContinue
}
Get-NetTCPConnection -LocalPort 3000,4001 -ErrorAction SilentlyContinue | ForEach-Object {
  Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
}
Write-Output "CopyTradeWardel stopped."
