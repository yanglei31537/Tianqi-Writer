param([string]$Destination = "",[ValidateSet('App','Services','UI','Preview')][string]$Part="App",[string]$SdkDirectory="")
$ErrorActionPreference = 'Stop'
$back = Join-Path $PSScriptRoot backend
$front = Join-Path $PSScriptRoot frontend
$shellRoot = Join-Path $PSScriptRoot desktop
if (!$Destination) { $Destination=Join-Path $PSScriptRoot ("builds\Tianqi-" + (Get-Date -Format yyyyMMdd-HHmmss)) }
$target = [IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $target) {throw 'Choose a new destination. Existing files are left intact.'}
$null=New-Item -ItemType Directory -Path $target -Force
function Invoke-BuildCommand {
    param([string]$Executable, [string[]]$ArgumentList)
    & $Executable @ArgumentList
    if($LASTEXITCODE -ne 0){throw "$Executable failed with code $LASTEXITCODE"}
}
if ($Part -in @("Services","App")) {
    Push-Location -LiteralPath $back
    try {
        $libPath = Join-Path $back 'node_modules\@libsql\win32-x64-msvc'
        if (!(Test-Path -LiteralPath "$libPath\index.node")) {
            $client=(Get-Item -LiteralPath 'node_modules\@libsql\client').Target
            if(!$client){throw "Missing libSQL binding"}
            $libPath=Join-Path (Split-Path -Parent ([string]$client)) 'win32-x64-msvc'
        }
        $destNative=Join-Path $target 'node_modules\@libsql\win32-x64-msvc'
        $null=New-Item -ItemType Directory -Force -Path $destNative
        foreach ($file in 'index.node','package.json','README.md') {
            Copy-Item -LiteralPath (Join-Path $libPath $file) -Destination $destNative -Force
        }
        Invoke-BuildCommand 'bun' @('build','--compile','--windows-hide-console','./apps/server/src/local.ts','--outfile',"$target\tianqi-api.exe")
        Invoke-BuildCommand 'bun' @('build','--compile','--windows-hide-console','./apps/local-runtime/src/index.ts','--outfile',"$target\tianqi-runtime.exe")
        Copy-Item -LiteralPath "$back\apps\server\src\voice\recognize.py" -Destination $target
        Copy-Item -LiteralPath "$PSScriptRoot\LICENSE","$PSScriptRoot\NOTICE.md" -Destination $target
        foreach ($rel in 'backend\LICENSE.md','backend\apps\local-runtime\NOTICE-SIMING.md','licenses\Apache-2.0.txt','desktop\icons\LICENSE-Lucide.txt') {
            $out = Join-Path $target $rel
            $null = New-Item -ItemType Directory -Path (Split-Path -LiteralPath $out) -Force
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $rel) -Destination $out
        }
    } finally {Pop-Location}
}
if($Part -in @("UI","App","Preview")){
    Push-Location -LiteralPath $front
    try {
        $ui=Join-Path $target 'ui'
        if(Test-Path -LiteralPath $ui){throw 'Build into a fresh output directory to preserve previous bundles.'}
        if($Part -eq "Preview"){
            $env:VITE_SERVER_URL="http://127.0.0.1:32201"
            $env:VITE_LOCAL_RUNTIME_URL="http://127.0.0.1:32202"
            $env:VITE_OPENWRITE_DESKTOP="0"
        } else {
            $env:VITE_SERVER_URL="http://127.0.0.1:32301"
            $env:VITE_LOCAL_RUNTIME_URL="http://127.0.0.1:32302"
            $env:VITE_OPENWRITE_DESKTOP="1"
        }
        Invoke-BuildCommand 'node' @('node_modules/vite/bin/vite.js','build','--outDir',$ui)
        if(!(Test-Path -LiteralPath "$ui\index.html")){throw "Missing UI"}
    } finally {Pop-Location}
}
if($Part -eq 'App'){
    $shellArgs = @('-NoProfile','-File',"$shellRoot\build.ps1")
    if ($SdkDirectory) {$shellArgs += @('-SdkDirectory',$SdkDirectory)}
    Invoke-BuildCommand 'pwsh' $shellArgs
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination $target
    foreach($f in '天启写作助手.exe','Microsoft.Web.WebView2.Core.dll','WebView2Loader.dll'){
        Copy-Item -LiteralPath (Join-Path "$shellRoot\bin" $f) -Destination $target -Force
    }
}
Write-Output "Ready: $target"
