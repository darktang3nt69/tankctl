# Host tests for the pure core. Needs: pip install ziglang (bundled clang). usage: pwsh run_tests.ps1
$ErrorActionPreference = 'Stop'; Set-Location $PSScriptRoot; New-Item -ItemType Directory -Force build | Out-Null
$fail = 0
foreach ($t in Get-ChildItem test/test_*.cpp) {
  $exe = "build/$($t.BaseName).exe"
  python -m ziglang c++ -std=c++17 -Wall -Wextra -Werror -fsanitize=undefined -Iinclude -Itest $t.FullName (Get-ChildItem src/*.cpp).FullName -o $exe
  if ($LASTEXITCODE) { $fail = 1; continue }
  & $exe; if ($LASTEXITCODE) { $fail = 1 }
}

# Python wrapper tests against the shared library (needs: pip install ziglang)
$lib = "build/tankctl_core." + $(if ($IsWindows) { 'dll' } elseif ($IsMacOS) { 'dylib' } else { 'so' })
python -m ziglang c++ -std=c++17 -Wall -Wextra -Werror -shared -Iinclude (Get-ChildItem src/*.cpp).FullName -o $lib
if ($LASTEXITCODE) { exit 1 }
python -m unittest discover -s test -p 'test_*.py'
if ($LASTEXITCODE) { $fail = 1 }
exit $fail
