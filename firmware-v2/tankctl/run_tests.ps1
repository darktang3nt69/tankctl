# Host tests for the firmware's platform-free code. Needs: pip install ziglang, and the ArduinoJson Arduino library.
# usage: pwsh run_tests.ps1   (the core has its own: ../core/run_tests.ps1)
$ErrorActionPreference = 'Stop'; Set-Location $PSScriptRoot; New-Item -ItemType Directory -Force build/host | Out-Null
$json = (arduino-cli lib list ArduinoJson --format json | ConvertFrom-Json).installed_libraries[0].library.source_dir
$core = '../core'
$src = @('test/test_logic.cpp', 'src/logic/config_json.cpp') + (Get-ChildItem $core/src/*.cpp -Exclude c_api.cpp).FullName
python -m ziglang c++ -std=c++17 -Wall -Wextra -Werror -fsanitize=undefined "-I$core/include" -Isrc "-I$core/test" -isystem $json @src -o build/host/test_logic.exe
if ($LASTEXITCODE) { exit 1 }
& ./build/host/test_logic.exe; $fail = $LASTEXITCODE
python -m unittest discover -s test -p 'test_*.py'
if ($LASTEXITCODE) { $fail = 1 }
exit $fail
