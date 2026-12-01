param([string]$RunTag='')
$ErrorActionPreference='Stop'
$workspace=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if(Get-Process | Where-Object {$_.ProcessName -match '^(SOUNDSCAPE|RhineLab)'}){throw 'A music app is already running; isolated native benchmark skipped.'}
$records=@()
function Measure-Startup([string]$exeRelative,[string]$homeName,[string]$label){
 $target=(Resolve-Path (Join-Path $workspace $exeRelative)).Path
 $nativeHome=[IO.Path]::GetFullPath((Join-Path $workspace ('source/work/startup-benchmark/'+$homeName+$RunTag)))
 $version=(Get-Item -LiteralPath $target).VersionInfo.ProductVersion
 $expected=Join-Path $nativeHome ('app-v'+$version)
 $env:RHINE_HOME=$nativeHome;$env:MUSIC_ROOTS=Join-Path $workspace 'source/work/ui-v1/audio';$env:RHINE_PROFILE_CAPTURE='0';$env:RHINE_PROFILE_WINDOWED='1'
 $watch=[Diagnostics.Stopwatch]::StartNew();$native=Start-Process -FilePath $target -WindowStyle Hidden -PassThru
 try{
  $ready=$false
  while($watch.ElapsedMilliseconds -lt 30000 -and !$ready){
   foreach($port in 5175..5184){
    try{$req=[Net.HttpWebRequest]::Create('http://127.0.0.1:'+$port+'/api/health');$req.Proxy=$null;$req.Timeout=100;$response=$req.GetResponse();$reader=[IO.StreamReader]::new($response.GetResponseStream());try{$health=$reader.ReadToEnd()|ConvertFrom-Json}finally{$reader.Dispose();$response.Dispose()};if([string]::Equals($health.projectDir,$expected,[StringComparison]::OrdinalIgnoreCase)){$ready=$true;break}}catch{}
   }
   if(!$ready){Start-Sleep -Milliseconds 50}
  }
  if(!$ready){throw 'Service not ready in 30 seconds'}
  $watch.Stop();$native.Refresh()
  return [pscustomobject]@{label=$label;version=$version;serviceReadyMs=$watch.ElapsedMilliseconds;parentPeakWorkingSetMiB=[Math]::Round($native.PeakWorkingSet64/1MB,1);note='Service readiness, not first visible frame. Parent memory excludes Node/WebView2.'}
 }finally{
  $native.Refresh();if(!$native.HasExited -and $native.Path -eq $target){Stop-Process -Id $native.Id -Force}
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.ExecutablePath -and $_.ExecutablePath.StartsWith($nativeHome+'\',[StringComparison]::OrdinalIgnoreCase)} | ForEach-Object {Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue}
 }
}
$records+=Measure-Startup 'SOUNDSCAPE-1.0.1/SOUNDSCAPE-Desktop-1.0.1.exe' 'before' 'before-first-extraction'
$records+=Measure-Startup 'SOUNDSCAPE-1.0.1/SOUNDSCAPE-Desktop-1.0.1.exe' 'before' 'before-existing-payload'
$records+=Measure-Startup 'SOUNDSCAPE-1.1.0/SOUNDSCAPE-Desktop-1.1.0.exe' 'after' 'after-first-extraction'
$records+=Measure-Startup 'SOUNDSCAPE-1.1.0/SOUNDSCAPE-Desktop-1.1.0.exe' 'after' 'after-existing-payload'
$records | ConvertTo-Json | Set-Content (Join-Path $workspace ('SOUNDSCAPE-1.1.0/validation/native-startup-benchmark'+$RunTag+'.json')) -Encoding utf8
$records | ConvertTo-Json -Compress
