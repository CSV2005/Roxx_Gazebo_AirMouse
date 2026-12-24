"""Receive-only MAVLink endpoint and ROS-only FUEL setpoint previews."""

from collections import deque
import json
import math
import time

import numpy as np
import rclpy
from rclpy.node import Node
from rclpy.qos import qos_profile_sensor_data
from rclpy.executors import ExternalShutdownException
from geometry_msgs.msg import PoseStamped
from nav_msgs.msg import Odometry
from quadrotor_msgs.msg import PositionCommand
from sensor_msgs.msg import Image, LaserScan, PointCloud2
from sensor_msgs_py.point_cloud2 import create_cloud_xyz32
from std_msgs.msg import Float32, String, UInt8, UInt8MultiArray

from .transport import Receiver
from .core import (
    Freshness,
    PacketWriter,
    heading,
    mav,
    preview,
    quaternion_product,
    rotation,
    rpy_quat,
    scan_points,
    stamp,
    swap_axes,
    usable_range,
    xyz,
)


class Bridge(Node):
    def __init__(self):
        super().__init__("airmouse_telemetry")
        def param(k, v):
            return self.declare_parameter(k, v).value

        self.system = param("system_id", 1)
        self.component = param("component_id", 1)
        self.flow_id = param("flow_id", 0)
        self.range_id = param("range_id", 0)
        self.scan_frame = param("scan_frame", "laser")
        mount = list(param("lidar_xyz_rpy", [0.0] * 6))
        if len(mount) != 6 or not all(map(math.isfinite, mount)):
            raise ValueError("Use six finite mounting values in metres and radians")
        self.offset, self.mount = np.array(mount[:3]), rpy_quat(*mount[3:])
        device = param("serial_device", "disabled")
        self.rx = Receiver(
            param("udp_port", 14660),
            "" if device == "disabled" else device,
            param("serial_baud", 115200),
        )
        self.reader = mav.MAVLink(None)
        self.reader.robust_parsing = True
        self.writer = PacketWriter(191, mav.MAV_COMP_ID_ONBOARD_COMPUTER)
        self.health = Freshness()
        self.history = deque(maxlen=120)
        self.attitude = self.position = self.last_pair = None
        self.cmd = None
        self.start = time.monotonic()
        self.counts = dict(poses=0, scans=0, previews=0, rejected=0)

        def pub(kind, key):
            return self.create_publisher(kind, "/airmouse/" + key, 5)

        self.odom = pub(Odometry, "fuel_odom")
        self.cloud = pub(PointCloud2, "lidar_cloud")
        self.origin = pub(PoseStamped, "lidar_pose")
        self.flow = pub(UInt8, "flow_quality")
        self.rng = pub(Float32, "down_range_m")
        self.preview = pub(UInt8MultiArray, "mavlink_preview")
        self.status = pub(String, "status")
        self.create_subscription(LaserScan, "/scan", self.scan, qos_profile_sensor_data)
        self.create_subscription(
            Image, "/pcl_render_node/depth", self.depth, qos_profile_sensor_data
        )
        self.create_subscription(PositionCommand, "/planning/pos_cmd", self.command, 1)
        self.create_timer(0.005, self.read)
        self.create_timer(0.05, self.tick)
        self.create_timer(0.25, self.report)
        self.get_logger().info(f"MAVLink RX only on {self.rx.description}. Previews stay in ROS.")

    def destroy_node(self):
        self.rx.close()
        super().destroy_node()

    def read(self):
        changed = False
        for _ in range(64):
            try:
                data = self.rx.receive()
            except OSError as err:
                self.get_logger().error(
                    f"Telemetry disconnected: {err}", throttle_duration_sec=5.0
                )
                self.health.times.clear()
                break
            if not data:
                break
            try:
                packets = self.reader.parse_buffer(data) or ()
            except (mav.MAVError, ValueError, IndexError):
                self.counts["rejected"] += 1
                continue
            for m in packets:
                if (m.get_srcSystem(), m.get_srcComponent()) != (self.system, self.component):
                    self.counts["rejected"] += 1
                    continue
                now = time.monotonic()
                kind = m.get_type()
                if kind == "HEARTBEAT":
                    self.health.mark(
                        "heartbeat", now, m.autopilot == mav.MAV_AUTOPILOT_ARDUPILOTMEGA
                    )
                elif kind == "OPTICAL_FLOW" and m.sensor_id == self.flow_id:
                    self.flow.publish(UInt8(data=m.quality))
                    self.health.mark("flow", now, m.quality > 0)
                elif kind == "DISTANCE_SENSOR" and m.id == self.range_id:
                    ok = usable_range(m)
                    self.health.mark("range", now, ok)
                    if ok:
                        self.rng.publish(Float32(data=m.current_distance * 0.01))
                elif kind in ("LOCAL_POSITION_NED", "ATTITUDE"):
                    if kind == "ATTITUDE":
                        self.attitude = (m, now)
                    else:
                        self.position = (m, now)
                    changed = True
        if changed and self.attitude and self.position:
            self.pose()

    def pose(self):
        (p, tp), (a, ta) = self.position, self.attitude
        pair = p.time_boot_ms, a.time_boot_ms
        if self.last_pair and any(
            ((v - old) & 0xFFFFFFFF) >= 0x80000000 for v, old in zip(pair, self.last_pair)
        ):
            return
        if self.last_pair and p.time_boot_ms == self.last_pair[0]:
            return
        if abs(tp - ta) > 0.08 or abs(p.time_boot_ms - a.time_boot_ms) > 80:
            return
        if not all(map(math.isfinite, (p.x, p.y, p.z, p.vx, p.vy, p.vz, a.roll, a.pitch, a.yaw))):
            self.health.mark("pose", tp, False)
            return
        self.last_pair = pair
        msg = Odometry()
        msg.header.stamp = self.get_clock().now().to_msg()
        msg.header.frame_id = "world"
        # FUEL reads world-frame linear velocity directly from twist.
        msg.child_frame_id = "base_link"
        pt = msg.pose.pose.position
        pt.x, pt.y, pt.z = swap_axes(p.x, p.y, p.z)
        vel = msg.twist.twist.linear
        vel.x, vel.y, vel.z = swap_axes(p.vx, p.vy, p.vz)
        q = rpy_quat(a.roll, -a.pitch, heading(a.yaw))
        rot = msg.pose.pose.orientation
        rot.x, rot.y, rot.z, rot.w = q
        self.history.append((stamp(msg.header), np.asarray(xyz(pt)), q))
        self.odom.publish(msg)
        self.health.mark("pose", min(tp, ta))
        self.counts["poses"] += 1

    def recent(self, header, limit):
        return -0.02 <= self.get_clock().now().nanoseconds * 1e-9 - stamp(header) <= limit

    def scan(self, msg):
        now = time.monotonic()
        self.health.mark("scan", now, False)
        if (
            not self.history
            or msg.header.frame_id != self.scan_frame
            or not self.recent(msg.header, 0.4)
        ):
            return
        if not 1 <= len(msg.ranges) <= 20000 or not math.isfinite(msg.time_increment):
            return
        mid = stamp(msg.header) + 0.5 * (len(msg.ranges) - 1) * msg.time_increment
        ts, pos, q = min(self.history, key=lambda pose: abs(pose[0] - mid))
        if abs(mid - ts) > 0.08:
            return
        center = pos + rotation(q) @ self.offset
        orient = quaternion_product(q, self.mount)
        pts = scan_points(
            msg.ranges,
            msg.angle_min,
            msg.angle_increment,
            msg.range_min,
            msg.range_max,
            center,
            orient,
        )
        if not len(pts) or not np.isfinite(pts).all():
            return
        pose = PoseStamped()
        pose.header.frame_id = "world"
        pose.header.stamp = msg.header.stamp
        p = pose.pose.position
        p.x, p.y, p.z = map(float, center)
        r = pose.pose.orientation
        r.x, r.y, r.z, r.w = orient
        self.origin.publish(pose)
        self.cloud.publish(create_cloud_xyz32(pose.header, pts))
        self.health.mark("scan", now)
        self.counts["scans"] += 1

    def depth(self, msg):
        self.health.mark(
            "depth",
            time.monotonic(),
            msg.encoding in ("16UC1", "32FC1")
            and msg.width == 640
            and msg.height == 480
            and msg.step > 0
            and len(msg.data) == msg.step * msg.height
            and self.recent(msg.header, 0.4),
        )

    def command(self, msg):
        self.cmd = msg
        self.health.mark(
            "command",
            time.monotonic(),
            msg.header.frame_id == "world"
            and msg.trajectory_id > 0
            and msg.trajectory_flag == 1
            and self.recent(msg.header, 0.2)
            and all(math.isfinite(v) and abs(v) < 1e6 for v in (*xyz(msg.position), msg.yaw)),
        )

    def tick(self):
        now = time.monotonic()
        if self.health.missing(now):
            return
        msg = preview(
            self.writer.codec,
            int((now - self.start) * 1000),
            xyz(self.cmd.position),
            self.cmd.yaw,
            self.system,
            self.component,
        )
        self.preview.publish(UInt8MultiArray(data=list(self.writer.encode(msg))))
        self.counts["previews"] += 1

    def report(self):
        self.status.publish(
            String(
                data=json.dumps(
                    dict(
                        **self.counts,
                        missing=self.health.missing(time.monotonic()),
                        transmit=False,
                    )
                )
            )
        )


def run(cls):
    rclpy.init()
    node = cls()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


def main():
    run(Bridge)
