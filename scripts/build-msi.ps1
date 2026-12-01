param([Parameter(Mandatory=$true)][string]$PortableExe,[Parameter(Mandatory=$true)][string]$OutputDirectory,[string]$Version='0.6.0',[string]$SourceCommit)
$ErrorActionPreference='Stop'
$portable=(Resolve-Path -LiteralPath $PortableExe).Path
$out=[IO.Path]::GetFullPath($OutputDirectory)
$portableManifest=Join-Path (Split-Path $portable -Parent) "release-manifest-$Version.json"
$portableMetadata=Get-Content -LiteralPath $portableManifest -Raw | ConvertFrom-Json
if(-not $SourceCommit){$SourceCommit=$portableMetadata.sourceCommit}
if(-not $SourceCommit){throw 'Source commit provenance is required'}
if($SourceCommit -ne $portableMetadata.sourceCommit -or -not $portableMetadata.payloadFiles){throw 'Matching payload inventory is required'}
$expectedPortable=($portableMetadata.artifacts | Where-Object {$_.file -eq (Split-Path $portable -Leaf)}).sha256
if($expectedPortable -ne (Get-FileHash -LiteralPath $portable -Algorithm SHA256).Hash.ToLowerInvariant()){throw 'Portable input does not match its manifest'}
New-Item -ItemType Directory -Path $out -Force | Out-Null
$stage=Join-Path $out ('msi-work-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$msi=Join-Path $out "RhineLab-Music-$Version-x64.msi"
if(Test-Path -LiteralPath $msi){throw 'Refusing to overwrite MSI'}
$cab=Join-Path $stage 'payload.cab'
$ddf=Join-Path $stage 'payload.ddf'
@"
.OPTION EXPLICIT
.Set CabinetNameTemplate=payload.cab
.Set DiskDirectoryTemplate="$stage"
.Set CompressionType=MSZIP
.Set Cabinet=on
.Set Compress=off
.Set MaxDiskSize=0
"$portable" RhineExe
"@ | Set-Content -LiteralPath $ddf -Encoding ascii
& "$env:WINDIR\System32\makecab.exe" /F $ddf | Out-Null
if($LASTEXITCODE -ne 0 -or -not(Test-Path -LiteralPath $cab)){throw 'CAB failed'}
$wi=New-Object -ComObject WindowsInstaller.Installer
$db=$wi.OpenDatabase($msi,3)
function Sql([string]$sql){$v=$db.OpenView($sql);$v.Execute();$v.Close()}
$columnCache=@{}
function Row([string]$table,[object[]]$values){
 $quotedTable='{0}{1}{0}' -f [char]96,$table
 if(-not $columnCache.ContainsKey($table)){
  $schema=$db.OpenView('SELECT * FROM '+$quotedTable)
  $columns=$schema.GetType().InvokeMember('ColumnInfo','GetProperty',$null,$schema,@(0))
  $count=[int]$columns.GetType().InvokeMember('FieldCount','GetProperty',$null,$columns,$null)
  if($count -ne $values.Count){throw ('Column count mismatch: '+$table)}
  $names=for($n=1;$n -le $count;$n++){'{0}{1}{0}' -f [char]96,$columns.GetType().InvokeMember('StringData','GetProperty',$null,$columns,@($n))}
  $columnCache[$table]=$names -join ','
  $schema.Close()
 }
 $marks=(@(1..$values.Count | ForEach-Object {'?'}) -join ',')
 $view=$db.OpenView('INSERT INTO '+$quotedTable+' ('+$columnCache[$table]+') VALUES ('+$marks+')')
 $record=$wi.CreateRecord($values.Count)
 for($i=0;$i -lt $values.Count;$i++){
  $value=$values[$i]
  if($null -ne $value){if($value -is [int] -or $value -is [long]){$record.IntegerData($i+1)=[int]$value}else{$record.StringData($i+1)=[string]$value}}
 }
 $view.Execute($record);$view.Close()
}
Sql 'CREATE TABLE Property (Property CHAR(72) NOT NULL, Value CHAR(0) LOCALIZABLE PRIMARY KEY Property)'
$product='{'+[Guid]::NewGuid().ToString().ToUpper()+'}'
foreach($pair in @(@('ProductCode',$product),@('ProductName','RhineLab Music'),@('ProductVersion',$Version),@('ProductLanguage','1033'),@('Manufacturer','Bong712'),@('UpgradeCode','{8F2B41DF-BC52-4849-8770-AD29BD424E60}'),@('INSTALLLEVEL','1'),@('ARPNOMODIFY','1'),@('ARPHELPLINK','https://github.com/Bong712/Rhine-Music-Windows'),@('ARPCOMMENTS','2560-wide offline prerender; WebView2 Evergreen required. User music and settings are retained on uninstall.'))){Row 'Property' $pair}
Row 'Property' @('RHINE_SOURCE_COMMIT',$SourceCommit)
Row 'Property' @('SecureCustomProperties','RHINE_OLD_PRODUCTS;RHINE_NEWER_PRODUCTS')
Sql 'CREATE TABLE Upgrade (UpgradeCode CHAR(38) NOT NULL, VersionMin CHAR(20), VersionMax CHAR(20), Language CHAR(255), Attributes SHORT NOT NULL, Remove CHAR(255), ActionProperty CHAR(72) NOT NULL PRIMARY KEY UpgradeCode, VersionMin, VersionMax, Language, Attributes)'
Row 'Upgrade' @('{8F2B41DF-BC52-4849-8770-AD29BD424E60}',$null,$Version,$null,1,'ALL','RHINE_OLD_PRODUCTS')
Row 'Upgrade' @('{8F2B41DF-BC52-4849-8770-AD29BD424E60}',$Version,$null,$null,2,$null,'RHINE_NEWER_PRODUCTS')
Sql 'CREATE TABLE LaunchCondition (Condition CHAR(255) NOT NULL, Description CHAR(255) NOT NULL LOCALIZABLE PRIMARY KEY Condition)'
Row 'LaunchCondition' @('NOT RHINE_NEWER_PRODUCTS OR Installed','A newer version of RhineLab Music is already installed.')
Sql 'CREATE TABLE Directory (Directory CHAR(72) NOT NULL, Directory_Parent CHAR(72), DefaultDir CHAR(255) NOT NULL LOCALIZABLE PRIMARY KEY Directory)'
foreach($pair in @(@('TARGETDIR',$null,'SourceDir'),@('LocalAppDataFolder','TARGETDIR','.'),@('ProgramsDir','LocalAppDataFolder','Programs'),@('INSTALLDIR','ProgramsDir','RHINEMUS|RhineLab Music'),@('ProgramMenuFolder','TARGETDIR','.'),@('RhineMenu','ProgramMenuFolder',('RHINE060|RhineLab Music '+$Version)))){Row 'Directory' $pair}
Row 'Directory' @('RhineUserRoot','LocalAppDataFolder','RHINEMUS|Rhine Music')
Row 'Directory' @('RHINEVERSIONCACHE','RhineUserRoot',('APP060|app-v'+$Version))
Sql 'CREATE TABLE Component (Component CHAR(72) NOT NULL, ComponentId CHAR(38), Directory_ CHAR(72) NOT NULL, Attributes SHORT NOT NULL, Condition CHAR(255), KeyPath CHAR(72) PRIMARY KEY Component)'
Row 'Component' @('RhineComponent','{40CDCE17-F127-4ECC-A889-2F4C7D4FD5E1}','INSTALLDIR',260,$null,'InstallMarker')
Sql 'CREATE TABLE Feature (Feature CHAR(38) NOT NULL, Feature_Parent CHAR(38), Title CHAR(64) LOCALIZABLE, Description CHAR(255) LOCALIZABLE, Display SHORT, Level SHORT NOT NULL, Directory_ CHAR(72), Attributes SHORT NOT NULL PRIMARY KEY Feature)'
Row 'Feature' @('Main',$null,'RhineLab Music','Desktop player and complete offline animation assets',1,1,'INSTALLDIR',0)
Sql 'CREATE TABLE FeatureComponents (Feature_ CHAR(38) NOT NULL, Component_ CHAR(72) NOT NULL PRIMARY KEY Feature_, Component_)'
Row 'FeatureComponents' @('Main','RhineComponent')
Sql 'CREATE TABLE File (File CHAR(72) NOT NULL, Component_ CHAR(72) NOT NULL, FileName CHAR(255) NOT NULL LOCALIZABLE, FileSize LONG NOT NULL, Version CHAR(72), Language CHAR(20), Attributes SHORT, Sequence LONG NOT NULL PRIMARY KEY File)'
$file=Get-Item -LiteralPath $portable
Row 'File' @('RhineExe','RhineComponent',('RHINE.EXE|'+$file.Name),[long]$file.Length,$file.VersionInfo.FileVersion,$null,512,1)
Sql 'CREATE TABLE Media (DiskId SHORT NOT NULL, LastSequence LONG NOT NULL, DiskPrompt CHAR(64) LOCALIZABLE, Cabinet CHAR(255), VolumeLabel CHAR(32), Source CHAR(72) PRIMARY KEY DiskId)'
Row 'Media' @(1,1,$null,'#payload.cab',$null,$null)
Sql 'CREATE TABLE Registry (Registry CHAR(72) NOT NULL, Root SHORT NOT NULL, `Key` CHAR(255) NOT NULL LOCALIZABLE, Name CHAR(255) LOCALIZABLE, Value CHAR(0) LOCALIZABLE, Component_ CHAR(72) NOT NULL PRIMARY KEY Registry)'
Row 'Registry' @('InstallMarker',1,'Software\RhineMusic\Installer','Version',$Version,'RhineComponent')
Sql 'CREATE TABLE Shortcut (Shortcut CHAR(72) NOT NULL, Directory_ CHAR(72) NOT NULL, Name CHAR(128) NOT NULL LOCALIZABLE, Component_ CHAR(72) NOT NULL, Target CHAR(255) NOT NULL, Arguments CHAR(255), Description CHAR(255) LOCALIZABLE, Hotkey SHORT, Icon_ CHAR(72), IconIndex SHORT, ShowCmd SHORT, WkDir CHAR(72) PRIMARY KEY Shortcut)'
Row 'Shortcut' @('StartRhine','RhineMenu','RHINEMUS|RhineLab Music','RhineComponent','[#RhineExe]',$null,'RhineLab Music desktop player',$null,$null,$null,1,'INSTALLDIR')
Row 'Shortcut' @('UninstallRhine','RhineMenu','Remove|Uninstall RhineLab Music','RhineComponent','[SystemFolder]msiexec.exe',('/x '+$product),'Uninstall application; retain music and settings',$null,$null,$null,1,'INSTALLDIR')
Sql 'CREATE TABLE RemoveFile (FileKey CHAR(72) NOT NULL, Component_ CHAR(72) NOT NULL, FileName CHAR(255) LOCALIZABLE, DirProperty CHAR(72) NOT NULL, InstallMode SHORT NOT NULL PRIMARY KEY FileKey)'
Row 'RemoveFile' @('RemoveMenu','RhineComponent',$null,'RhineMenu',2)
Row 'RemoveFile' @('RemoveInstallDir','RhineComponent',$null,'INSTALLDIR',2)
# Remove only the exact version's known unpacked binaries, never music-data-v3,
# parent stores, other app versions, arbitrary files, or recursive wildcards.
$cacheDirectories=@{''='RHINEVERSIONCACHE'}
$cacheCounter=0
foreach($relative in @($portableMetadata.payloadFiles)+@('.payload-ready')){
 if([IO.Path]::IsPathRooted($relative) -or $relative.Split('/') -contains '..' -or $relative.Split('/') -contains 'music-data-v3'){throw 'Unsafe payload cleanup entry'}
 $parts=$relative.Split('/')
 $parent=''
 for($i=0;$i -lt $parts.Length-1;$i++){
  $next=if($parent){$parent+'/'+$parts[$i]}else{$parts[$i]}
  if(-not $cacheDirectories.ContainsKey($next)){
   $cacheCounter++;$id='CacheDir'+$cacheCounter
   Row 'Directory' @($id,$cacheDirectories[$parent],('D'+$cacheCounter.ToString('D6')+'|'+$parts[$i]))
   $cacheDirectories[$next]=$id
  }
  $parent=$next
 }
 $cacheCounter++
 Row 'RemoveFile' @(('CacheF'+$cacheCounter),'RhineComponent',('F'+$cacheCounter.ToString('D6')+'|'+$parts[-1]),$cacheDirectories[$parent],2)
}
foreach($entry in @($cacheDirectories.GetEnumerator() | Sort-Object {$_.Key.Length} -Descending)){
 $cacheCounter++
 Row 'RemoveFile' @(('CacheZ'+$cacheCounter),'RhineComponent',$null,$entry.Value,2)
}
Sql 'CREATE TABLE CreateFolder (Directory_ CHAR(72) NOT NULL, Component_ CHAR(72) NOT NULL PRIMARY KEY Directory_, Component_)'
Row 'CreateFolder' @('INSTALLDIR','RhineComponent')
Row 'CreateFolder' @('RhineMenu','RhineComponent')
foreach($directory in $cacheDirectories.Values){Row 'CreateFolder' @($directory,'RhineComponent')}
Sql 'CREATE TABLE InstallExecuteSequence (Action CHAR(72) NOT NULL, Condition CHAR(255), Sequence SHORT PRIMARY KEY Action)'
foreach($action in @(@('ValidateProductID',700),@('CostInitialize',800),@('FileCost',900),@('CostFinalize',1000),@('InstallValidate',1400),@('InstallInitialize',1500),@('ProcessComponents',1600),@('UnpublishFeatures',1800),@('RemoveShortcuts',3200),@('RemoveFiles',3500),@('RemoveFolders',3600),@('CreateFolders',3700),@('InstallFiles',4000),@('CreateShortcuts',4500),@('WriteRegistryValues',5000),@('RemoveRegistryValues',2600),@('RegisterUser',6000),@('RegisterProduct',6100),@('PublishFeatures',6300),@('PublishProduct',6400),@('InstallFinalize',6600))){Row 'InstallExecuteSequence' @($action[0],$null,$action[1])}
Sql 'CREATE TABLE InstallUISequence (Action CHAR(72) NOT NULL, Condition CHAR(255), Sequence SHORT PRIMARY KEY Action)'
Row 'InstallExecuteSequence' @('FindRelatedProducts',$null,200)
Row 'InstallExecuteSequence' @('LaunchConditions',$null,300)
Row 'InstallExecuteSequence' @('RemoveExistingProducts','RHINE_OLD_PRODUCTS',1550)
Row 'InstallUISequence' @('FindRelatedProducts',$null,200)
Row 'InstallUISequence' @('LaunchConditions',$null,300)
foreach($action in @(@('CostInitialize',800),@('FileCost',900),@('CostFinalize',1000),@('ExecuteAction',1300))){Row 'InstallUISequence' @($action[0],$null,$action[1])}
$view=$db.OpenView('INSERT INTO _Streams (Name,Data) VALUES (?,?)')
$record=$wi.CreateRecord(2);$record.StringData(1)='payload.cab';$record.SetStream(2,$cab);$view.Execute($record);$view.Close()
$summary=$db.SummaryInformation(20)
$summary.Property(2)='RhineLab Music Setup';$summary.Property(3)='RhineLab Music desktop player';$summary.Property(4)='Bong712';$summary.Property(7)='x64;1033';$summary.Property(9)='{'+[Guid]::NewGuid().ToString().ToUpper()+'}';$summary.Property(14)=200;$summary.Property(15)=10;$summary.Persist()
$db.Commit()
[Runtime.InteropServices.Marshal]::FinalReleaseComObject($db) | Out-Null
[Runtime.InteropServices.Marshal]::FinalReleaseComObject($wi) | Out-Null
[pscustomobject]@{msi=$msi;productCode=$product;version=$Version;sourceCommit=$SourceCommit;workDirectory=$stage;bytes=(Get-Item -LiteralPath $msi).Length} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'installer-product.json') -Encoding utf8
Write-Output $msi
