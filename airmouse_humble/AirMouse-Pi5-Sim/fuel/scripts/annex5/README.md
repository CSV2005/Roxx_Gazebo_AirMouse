# AirMouse office SITL run

ArduCopter 4.6.3 ran its internal quad model in GUIDED on isolated loopback MAVLink. GPS1_TYPE was zero. Both EKF3 IMUs reported optical flow fusion. The optical flow and rangefinder are simulated H-Flow equivalents. Sensor positions are coincident in this model, with a levelled XY laser and forward depth centre row. The office.pcd walls repeat vertically. The run uses the standard SITL quad dynamics at approximately 1.30 m height. It does not identify custom airframe mass or motor parameters.

SLAM Toolbox uses scans and the flow-aided EKF odometry to estimate map-to-odom. FUEL uses that corrected pose and the occupancy grid accumulated from the laser and simulated depth. This planar mode expands observed walls vertically in FUEL. Planner starts use measured state at replans. The tracker follows FUEL splines and applies observed-space and clearance checks before converting velocity and yaw to LOCAL_NED. Ground truth generates virtual observations and independently scores them.

At 106.028 s after trigger the range rays had seen every reachable 10 cm cell at the flight layer. Reachability uses the connected component around takeoff with at least 0.35 m centre clearance. FUEL reported no coverable frontier at about 106.4 s. Telemetry showed 83 distinct splines used, 1,115 laser scans, 2,358 setpoints, and 0.888 m minimum sampled horizontal centre-to-wall distance in flight. The recording is a telemetry replay from airborne initialization through the completion hold. Landing and disarm are logged afterward.

## Reproduction

Build this checkout on Ubuntu 24.04 using scripts/build_jazzy.sh. Source ROS Jazzy and install/setup.bash. Install ros-jazzy-slam-toolbox, python3-scipy, python3-opencv, python3-yaml and the pymavlink dependency in AIRMOUSE.md. Use the official [4.6.3 SITL executable](https://firmware.ardupilot.org/Copter/stable-4.6.3/sitl/arducopter) and the [matching copter parameters](https://raw.githubusercontent.com/ArduPilot/ardupilot/Copter-4.6.3/Tools/autotest/default_params/copter.parm). The executable SHA-256 was f7c9fdf90ea26f5188601b0bdf74ad22cbb0156e8883745d9f423dd0c0560f08. On ARM64 this run used x86-64 emulation with Ubuntu's AMD64 cross runtime loader. The mission starts its own SITL process and uses a fresh output directory.

```bash
python3 -u scripts/sitl/mission.py /absolute/path/to/arducopter /absolute/path/to/copter.parm run-office
python3 scripts/sitl/render.py run-office office-4x.mp4 4
```

The renderer needs Pillow, NumPy and ffmpeg. The archive of run evidence includes the mission console, planner and SLAM logs, synchronized map snapshots, raw flight logs and telemetry.
