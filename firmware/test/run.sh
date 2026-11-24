#!/bin/bash
# Build the sketch for this PC and run it against the simulated rack.
# Needs g++. No Arduino tools or hardware required.
set -e
cd "$(dirname "$0")"
mkdir -p build
FLAGS="-std=c++17 -O1 -g -Wall -Wextra -Ishim -I."
g++ $FLAGS -fPIC -shared -fno-gnu-unique -x c++ -include Arduino.h ../batt_monitor/batt_monitor.ino -o build/fw.so
g++ $FLAGS -rdynamic test_firmware.cpp sim.cpp -ldl -o build/test_firmware
if [ "$1" = "transcript" ]; then
  # sample monitor output for the desktop app's tests
  ./build/test_firmware ./build/fw.so --transcript > ../../desktop/tests/fixtures/firmware_transcript.txt
  echo "wrote desktop/tests/fixtures/firmware_transcript.txt"
else
  ./build/test_firmware ./build/fw.so
  # the hardware check sketch keeps its own copy of the site settings
  if ! cmp -s ../batt_monitor/config.h ../hw_check/config.h; then
    echo "hw_check/config.h differs from batt_monitor/config.h. Copy batt_monitor/config.h over it."
    exit 1
  fi
  g++ $FLAGS -fPIC -shared -fno-gnu-unique -x c++ -include Arduino.h ../hw_check/hw_check.ino -o build/hw_check.so
  g++ $FLAGS -rdynamic test_hw_check.cpp sim.cpp -ldl -o build/test_hw_check
  ./build/test_hw_check ./build/hw_check.so
  g++ $FLAGS -fPIC -shared -fno-gnu-unique -x c++ -include Arduino.h ../bench_lights/bench_lights.ino -o build/bench_lights.so
  g++ $FLAGS -rdynamic test_bench_lights.cpp sim.cpp -ldl -o build/test_bench_lights
  ./build/test_bench_lights ./build/bench_lights.so
fi
