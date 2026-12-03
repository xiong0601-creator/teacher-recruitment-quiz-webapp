@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "NODE=C:\Users\28498\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if exist "%NODE%" goto run
where node >nul 2>nul
if errorlevel 1 (
  echo 没有找到 Node.js。请先安装 Node.js 22 或更高版本，再双击本文件。
  pause
  exit /b 1
)
set "NODE=node"
:run
echo 正在启动网页版题库：http://127.0.0.1:8787
echo 关闭本窗口即停止服务。
"%NODE%" server.mjs
pause
