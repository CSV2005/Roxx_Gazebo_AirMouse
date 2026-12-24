#!/usr/bin/env bash
# One command: phase 1 FUEL exploration, phase 2 A* to the exit, with all views and reports.
cd "$HOME/airmouse_humble/AirMouse-Pi5-Sim" || exit 1
for f in airmouse_fixes.py airmouse_extras.py airmouse_rviz.sh; do
    [ -f "$HOME/Downloads/$f" ] || { echo "Missing ~/Downloads/$f"; exit 1; }
done
/usr/bin/python3 ~/Downloads/airmouse_fixes.py apply || exit 1      # mannequin avoidance
.venv/bin/python ~/Downloads/airmouse_extras.py apply || exit 1     # photos + A*
grep -q 'def seen_people' fuel/scripts/annex5/mission.py || /usr/bin/python3 ~/Downloads/patch_people.py || exit 1
/usr/bin/python3 - <<'PY' || exit 1
from pathlib import Path
p=Path('fuel/scripts/annex5/corridor.py'); s=p.read_text()
if 'PHASE 2' in s:
    print('Two-phase routing already applied.'); raise SystemExit
old_home="        goal=HOME;self.returning=True;m.tr.mode='Autonomous exit'\n"
old_step="    goal=astar(self.graph,a,goal)[1]  # next cell on the A* path\n"
if s.count(old_home)!=1 or s.count(old_step)!=1:
    raise SystemExit('corridor.py differs from what I expected; nothing changed.')
s=s.replace(old_home,"""        if m.tr.mode!='A* exit':print('PHASE 2: A* to the exit',flush=True)
        goal=HOME;self.returning=True;m.tr.mode='A* exit'
""")
s=s.replace(old_step,"""    if self.returning:  # PHASE 2: A*, flying each straight stretch in one go
        path=astar(self.graph,a,goal);end=1
        step=(path[1][0]-a[0],path[1][1]-a[1])
        while end+1<len(path) and (path[end+1][0]-path[end][0],path[end+1][1]-path[end][1])==step:end+=1
        goal=path[end]
    else:  # PHASE 1: FUEL-guided exploration, one cell at a time
        while prev[goal]!=a:goal=prev[goal]
""")
compile(s,str(p),'exec'); p.write_text(s); print('Two-phase routing applied.')
PY

pkill -9 -f "gz sim"; pkill -9 -f parameter_bridge; pkill -9 -f mission.py
pkill -9 -f arducopter; pkill -9 -f slam_toolbox; pkill -9 -f exploration_node
sleep 2
source /opt/ros/humble/setup.bash

pids=()
trap 'for p in "${pids[@]}"; do kill -- "-$p" 2>/dev/null; done' EXIT
trap 'exit 130' INT TERM
start=$(mktemp)
# views open after the mission starts
( sleep 8; GZ_PARTITION=airmouse_rescue exec setsid gz sim -g >/dev/null 2>&1 ) & pids+=($!)
( sleep 20; exec setsid bash ~/Downloads/airmouse_rviz.sh >/tmp/airmouse_rviz.log 2>&1 ) & pids+=($!)
[ -f ~/airmouse.rviz ] && { ( sleep 25; ROS_DOMAIN_ID=118 ROS_LOCALHOST_ONLY=1 exec setsid rviz2 -d ~/airmouse.rviz >/dev/null 2>&1 ) & pids+=($!); }
( echo "PHASE 1: FUEL exploration (takeoff takes about 30 s)"
  until find runs -maxdepth 1 -name '*.log' -newer "$start" -exec grep -l 'PHASE 2' {} + 2>/dev/null | grep -q .; do sleep 5; done
  echo "PHASE 2: exploration done, A* is flying to the exit" ) & watcher=$!

bash run.sh
status=$?
kill $watcher 2>/dev/null

run=$(find runs -mindepth 2 -maxdepth 2 -name result.json -newer "$start" -printf '%h\n' | head -n 1)
rm -f "$start"
[ -n "$run" ] || { echo "The mission did not finish. See the newest log in runs/."; exit 1; }
/usr/bin/python3 ~/Downloads/airmouse_fixes.py check "$run"
.venv/bin/python ~/Downloads/airmouse_extras.py report "$run" && xdg-open "$run/survivor_report.html" >/dev/null 2>&1
[ $status -eq 0 ] && echo "MISSION COMPLETE" || echo "run.sh reported a problem (see above)."
read -rp "Press Enter to close Gazebo and RViz..."
