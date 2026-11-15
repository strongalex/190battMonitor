#!/bin/bash
# Build the sketch for this PC and run it against the simulated rack.
# Needs g++. No Arduino tools or hardware required.
set -e
cd "$(dirname "$0")"
mkdir -p build
FLAGS="-std=c++17 -O1 -g -Wall -Wextra -Ishim -I."
g++ $FLAGS -fPIC -shared -fno-gnu-unique -x c++ -include Arduino.h ../batt_monitor/batt_monitor.ino -o build/fw.so
g++ $FLAGS -rdynamic test_firmware.cpp sim.cpp -ldl -o build/test_firmware
./build/test_firmware ./build/fw.so
