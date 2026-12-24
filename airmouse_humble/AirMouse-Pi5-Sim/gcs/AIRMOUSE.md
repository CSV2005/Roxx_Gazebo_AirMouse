# NIDAR AirMouse competition station

Open the built dist/index.html or start the normal desktop app. The default screen is the PS2 competition station. The engineering workspace remains available for bench use at ?workspace=engineering. Build with npm ci and npm run build.

The competition station starts with an empty map, camera, and survivor list. Connect to rosbridge on the team's local network. The engineering simulator and GPS map run only in the engineering workspace. The competition view uses local system fonts.

## Companion interface

Publish these ROS 2 topics through rosbridge. Remap upstream ROS topics on the companion as needed. All map and marker coordinates must use the same calibrated map frame. For this station, the origin is the lower-left corner of the organiser's 15 m reference zone, positive x runs A to O and positive y runs 1 to 15. Confirm the axes and labelling convention against the organiser's reference before flight. The occupancy grid itself can have a translated and rotated origin. White cells are free, dark cells occupied, grey cells unknown.

| Topic | ROS 2 message | Purpose |
| --- | --- | --- |
| /map | nav_msgs/msg/OccupancyGrid | Onboard map in frame map. Unknown = -1, occupancy = 0–100. |
| /airmouse/map_pose | geometry_msgs/msg/PoseStamped | Current estimated vehicle position transformed into frame map. |
| /oak/rgb/image_raw/compressed | sensor_msgs/msg/CompressedImage | JPEG or PNG frames, standard rosbridge base64 data. |
| /airmouse/gcs_telemetry | std_msgs/msg/String | Full current mission snapshot encoded as JSON, refreshed at least once per second. |
| /airmouse/gcs_command | std_msgs/msg/String | Requests to the companion mission supervisor using the existing command topic. |

Example mission snapshot:

```json
{"missionState":"EXPLORE","missionSec":84,"progressPct":47.2,"survivors":[{"id":"S1","x":2.3,"y":5.1}]}
```

Use stable survivor IDs and accumulate the full list onboard. S1 above is in C6. Publish the flight time from takeoff and stop it at exit or termination. States supported are IDLE, ARM_TAKEOFF, ENTER_MAZE, EXPLORE, ASTAR_RTL, EXIT, LAND, DONE, ABORTED and TERMINATED. Send all final in-flight data before emitting the terminal snapshot. The GCS freezes its display on that snapshot. Start a new session by reopening the station before the next mission.

The outgoing command envelope contains command, params and ts. The competition command names are START_MISSION, ABORT and EMERGENCY_STOP. The bridge sending a request does not establish its execution. The onboard supervisor must implement and test all three, enforce its own preflight and failsafe conditions and publish the resulting state. GCS elapsed time and progress come from that supervisor. Stale streams are marked individually. The local link is retried if interrupted.

## Rulebook v2.2 verification scope

Rules 8.20–8.31 and the PS2 brief require a live GPS-denied display, autonomous 1 m grid tagging, single-operator supervision, local communications, and autonomous return through the entry. The mission view provides only start and confirmed safety actions. It receives its map, video, pose and survivor list throughout flight. It displays the 30-minute limit; timing enforcement belongs onboard.

Field acceptance still requires an end-to-end test with the team's camera, mapper, detector, command handler and aircraft. Verify setup within five minutes, launch from the two-foot square, reference grid alignment, six distinct confirmed tags, exit through the entry, final snapshot timing, and offline network isolation. Test abort, emergency stop, low battery, loss of link, geofence and recall with the team's simulator before hardware testing. The GCS cannot certify aircraft weight, guards, autonomy, localisation accuracy or organiser scoring.
