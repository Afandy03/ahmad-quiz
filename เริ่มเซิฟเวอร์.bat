@echo off
title เว็บข้อสอบอะหมัด
color 0A
echo.
echo  =======================================
echo    เว็บระบบข้อสอบอะหมัด
echo    เตรียมสอบโรงเรียนประจำจังหวัด
echo  =======================================
echo.
echo  กำลังเริ่มเซิฟเวอร์...
echo.

cd /d "%~dp0"

:: Kill existing node if running
taskkill /F /IM node.exe >nul 2>&1

:: Start server
start /B node server.js

timeout /t 2 /nobreak >nul

echo  ✓ เซิฟเวอร์พร้อมใช้งานแล้ว!
echo.
echo  เปิดเบราว์เซอร์ไปที่:
echo  http://localhost:3000
echo.
echo  บัญชีผู้ใช้:
echo  Admin    :  admin / admin1234
echo  นักเรียน :  ahmad / student123
echo.

start http://localhost:3000

echo  กด Ctrl+C เพื่อปิดเซิฟเวอร์
echo.
pause
