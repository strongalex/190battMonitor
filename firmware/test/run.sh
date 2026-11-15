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
fi
