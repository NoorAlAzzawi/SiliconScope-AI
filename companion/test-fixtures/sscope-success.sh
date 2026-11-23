#!/bin/sh
# Mock sscope binary: success path.
# Emits progress on stderr, results + session on stdout, exits 0.
# Uses --server + --api-key flags, so no Keychain or config.json access occurs.
echo "running BM_cpu_integer_lcg..." >&2
echo "BM_cpu_integer_lcg  mean=2.07ns  stddev=0.21ns  min=1.97ns  max=2.84ns"
echo "running BM_cpu_float_trig..." >&2
echo "BM_cpu_float_trig  mean=50.84ns  stddev=22.50ns  min=26.76ns  max=117.46ns"
echo "running BM_memory_seq_memcpy..." >&2
echo "BM_memory_seq_memcpy  mean=693026.08ns  stddev=96900.83ns  min=570358.09ns  max=1005701.84ns"
echo "running BM_memory_rand_chase..." >&2
echo "BM_memory_rand_chase  mean=5286.13ns  stddev=3142.56ns  min=4583.00ns  max=22167.00ns"
echo "running BM_thread_scaling..." >&2
echo "BM_thread_scaling  mean=3.34ns  stddev=0.41ns  min=2.95ns  max=4.67ns"
echo "Imported session a1b2c3d4-e5f6-7890-abcd-ef1234567890  cases=5"
exit 0
