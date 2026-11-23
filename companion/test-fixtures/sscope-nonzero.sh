#!/bin/sh
# Mock sscope binary: non-zero exit (simulates workload failure).
echo "running BM_cpu_integer_lcg..." >&2
echo "BM_cpu_integer_lcg  mean=2.07ns  stddev=0.21ns  min=1.97ns  max=2.84ns"
echo "sscope: workload BM_cpu_float_trig failed: division by zero" >&2
echo "sscope: 1 workload(s) failed" >&2
exit 1
