[CmdletBinding()]
param(
    [string]$SdkDirectory,
    [string]$OutputDirectory = (Join-Path $PSScriptRoot 'bin')
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# Use a user-supplied Microsoft.Web.WebView2 1.0.2903.40 SDK.
if (!$SdkDirectory) { $SdkDirectory = Join-Path $PSScriptRoot '..\vendor\WebView2' }
$SdkDirectory = (Resolve-Path -LiteralPath $SdkDirectory).Path
$core = Join-Path $SdkDirectory 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$loader = Join-Path $SdkDirectory 'runtimes\win-x64\native\WebView2Loader.dll'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$inputs = @(
    @{ Source = $core; Hash = '88A3B62F45225A811CDB85DF6DFD95C2BFF9A0E43E3B04F813B125EACA56CC9F' }
    @{ Source = $loader; Hash = '462B36FD1BE6CA9F7563466A89E57C41EF4A4DEF3E0A84FA885D203AEA4A3AAF' }
)
foreach ($inputFile in $inputs) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $inputFile.Source).Hash -ne $inputFile.Hash) {
        throw "Unexpected WebView2 SDK file. Expected Microsoft.Web.WebView2 1.0.2903.40 (net462 + win-x64). Check $($inputFile.Source)"
    }
}
$out = (New-Item -Path $OutputDirectory -ItemType Directory -Force).FullName
$exe = Join-Path $out '天启写作助手.exe'
$params = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    "/out:$exe", "/win32icon:$PSScriptRoot\icons\icon.ico",
    "/resource:$PSScriptRoot\icons\icon.ico,Tianqi.Brand.ico",
    "/win32manifest:$PSScriptRoot\src\app.manifest", "/reference:$core",
    '/reference:System.dll', '/reference:System.Core.dll', '/reference:System.Drawing.dll',
    '/reference:System.Net.Http.dll', '/reference:System.Windows.Forms.dll',
    '/reference:System.Xml.dll', '/reference:System.Runtime.Serialization.dll',
    "$PSScriptRoot\src\OpenWrite.cs", "$PSScriptRoot\src\DesktopServices.cs"
)
& $compiler @params
if ($LASTEXITCODE -ne 0) { throw "Desktop compilation failed ($LASTEXITCODE)." }
foreach ($inputFile in $inputs) {
    $dest = Join-Path $out ([IO.Path]::GetFileName($inputFile.Source))
    Copy-Item -LiteralPath $inputFile.Source -Destination $dest -Force
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $dest).Hash -ne $inputFile.Hash) {
        throw "Unexpected file after copying $dest"
    }
}
Get-Item -LiteralPath $exe | Select-Object FullName, Length, @{Name = 'Version'; Expression = { $_.VersionInfo.ProductVersion }}
