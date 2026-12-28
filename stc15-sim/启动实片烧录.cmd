@echo off
chcp 65001 >nul
cd /d "%~dp0"
python isp_server.py
if errorlevel 1 (
 echo 请检查 Python 环境，首次使用需运行 python -m pip install -r requirements-isp.txt
 pause
)
