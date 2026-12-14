#pragma once
#include <cstdio>
static int g_n = 0, g_fail = 0;
#define CHECK(c) do { ++g_n; if (!(c)) { ++g_fail; std::printf("FAIL %s:%d  %s\n", __FILE__, __LINE__, #c); } } while (0)
#define DONE() (std::printf("%s: %d checks, %d failed\n", __FILE__, g_n, g_fail), g_fail ? 1 : 0)
