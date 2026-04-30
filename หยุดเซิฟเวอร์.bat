@echo off
title หยุดเซิฟเวอร์
color 0C
echo.
echo  กำลังหยุดเซิฟเวอร์...
taskkill /F /IM node.exe >nul 2>&1
echo  ✓ หยุดเซิฟเวอร์แล้ว
echo.
pause
