# AirMouse six-survivor Gazebo simulation

This source package contains the modified FUEL ROS 2 workspace, ArduPilot SITL mission integration, Gazebo maze and mannequin models, simulated OAK-D Lite RGB-D detector, SLAM display, ROXX GCS frontend and desktop source, and the full-length GCS recorder. The ready-built GCS in gcs/dist works offline.

## Run on Ubuntu 24.04

Install ROS 2 Jazzy (including its apt repository), Node.js 22.12+ with npm, and Ubuntu build tools. Use a Linux machine with Gazebo Ogre2 rendering support, including software EGL for a headless machine. Allow internet access during setup. From the extracted directory run:

```bash
bash setup.sh
SHOW_GCS=1 bash run.sh
```

Omit SHOW_GCS=1 for a headless recording. The recorder connects to the local competition GCS and clicks Start mission. Run one instance at a time. On x86-64 the setup script downloads the pinned ArduCopter SITL executable; on ARM64 supply a native SITL build with ARDUCOPTER=/absolute/path/to/arducopter. To build it, use the ArduPilot Copter-4.6.3 source with submodules and its documented Linux build prerequisites, then run ./waf configure --board sitl and ./waf copter. The resulting executable is build/sitl/bin/arducopter. Do not point this harness at a real flight controller.

Live progress is written to runs/<timestamp>-<pid>.log. The adjacent .mp4 contains the real-time screen capture. Inside the run directory look for result.json (including landing and disarm), detections.ndjson, S*-first.jpg, telemetry.csv, Gazebo frame counts in tags.json, SLAM and FUEL logs, and the ArduPilot onboard log. Separate launcher logs record Gazebo, the ROS bridge and the browser. A successful exploration and return alone does not validate the six grid references. Compare the estimated tags to the figure independently.

## Components and assumptions

- fuel/scripts/annex5/mission.py runs ArduCopter's internal 1.5 kg quad dynamics, EKF, MAVLink setpoints, SLAM Toolbox and FUEL-assisted corridor routing. GZ_PARTITION and the local ROS domain isolate the camera bridge. Gazebo provides the environment and RGB-D camera; ArduCopter advances flight dynamics. Lidar, flow and range use the existing simulator models. People are visual mannequins; the simulation does not test body contact or propeller clearance around people.
- fuel/scripts/annex5/gazebo/maze.sdf is ready to load. worldgen.py regenerates it from the traced Annexure 5 Figure 2 wall segments and the six red-dot centres. Grid references are C4, H2, L3, C10, H9 and N10 for S1 through S6 with the GCS's lower-left origin.
- camera_node.py receives time-matched Gazebo RGB and depth images. vision.py identifies each mannequin by its different coloured jacket, back-projects jacket pixels through the camera intrinsics, transforms to the estimated map pose and consolidates repeated observations. The detector does not read the mannequin coordinates. This tests visual tagging and localisation; general human detection requires a different detector.
- The map-progress percentage and the automatic return condition use the simulation's independent reachability score. Neither is a field-deployment stopping criterion. Replay timing and routes vary between runs.
- gcs/ contains the modified ROXX GCS. To rebuild the bundled frontend, run npm ci and npm run build inside gcs. recorder/record.cjs relays local simulation snapshots to that screen, captures it in Chromium and encodes with FFmpeg.
- FUEL's licence is included in fuel/LICENSE. External toolchains and the autopilot binary are installed during setup. The source was exercised with a Jazzy Linux simulator and a Mac-hosted browser. The single-machine Linux launcher is a portable adaptation.

## YOLOv8 person mode

Install the optional detector in the same environment after setup:

    .venv/bin/python -m pip install 'ultralytics>=8.3,<9'
    export YOLO_WEIGHTS=/absolute/path/to/yolov8n.pt
    SHOW_GCS=1 bash run.sh

Supply a local Ultralytics YOLOv8 COCO detection checkpoint. This selects YOLO instead of jacket recognition for the Gazebo RGB-D pipeline. IDs P1, P2, etc. are assigned from repeated map observations. Check the resulting grid coordinates against the six reference locations; six IDs alone do not establish six distinct people. Simple geometric mannequins may not be recognised by a pretrained human detector.

For camera bench testing, start your DepthAI ROS driver with **rectified centre colour and stereo depth aligned to that colour stream**, and publish the calibrated optical-frame transform and local SLAM pose. Use the actual topic names from your driver:

    source /opt/ros/jazzy/setup.bash
    source fuel/install/setup.bash
    .venv/bin/python fuel/scripts/annex5/gazebo/oak_person_node.py --ros-args \
      -r rgb/image_rect:=/YOUR_RECTIFIED_COLOR_TOPIC \
      -r depth/aligned:=/YOUR_COLOR_ALIGNED_DEPTH_TOPIC \
      -r rgb/camera_info:=/YOUR_RECTIFIED_COLOR_INFO_TOPIC

This node publishes annotated JPEGs and /airmouse/survivors as a JSON list in std_msgs/String. The hardware mission supervisor must incorporate that list into the survivors field of /airmouse/gcs_telemetry; Gazebo mission.py already incorporates its detector output. Use only one publisher for the GCS camera topic. The included H-Flow and MAVLink flight integration is SITL code. Configure and verify the physical H-Flow, transforms, FC transport and failsafes separately before any aircraft use. YOLO accuracy, onboard compute latency and hardware integration have not been validated.
