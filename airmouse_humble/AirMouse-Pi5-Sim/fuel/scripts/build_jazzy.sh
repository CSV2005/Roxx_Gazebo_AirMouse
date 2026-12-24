#!/usr/bin/env bash
# Build in an isolated workspace rooted at this checkout, from any directory.
set -eo pipefail
cd "$(dirname "$0")/.."
source /opt/ros/humble/setup.bash
export CMAKE_BUILD_PARALLEL_LEVEL="${CMAKE_BUILD_PARALLEL_LEVEL:-2}"
export MAKEFLAGS="-j${CMAKE_BUILD_PARALLEL_LEVEL}"
colcon build --base-paths fuel_planner ros2_compat uav_simulator \
    --parallel-workers "${FUEL_WORKERS:-2}" \
    --cmake-args -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF
