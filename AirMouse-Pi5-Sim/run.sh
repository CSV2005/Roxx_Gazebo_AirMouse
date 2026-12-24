#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")"
root=$PWD
source /opt/ros/jazzy/setup.bash
source fuel/install/setup.bash
export AIRMOUSE_GAZEBO=1 GZ_PARTITION=airmouse_rescue ROS_DOMAIN_ID=118 ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST OPENBLAS_NUM_THREADS=1
unset ROS_STATIC_PEERS
exe=${ARDUCOPTER:-"$root/sitl/arducopter"}
[[ -x "$exe" && -s sitl/copter.parm ]] || { echo 'Missing ArduCopter SITL or sitl/copter.parm. See README.md.'; exit 1; }
s="$root/fuel/scripts/annex5"; run="$root/runs/$(date +%Y%m%d-%H%M%S)-$$"
mkdir -p "$root/runs"
echo "Mission data: $run"
pids=()
cleanup() {
    for p in "${pids[@]}"; do kill -TERM -- "-$p" 2>/dev/null || true; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM
setsid gz sim -s -r --headless-rendering "$s/gazebo/maze.sdf" >"$run-gazebo.log" 2>&1 & pids+=($!)
setsid ros2 run ros_gz_bridge parameter_bridge '/oak/image@sensor_msgs/msg/Image[gz.msgs.Image' '/oak/depth_image@sensor_msgs/msg/Image[gz.msgs.Image' '/world/airmouse/set_pose@ros_gz_interfaces/srv/SetEntityPose' >"$run-bridge.log" 2>&1 & pids+=($!)
# A new run directory is created by mission.py; the browser waits for its IDLE snapshot.
setsid "$root/.venv/bin/python" -u "$s/mission.py" "$exe" "$root/sitl/copter.parm" "$run" >"$run.log" 2>&1 & mission=$!; pids+=("$mission")
if [[ ${RECORD_GCS:-0} == 1 ]]; then
setsid node recorder/record.cjs "$run" >"$run-recorder.log" 2>&1 & recorder=$!; pids+=("$recorder")
wait -n -p finished "$mission" "$recorder"
if [[ $finished == "$mission" ]]; then wait "$recorder"; else wait "$mission"; fi
else
    while [[ ! -s "$run/status.json" ]]; do
        kill -0 "$mission" 2>/dev/null || { wait "$mission"; exit 1; }
        sleep 1
    done
    touch "$run/START_MISSION"
    wait "$mission"
fi
"$root/.venv/bin/python" - "$run/result.json" <<'PY'
import json,sys
from pathlib import Path
r=json.loads(Path(sys.argv[1]).read_text())
print(json.dumps(r,indent=2))
if not (r['disarmed'] and r['exited'] and r['observed']==r['reachable'] and len(r['survivors'])==6):
    sys.exit('Incomplete run: inspect the logs and detections before reporting success.')
PY
echo "Run results: $run/result.json"
