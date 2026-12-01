// bench_baseline.cpp — row-major matrix traversal (memory-access baseline)
// Visits all elements of a 1024×1024 uint32_t matrix in row-major order,
// which follows the C++ layout and accesses each cache line sequentially.
//
// Build:
//   clang++ -std=c++17 -O2 -DNDEBUG -isystem $(brew --prefix google-benchmark)/include \
//     bench_baseline.cpp -L$(brew --prefix google-benchmark)/lib \
//     -lbenchmark -lbenchmark_main -o bench_baseline
//
// Run:
//   ./bench_baseline --benchmark_repetitions=10 \
//     --benchmark_out=baseline.json --benchmark_out_format=json

#include <benchmark/benchmark.h>
#include <cstdint>
#include <numeric>
#include <vector>

static constexpr int N = 1024;

// Shared matrix — initialised once, read by every benchmark iteration.
// Using a function-local static keeps it in a known memory region and avoids
// static-initialisation order issues.
static const std::vector<uint32_t>& matrix() {
    static std::vector<uint32_t> mat = []() {
        std::vector<uint32_t> m(N * N);
        std::iota(m.begin(), m.end(), 1u);
        return m;
    }();
    return mat;
}

static void BM_MatrixTraversal(benchmark::State& state) {
    const auto& mat = matrix();
    for (auto _ : state) {
        uint64_t sum = 0;
        // Baseline: row-major — outer loop over rows, inner over columns.
        // Access pattern: mat[0], mat[1], ..., mat[N-1], mat[N], mat[N+1], ...
        // Each step advances by one element (4 bytes) in physical memory.
        for (int i = 0; i < N; ++i)
            for (int j = 0; j < N; ++j)
                sum += mat[static_cast<size_t>(i) * N + j];
        benchmark::DoNotOptimize(sum);
    }
    state.SetItemsProcessed(state.iterations() * static_cast<int64_t>(N) * N);
}

BENCHMARK(BM_MatrixTraversal)
    ->Repetitions(10)
    ->ReportAggregatesOnly(false)
    ->Unit(benchmark::kMillisecond);
