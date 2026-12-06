@echo off
setlocal
rem The author's Windows launcher (optional): opens Tugline in its own browser window. No GitHub or sign-in: it copies the current files
rem from the clone in WSL (or plays the last copy if WSL isn't running), serves them on this PC
rem only, and opens Chrome in an app window. Set TL_SRC to use a different folder.
rem Options:
rem   play-tugline.bat 2d       start in the 2D view
rem   play-tugline.bat demo     autopilot demo with an fps readout

if not defined TL_SRC set "TL_SRC=\\wsl$\Ubuntu\root\tugline"
set "TL_DIR=%LOCALAPPDATA%\Programs\Tugline\game"
if not defined TL_PORT set "TL_PORT=8650"
set "PAGE="
set "QUERY="
for %%a in (%*) do (
    if /i "%%~a"=="2d" set "QUERY=?view=2d"
    if /i "%%~a"=="demo" set "PAGE=demo.html"
)
set "URL=http://127.0.0.1:%TL_PORT%/%PAGE%%QUERY%"

where py >nul 2>nul || (echo Tugline needs Python 3 to serve its files. Install it from https://www.python.org/downloads/ & pause & exit /b 1)

if exist "%TL_SRC%\index.html" (
    echo Copying the latest Tugline from WSL ...
    robocopy "%TL_SRC%" "%TL_DIR%" /MIR /XD .git node_modules .claude .dev shots /NFL /NDL /NJH /NJS /NP >nul
    if errorlevel 8 (echo Copying failed. & pause & exit /b 1)
) else (
    echo WSL is not available, playing the last copy.
)
if not exist "%TL_DIR%\index.html" (echo No copy of Tugline yet. Start WSL and run this again. & pause & exit /b 1)

rem Start the server in its own minimised window unless it's already running.
curl.exe -s -o NUL "http://127.0.0.1:%TL_PORT%/index.html" || (
    start "Tugline server" /min py -3 "%TL_DIR%\tools\serve.py" "%TL_DIR%" %TL_PORT%
    for /l %%i in (1,1,40) do (
        curl.exe -s -o NUL "http://127.0.0.1:%TL_PORT%/index.html" && goto up
        timeout /t 1 /nobreak >nul
    )
    echo The Tugline server did not start. & pause & exit /b 1
)
:up

rem Chrome app window with its own profile. Vulkan avoids a Direct3D shader crash seen on some GPUs.
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if exist "%CHROME%" (
    start "" "%CHROME%" --user-data-dir="%LOCALAPPDATA%\Programs\Tugline\chrome" --no-first-run --no-default-browser-check --use-angle=vulkan --start-maximized --app="%URL%"
) else (
    start "" "%URL%"
)
exit /b 0
