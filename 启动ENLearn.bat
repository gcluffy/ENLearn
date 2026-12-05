@echo off
chcp 65001 >nul
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
    echo [ENLearn] 未找到 Python。请安装 Python 3，或直接双击 index.html 用浏览器打开。
    pause
    exit /b 1
)
python enlearn.py
if errorlevel 1 pause
