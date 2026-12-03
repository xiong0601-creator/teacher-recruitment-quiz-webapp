$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$node = 'C:\Users\28498\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
if (-not (Test-Path -LiteralPath $node)) {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $cmd) {
        Write-Host '没有找到 Node.js。请先安装 Node.js 22 或更高版本。' -ForegroundColor Red
        Read-Host '按回车退出'
        exit 1
    }
    $node = $cmd.Source
}

Write-Host '正在启动网页版题库：http://127.0.0.1:8787' -ForegroundColor Cyan
Write-Host '关闭本窗口即停止服务。'
& $node server.mjs
Read-Host '按回车退出'
