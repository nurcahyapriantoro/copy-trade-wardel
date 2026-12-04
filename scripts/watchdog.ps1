$ErrorActionPreference = "SilentlyContinue"

$RootDir = Split-Path -Parent $PSScriptRoot
$LogFile = Join-Path $RootDir "data\watchdog.log"
$LockFile = Join-Path $RootDir "data\watchdog.lock"
$NodeExe = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $NodeExe) { $NodeExe = "C:\Program Files\nodejs\node.exe" }

New-Item -ItemType Directory -Force -Path (Split-Path $LogFile) | Out-Null

function Write-Log($msg) {
  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  Add-Content -Path $LogFile -Value "[$ts] $msg" -Encoding UTF8
}

# Prevent duplicate watchdog instances
if (Test-Path $LockFile) {
  $oldPid = Get-Content $LockFile -ErrorAction SilentlyContinue
  if ($oldPid -and (Get-Process -Id ([int]$oldPid) -ErrorAction SilentlyContinue)) {
    Write-Log "Watchdog already running (PID $oldPid). Exiting duplicate."
    exit 0
  }
}
Set-Content -Path $LockFile -Value $PID -Encoding ASCII

function Test-PortReady($port) {
  try {
    $c = New-Object System.Net.Sockets.TcpClient
    $iar = $c.BeginConnect("127.0.0.1", $port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(500, $false)
    if ($ok -and $c.Connected) { $c.Close(); return $true }
    $c.Close()
  } catch {}
  return $false
}

$EngineDir = Join-Path $RootDir "engine"
$WebDir = Join-Path $RootDir "web"
$TsxCli = Join-Path $EngineDir "node_modules\tsx\dist\cli.mjs"
$NextCli = Join-Path $WebDir "node_modules\next\dist\bin\next"
$EngineLog = Join-Path $RootDir "data\engine.log"
$EngineErr = Join-Path $RootDir "data\engine.err.log"
$WebLog = Join-Path $RootDir "data\web.log"
$WebErr = Join-Path $RootDir "data\web.err.log"

Write-Log "=== CopyTradeWardel 24/7 Watchdog Started (PID $PID) ==="

$engineProc = $null
$webProc = $null
$browserOpened = $false

while ($true) {
  foreach ($lf in @($LogFile, $EngineLog, $EngineErr, $WebLog, $WebErr)) {
    if ((Test-Path $lf) -and ((Get-Item $lf).Length -gt 5MB)) {
      Move-Item -Force $lf "$lf.old"
    }
  }

  # Ensure Engine (:4001) is running
  if ((-not $engineProc -or $engineProc.HasExited) -and (-not (Test-PortReady 4001))) {
    Write-Log "Starting Copy-Trade Engine..."
    $engineProc = Start-Process -FilePath $NodeExe `
      -ArgumentList "`"$TsxCli`" src/index.ts" `
      -WorkingDirectory $EngineDir `
      -WindowStyle Hidden `
      -RedirectStandardOutput $EngineLog `
      -RedirectStandardError $EngineErr `
      -PassThru
    Write-Log "Engine started (PID $($engineProc.Id))"
  }

  # Ensure Web (:3000) is running
  if ((-not $webProc -or $webProc.HasExited) -and (-not (Test-PortReady 3000))) {
    Write-Log "Starting Replica Dashboard Web..."
    $webProc = Start-Process -FilePath $NodeExe `
      -ArgumentList "`"$NextCli`" start -p 3000" `
      -WorkingDirectory $WebDir `
      -WindowStyle Hidden `
      -RedirectStandardOutput $WebLog `
      -RedirectStandardError $WebErr `
      -PassThru
    Write-Log "Web started (PID $($webProc.Id))"
  }

  # Open browser once both services respond after startup
  if (-not $browserOpened) {
    for ($i = 0; $i -lt 30; $i++) {
      if ((Test-PortReady 4001) -and (Test-PortReady 3000)) {
        try {
          $r = Invoke-WebRequest -Uri "http://127.0.0.1:3000/" -UseBasicParsing -TimeoutSec 3
          if ($r.StatusCode -eq 200) {
            Start-Process "http://localhost:3000"
            Write-Log "Browser opened at http://localhost:3000"
            $browserOpened = $true
            break
          }
        } catch {}
      }
      Start-Sleep -Seconds 1
    }
  }

  Start-Sleep -Seconds 5
}
