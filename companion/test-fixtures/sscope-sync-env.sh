#!/bin/sh
# Mock sscope binary: reports sync-env status to stderr (becomes progress events).
# Outputs [sync-mode: active] when both SSCOPE_SERVER_URL and SSCOPE_API_KEY are
# present and non-empty; [sync-mode: absent] otherwise.
# Used by runner unit tests to verify env var forwarding without exposing values.
if [ -n "$SSCOPE_SERVER_URL" ] && [ -n "$SSCOPE_API_KEY" ]; then
  echo "[sync-mode: active]" >&2
else
  echo "[sync-mode: absent]" >&2
fi
echo "BM_cpu_integer_lcg  mean=2.07ns  stddev=0.21ns  min=1.97ns  max=2.84ns"
echo "BM_cpu_float_trig  mean=50.84ns  stddev=22.50ns  min=26.76ns  max=117.46ns"
echo "BM_memory_seq_memcpy  mean=693026.08ns  stddev=96900.83ns  min=570358.09ns  max=1005701.84ns"
echo "BM_memory_rand_chase  mean=5286.13ns  stddev=3142.56ns  min=4583.00ns  max=22167.00ns"
echo "BM_thread_scaling  mean=3.34ns  stddev=0.41ns  min=2.95ns  max=4.67ns"
echo "Imported session a1b2c3d4-e5f6-7890-abcd-ef1234567890  cases=5"
exit 0
