"""Synthetic telemetry peer and planar scanner for the stock office only."""

from math import atan2, hypot, pi
from pathlib import Path
import socket
import time

from ament_index_python.packages import get_package_share_directory
import numpy as np
from nav_msgs.msg import Odometry
from rclpy.node import Node
from sensor_msgs.msg import LaserScan
from std_msgs.msg import Bool

from .bridge import run
from .core import heading, mav, PacketWriter, rotation, swap_axes, xyz


class Office(Node):
    def __init__(self):
        super().__init__("office_sensors")
        self.dest = ("127.0.0.1", self.declare_parameter("udp_port", 14660).value)
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.writer = PacketWriter(1, 1)
        self.start = time.monotonic()
        self.last = None
        self.pause_flow = False
        path = Path(get_package_share_directory("map_generator")) / "resource" / "office.pcd"
        with path.open() as src:
            for line in src:
                if line.strip() == "DATA ascii":
                    break
            else:
                raise ValueError("Expected the stock ASCII office.pcd")
            self.points = np.loadtxt(src, usecols=(0, 1, 2), dtype="f4")
        self.scans = self.create_publisher(LaserScan, "/scan", 3)
        self.create_subscription(Odometry, "/state_ukf/odom", self.odom, 1)
        self.create_subscription(Bool, "/airmouse/test/pause_flow", self.pause, 1)
        self.create_timer(0.5, self.heartbeat)
        self.create_timer(0.02, self.telemetry)
        self.create_timer(0.125, self.scan)

    def pause(self, msg):
        self.pause_flow = msg.data

    def odom(self, msg):
        self.last = msg, time.monotonic()

    def send(self, *messages):
        self.sock.sendto(b"".join(self.writer.encode(m) for m in messages), self.dest)

    def heartbeat(self):
        self.send(
            self.writer.codec.heartbeat_encode(
                mav.MAV_TYPE_QUADROTOR,
                mav.MAV_AUTOPILOT_ARDUPILOTMEGA,
                0,
                0,
                mav.MAV_STATE_STANDBY,
            )
        )

    def state(self):
        if self.last is None or time.monotonic() - self.last[1] > 0.1:
            return None
        msg = self.last[0]
        p = msg.pose.pose
        return np.array(xyz(p.position)), rotation((*xyz(p.orientation), p.orientation.w)), msg

    def telemetry(self):
        state = self.state()
        if state is None:
            return
        pos, r, msg = state
        now = int((time.monotonic() - self.start) * 1000)
        codec = self.writer.codec
        v = xyz(msg.twist.twist.linear)
        roll = atan2(r[2, 1], r[2, 2])
        pitch = atan2(-r[2, 0], hypot(r[0, 0], r[1, 0]))
        yaw = atan2(r[1, 0], r[0, 0])
        # Idealised level floor at world z = 0. This is a transport fixture.
        cm = max(0, min(65535, round(100 * pos[2] / max(0.01, r[2, 2]))))
        frames = [
            codec.local_position_ned_encode(now, *swap_axes(*pos), *swap_axes(*v)),
            codec.attitude_encode(now, roll, -pitch, heading(yaw), 0.0, 0.0, 0.0),
            codec.distance_sensor_encode(
                now,
                5,
                800,
                cm,
                mav.MAV_DISTANCE_SENSOR_LASER,
                0,
                mav.MAV_SENSOR_ROTATION_PITCH_270,
                255,
            ),
        ]
        if not self.pause_flow:
            body = r.T @ np.array(v)
            frames.append(
                codec.optical_flow_encode(now * 1000, 0, 0, 0, body[0], -body[1], 200, cm * 0.01)
            )
        self.send(*frames)

    def scan(self):
        state = self.state()
        if state is None:
            return
        pos, r, msg = state
        # Nearest visible point per azimuth bin in a thin slice of the office.
        rel = self.points - pos.astype("f4")
        plane = rel @ r.astype("f4")
        hits = plane[np.abs(plane[:, 2]) < 0.065]
        d = np.hypot(hits[:, 0], hits[:, 1])
        bins = 360
        angles = np.arctan2(hits[:, 1], hits[:, 0])
        idx = np.rint((angles + pi) * bins / (2 * pi)).astype(int) % bins
        good = (d > 0.15) & (d < 8.0)
        ranges = np.full(bins, np.inf, dtype="f4")
        np.minimum.at(ranges, idx[good], d[good])
        scan = LaserScan()
        scan.header.stamp = msg.header.stamp
        scan.header.frame_id = "laser"
        scan.angle_min = -pi
        scan.angle_increment = 2 * pi / bins
        scan.angle_max = pi - scan.angle_increment
        scan.scan_time = 0.125
        scan.range_min, scan.range_max = 0.15, 8.0
        scan.ranges = ranges.tolist()
        self.scans.publish(scan)


def main():
    run(Office)
