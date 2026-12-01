// bench_candidate.cpp — column-major matrix traversal (candidate)
// Visits all elements of a 1024×1024 uint32_t matrix in column-major order,
// reversing the loop nesting relative to the baseline.  Every step strides
// N elements (N×4 = 4096 bytes) in physical memory, defeating the hardware
// prefetcher and causing a cache miss on nearly every access.
//
// Build:
//   clang++ -std=c++17 -O2 -DNDEBUG -isystem $(brew --prefix google-benchmark)/include \
//     bench_candidate.cpp -L$(brew --prefix google-benchmark)/lib \
//     -lbenchmark -lbenchmark_main -o bench_candidate
//
// Run:
//   ./bench_candidate --benchmark_repetitions=10 \
//     --benchmark_out=candidate.json --benchmark_out_format=json

#include <benchmark/benchmark.h>
#include <cstdint>
#include <numeric>
#include <vector>

static constexpr int N = 1024;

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
        // Candidate: column-major — outer loop over columns, inner over rows.
        // Access pattern: mat[0], mat[N], mat[2N], ..., mat[(N-1)N], mat[1], ...
        // Each step strides N elements (4096 bytes) in physical memory,
        // defeating the L1/L2 hardware prefetcher and causing frequent cache misses.
        for (int j = 0; j < N; ++j)
            for (int i = 0; i < N; ++i)
                sum += mat[static_cast<size_t>(i) * N + j];
        benchmark::DoNotOptimize(sum);
    }
    state.SetItemsProcessed(state.iterations() * static_cast<int64_t>(N) * N);
}

BENCHMARK(BM_MatrixTraversal)
    ->Repetitions(10)
    ->ReportAggregatesOnly(false)
    ->Unit(benchmark::kMillisecond);
