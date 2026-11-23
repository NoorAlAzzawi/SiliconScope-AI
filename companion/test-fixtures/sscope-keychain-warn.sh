#!/bin/sh
# Mock sscope binary: emits Keychain warning on stderr but succeeds.
# Verifies that Keychain warnings are not misclassified as errors.
echo "[sscope] Failed to read API key from Keychain (macOS error: -128)." >&2
echo "[sscope] Warning: backend is reachable but authentication failed." >&2
echo "         Pending sessions will not be retried until the API key is valid." >&2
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
echo "[sscope] Synchronization failed: authentication rejected (HTTP 401)." >&2
echo "Imported session a1b2c3d4-e5f6-7890-abcd-ef1234567890  cases=5"
exit 0
