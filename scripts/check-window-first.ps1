param(
  [Parameter(Mandatory=$true)][string]$ExePath,
  [Parameter(Mandatory=$true)][string]$TestRoot
)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WindowFirstCheck {
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h,int n);
}
'@
if(Test-Path -LiteralPath $TestRoot){throw 'Use a new isolated test directory.'}
New-Item -ItemType Directory -Path $TestRoot | Out-Null
$previousHome=$env:RHINE_HOME;$previousTrace=$env:RHINE_STARTUP_TRACE;$previousDelay=$env:RHINE_STARTUP_TEST_SERVICE_DELAY_MS
$results=@()
try {
 foreach($run in @('cold','warm','normal')) {
  $trace=Join-Path $TestRoot ($run+'.log')
  $env:RHINE_HOME=$TestRoot;$env:RHINE_STARTUP_TRACE=$trace
  $env:RHINE_STARTUP_TEST_SERVICE_DELAY_MS=if($run -eq 'normal'){'0'}else{'3000'}
  $watch=[Diagnostics.Stopwatch]::StartNew()
  # Visibility is the behavior under test: launch as a normal double-click.
  $process=Start-Process -FilePath $ExePath -WindowStyle Normal -PassThru
  try {
   $visibleMs=$null;$ready=$false;$opaque=$false
   while($watch.Elapsed.TotalSeconds -lt 40) {
    $process.Refresh()
    if($process.HasExited){throw 'Application exited before loading.'}
    if($null -eq $visibleMs -and $process.MainWindowHandle -ne [IntPtr]::Zero -and [WindowFirstCheck]::IsWindowVisible($process.MainWindowHandle)) {
     $visibleMs=$watch.ElapsedMilliseconds
     # Opacity transitions remove the layered flag after the real app paints.
     $opaque=([WindowFirstCheck]::GetWindowLong($process.MainWindowHandle,-20) -band 0x80000) -eq 0
     if(!$opaque){$visibleMs=$null}
    }
    if(Test-Path -LiteralPath $trace) {
     $traceStream=[IO.File]::Open($trace,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
     $reader=New-Object IO.StreamReader($traceStream)
     try{$content=$reader.ReadToEnd()}finally{$reader.Dispose()}
     if($content.Contains('library-ready-after-shell')){$ready=$true;break}
    }
    Start-Sleep -Milliseconds 20
   }
   if(!$ready -or $null -eq $visibleMs -or !$opaque){throw 'Opaque window and library readiness were not verified.'}
   $events=@{}
   foreach($line in $content -split '\r?\n'){if($line -match '^(\d+)\|(.+)$'){$events[$Matches[2]]=[long]$Matches[1]}}
   foreach($stage in @('desktop-window-shown','webview-and-ui-ready','app-shell-revealed','desktop-service-settled','library-ready-after-shell')){if(!$events.ContainsKey($stage)){throw ('Missing trace: '+$stage)}}
   $snapshot=Get-Content -LiteralPath ($trace+'.shell.json') -Raw | ConvertFrom-Json
   if(!$snapshot.sidebar -or $snapshot.navigation -ne 5 -or !$snapshot.search -or !$snapshot.transport){throw 'Visible app controls were not verified.'}
   if($run -ne 'normal' -and (!$snapshot.backendPending -or !$snapshot.loading -or $events['app-shell-revealed'] -ge $events['desktop-service-settled'])){throw 'The real app waited for backend preparation.'}
   if($run -eq 'cold' -and $events['app-shell-revealed'] -ge $events['payload-ready']){throw 'First app frame waited for full audio payload extraction.'}
   if(!$events.ContainsKey('app-shell-revealed') -or $events['app-shell-revealed'] -gt $events['library-ready-after-shell']){throw 'Library loaded before app shell.'}
   $results += [pscustomobject]@{Run=$run;VisibleRealAppMs=$visibleMs;ActualAppShellMs=$events['app-shell-revealed'];LibraryReadyMs=$events['library-ready-after-shell'];Snapshot=$snapshot;Trace=$content}
   $results[-1] | ConvertTo-Json -Compress
  } finally {
   $process.Refresh()
   if(!$process.HasExited){$null=$process.CloseMainWindow();if(!$process.WaitForExit(8000)){$process.Kill();throw 'Test app did not close.'}}
  }
 }
 $results | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $TestRoot 'results.json') -Encoding UTF8
} finally {$env:RHINE_HOME=$previousHome;$env:RHINE_STARTUP_TRACE=$previousTrace;$env:RHINE_STARTUP_TEST_SERVICE_DELAY_MS=$previousDelay}
