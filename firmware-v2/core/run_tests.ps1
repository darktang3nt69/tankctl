# Host tests for the pure core. Needs: pip install ziglang (bundled clang). usage: pwsh run_tests.ps1
$ErrorActionPreference = 'Stop'; Set-Location $PSScriptRoot; New-Item -ItemType Directory -Force build | Out-Null
$fail = 0
foreach ($t in Get-ChildItem test/test_*.cpp) {
  $exe = "build/$($t.BaseName).exe"
  python -m ziglang c++ -std=c++17 -Wall -Wextra -Werror -fsanitize=undefined -Iinclude -Itest $t.FullName (Get-ChildItem src/*.cpp).FullName -o $exe
  if ($LASTEXITCODE) { $fail = 1; continue }
  & $exe; if ($LASTEXITCODE) { $fail = 1 }
}
exit $fail
