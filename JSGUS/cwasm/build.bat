@echo off
setlocal

call "D:\MagicServer\www\emsdk\emsdk_env.bat"
if errorlevel 1 exit /b %errorlevel%

cd /d "%~dp0"
if not exist dist mkdir dist

emcc gus_patch_generator.c ^
  -std=c99 -O3 -Wall -Wextra ^
  -sWASM=1 ^
  -sMODULARIZE=1 ^
  -sEXPORT_ES6=1 ^
  -sEXPORT_NAME=createGusPatchModule ^
  -sENVIRONMENT=web,node ^
  --no-entry ^
  -sALLOW_MEMORY_GROWTH=1 ^
  -sFILESYSTEM=0 ^
  -sEXPORTED_FUNCTIONS=_malloc,_free,_gus_generate_json,_gus_last_error,_gus_free ^
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString ^
  -o dist/gus_patch_generator.mjs
if errorlevel 1 exit /b %errorlevel%

echo Built dist\gus_patch_generator.mjs and dist\gus_patch_generator.wasm
