set -e
python3 -u "$S/mission.py" /ap/run /ap/copter.parm "$R/$1" > "$R/$1.log" 2>&1
