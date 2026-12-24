#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")"
[ -r /opt/ros/humble/setup.bash ] || { echo 'Install ROS 2 Humble on Ubuntu 22.04 first.'; exit 1; }
sudo apt-get update
mapfile -t deps < fuel/scripts/jazzy-deps.txt
sudo apt-get install -y "${deps[@]}" ros-humble-ros-gzharmonic python3-gz-transport13 python3-gz-msgs10 ros-humble-slam-toolbox ros-humble-sensor-msgs-py python3-opencv python3-scipy python3-yaml python3-venv ffmpeg curl git
/usr/bin/python3 -m venv --system-site-packages .venv
.venv/bin/python -m pip install -r fuel/fuel_planner/airmouse_bridge/requirements.txt
export FUEL_WORKERS=1 CMAKE_BUILD_PARALLEL_LEVEL=1
bash fuel/scripts/build_jazzy.sh

mkdir -p sitl
# Build the same firmware release for the Pi's native architecture.
if [[ ! -d sitl/ardupilot/.git ]]; then
    git clone --branch Copter-4.6.3 --depth 1 --recurse-submodules --shallow-submodules https://github.com/ArduPilot/ardupilot.git sitl/ardupilot
fi
(
    cd sitl/ardupilot
    Tools/environment_install/install-prereqs-ubuntu.sh -y
    export PATH="$HOME/.local/bin:$HOME/venv-ardupilot/bin:$HOME/.venv-ardupilot/bin:$PATH"
    ./waf configure --board sitl
    ./waf copter -j1
)
cp sitl/ardupilot/build/sitl/bin/arducopter sitl/arducopter
cp sitl/ardupilot/Tools/autotest/default_params/copter.parm sitl/copter.parm
