# AirMouse Pi 5 simulation
Use 64-bit Ubuntu 24.04 with ROS 2 Jazzy installed. From this extracted directory run bash setup.sh once as a regular user with sudo access and internet. It builds FUEL and Copter-4.6.3 one job at a time. Then run bash run.sh. The mission starts automatically. The default headless run needs neither Node.js nor USB devices.

The 1.5 kg SITL quad uses simulated downward optical flow and range. The simulated A1 scans feed SLAM Toolbox. FUEL and the corridor controller use the estimated pose and observed occupancy grid. Gazebo renders the Annexure 5 world, STEP-derived frame and virtual RGB-D camera. ArduCopter supplies flight dynamics. Ground-truth visibility provides the simulator completion check.

On a graphical Pi desktop, view the running Gazebo world from another terminal:
    source /opt/ros/jazzy/setup.bash
    GZ_PARTITION=airmouse_rescue gz sim -g

Read runs/<run>.log during flight. At the end inspect runs/<run>/result.json for coverage, survivor tags, exit and disarm. For optional GCS recording install Node.js 22.12+, then run (cd recorder && npm ci && npx playwright install --with-deps chromium) before RECORD_GCS=1 SHOW_GCS=1 bash run.sh. See FULL-STACK.md for the detector details. Hardware bench procedures do not apply to this simulation.
