#!/bin/sh
# Mock sscope binary: exits 0 but emits no "Imported session" line.
echo "running BM_cpu_integer_lcg..." >&2
echo "BM_cpu_integer_lcg  mean=2.07ns  stddev=0.21ns  min=1.97ns  max=2.84ns"
exit 0
