@echo off
setlocal EnableExtensions

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "JSGUS_DIR=%%~fI"
set "PRESET_ID=%~1"
if not defined PRESET_ID set "PRESET_ID=gm"
set "OUTPUT_DIR=%~2"
if not defined OUTPUT_DIR set "OUTPUT_DIR=%SCRIPT_DIR%exports\%PRESET_ID%-gus-patches"

set "OVERWRITE="
if /I "%~3"=="--overwrite" set "OVERWRITE=--overwrite"
if not "%~3"=="" if not defined OVERWRITE (
    echo Invalid option: %~3
    echo Usage: export-presets.bat [preset-id] [output-directory] [--overwrite]
    exit /b 2
)
if not "%~4"=="" (
    echo Too many arguments.
    echo Usage: export-presets.bat [preset-id] [output-directory] [--overwrite]
    exit /b 2
)

where.exe kotlinc >nul 2>nul
if errorlevel 1 (
    echo Kotlin compiler kotlinc was not found on PATH.
    exit /b 1
)
where.exe java >nul 2>nul
if errorlevel 1 (
    echo Java was not found on PATH.
    exit /b 1
)

set "JAR=%TEMP%\jsgus-generator-%RANDOM%-%RANDOM%.jar"
call kotlinc ^
    "%SCRIPT_DIR%AudioRenderers.kt" ^
    "%SCRIPT_DIR%ExportPresetCollection.kt" ^
    "%SCRIPT_DIR%GusPatchEncoder.kt" ^
    "%SCRIPT_DIR%JsonValue.kt" ^
    "%SCRIPT_DIR%Main.kt" ^
    "%SCRIPT_DIR%PresetDescriptionTrimmer.kt" ^
    "%SCRIPT_DIR%ProjectPatchGenerator.kt" ^
    "%SCRIPT_DIR%ProjectPresetLoader.kt" ^
    -include-runtime -d "%JAR%"
if errorlevel 1 (
    if exist "%JAR%" del "%JAR%"
    exit /b 1
)

pushd "%JSGUS_DIR%"
java -jar "%JAR%" export "%PRESET_ID%" "%OUTPUT_DIR%" %OVERWRITE%
set "RESULT=%ERRORLEVEL%"
popd
if exist "%JAR%" del "%JAR%"
exit /b %RESULT%
