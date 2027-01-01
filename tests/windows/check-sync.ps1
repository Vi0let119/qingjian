# 通过 pwsh -File 在独立子进程运行。仅对预览版操作，数据与 WebView 缓存均隔离。
param([switch]$Editing, [string]$Exe = "$PSScriptRoot\..\..\src-tauri\target\release\qingjian.exe")
$ErrorActionPreference = 'Stop'
$program = Get-Item -LiteralPath $Exe
if ($program.VersionInfo.ProductName -ne '轻笺预览版') { throw '请先运行 npm run build:preview' }
$Exe = $program.FullName
$root = Join-Path $PSScriptRoot ("..\..\verify\sync-" + [guid]::NewGuid().ToString('N'))
$env:APPDATA = Join-Path $root "roaming"
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $root "webview"
$env:QJ_FORCE_STARTUP = 'main'
$env:QJ_CDP_PORT = Get-Random -Minimum 43000 -Maximum 58000
Remove-Item Env:QINGJIAN_DATA_DIR -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $env:APPDATA | Out-Null
Write-Output $root
$env:QJ_TEST_EDITING = if ($Editing) { "1" } else { "0" }
if ($Editing) {
    $notes = Join-Path $env:APPDATA "轻笺预览版\notes"
    foreach ($name in @("山野手记","阅读摘记","旅行计划","灵感收集")) {
        New-Item -ItemType Directory -Path (Join-Path $notes $name) | Out-Null
    }
    foreach ($name in @("溪流与旧石桥","雨后的松林","候鸟的方向","山中小住")) {
        Set-Content -LiteralPath (Join-Path $notes "山野手记\$name.md") -Value "推开木窗，山谷里浮着一层很薄的雾。"
    }
    foreach ($i in 1..52) {
        Set-Content -LiteralPath (Join-Path $notes "阅读摘记\书页随笔 $i.md") -Value "随笔"
    }
}

$app = Start-Process -FilePath $Exe -WindowStyle Hidden -PassThru
try {
    node.exe "$PSScriptRoot\check-sync.mjs" | ForEach-Object {
        if ($_ -eq 'RELAUNCH') {
            $other = Start-Process -FilePath $Exe -WindowStyle Hidden -PassThru
            if (!$other.WaitForExit(4000)) {
                $other.Kill()
                throw "重复进程未退出"
            }
            if ($other.ExitCode -ne 0) { throw '重复进程异常' }
        } elseif ($_.StartsWith('CLOSESETTINGS')) {
            $app.Refresh()
            if ($app.MainWindowTitle -notlike '设置*') {throw "设置窗口未处于前台：$($app.MainWindowTitle)"}
            if (!$app.CloseMainWindow()) {throw '无法发送关闭请求'}
            Write-Output ("设置关窗耗时 " + ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long]($_.Split(' ')[1])) + " ms")
        } else { Write-Output $_ }
    }
    if ($LASTEXITCODE -ne 0) {throw '界面操作失败'}
    for ($i=0; $i -lt 5 -and !$app.HasExited; $i++) {
        $app.Refresh()
        [void]$app.CloseMainWindow()
        [void]$app.WaitForExit(600)
    }
    if (!$app.HasExited) {throw '窗口未正常关闭'}
    Write-Output 'PASS 全部窗口正常退出'
    if ($Editing) { return }
    Start-Sleep -Milliseconds 650
    $env:QJ_CDP_PORT = Get-Random -Minimum 43000 -Maximum 58000
    $app = Start-Process -FilePath $Exe -WindowStyle Hidden -PassThru
    node.exe "$PSScriptRoot\check-sync.mjs" --restart
    if ($LASTEXITCODE -ne 0) {throw '重启验证失败'}
    $app.Refresh()
    [void]$app.CloseMainWindow()
    if (!$app.WaitForExit(8000)) {throw '重启后窗口未正常关闭'}
} finally {
    if (!$app.HasExited) {
        $app.Refresh()
        [void]$app.CloseMainWindow()
        if (!$app.WaitForExit(3000)) { $app.Kill() }
    }
}
