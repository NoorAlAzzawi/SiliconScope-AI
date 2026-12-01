// checksum_verify.cpp — proves both traversal orders produce the same sum.
// Compile and run before the benchmark to confirm correctness.
//
//   clang++ -std=c++17 -O2 checksum_verify.cpp -o checksum_verify && ./checksum_verify

#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    static constexpr int N = 1024;
    std::vector<uint32_t> mat(N * N);
    std::iota(mat.begin(), mat.end(), 1u);

    uint64_t row_sum = 0;
    for (int i = 0; i < N; ++i)
        for (int j = 0; j < N; ++j)
            row_sum += mat[static_cast<size_t>(i) * N + j];

    uint64_t col_sum = 0;
    for (int j = 0; j < N; ++j)
        for (int i = 0; i < N; ++i)
            col_sum += mat[static_cast<size_t>(i) * N + j];

    std::cout << "row-major sum: " << row_sum << "\n";
    std::cout << "col-major sum: " << col_sum << "\n";
    if (row_sum == col_sum) {
        std::cout << "MATCH — both traversals produce the same checksum.\n";
        return 0;
    } else {
        std::cout << "MISMATCH — sums differ, something is wrong.\n";
        return 1;
    }
}
