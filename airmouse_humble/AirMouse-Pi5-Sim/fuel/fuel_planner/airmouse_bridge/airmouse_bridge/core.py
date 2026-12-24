"""Frame conversions and data checks independent of ROS."""

import math
from math import sin, cos, pi
import numpy as np
from pymavlink.dialects.v20 import ardupilotmega as mav


def xyz(v):
    return (v.x, v.y, v.z)


def swap_axes(x, y, z):
    """NED <-> ENU with coincident origins."""
    return y, x, -z


def heading(yaw):
    return math.remainder(pi / 2 - yaw, 2 * pi)


def rpy_quat(roll, pitch, yaw):
    cr, cp, cy = map(cos, (roll / 2, pitch / 2, yaw / 2))
    sr, sp, sy = map(sin, (roll / 2, pitch / 2, yaw / 2))
    return (
        sr * cp * cy - cr * sp * sy,
        cr * sp * cy + sr * cp * sy,
        cr * cp * sy - sr * sp * cy,
        cr * cp * cy + sr * sp * sy,
    )


def rotation(q):
    x, y, z, w = q
    return np.array(
        [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ]
    )


def quaternion_product(a, b):
    x, y, z, w = a
    i, j, k, h = b
    return (
        w * i + x * h + y * k - z * j,
        w * j + y * h + z * i - x * k,
        w * k + z * h + x * j - y * i,
        w * h - x * i - y * j - z * k,
    )


def scan_points(ranges, angle, step, low, high, origin, q):
    """One pose per scan. Ignore no-return rays instead of inventing walls."""
    if not all(map(math.isfinite, (angle, step, low, high))) or step == 0 or not 0 <= low < high:
        return np.empty((0, 3), dtype=np.float32)
    r = np.asarray(ranges, dtype=float)
    ids = np.flatnonzero(np.isfinite(r) & (r >= low) & (r < high) & (r > 0))
    theta = angle + step * ids
    x, y = r[ids] * np.cos(theta), r[ids] * np.sin(theta)
    return (origin + np.column_stack([x, y, np.zeros_like(x)]) @ rotation(q).T).astype("f4")


def stamp(header):
    return header.stamp.sec + 1e-9 * header.stamp.nanosec


class Freshness:
    # Software test deadlines in seconds. No flight qualification is implied.
    limits = dict(heartbeat=2.0, pose=0.25, flow=0.5, range=0.5, scan=0.5, depth=0.5, command=0.2)

    def __init__(self):
        self.times = {}

    def mark(self, name, now, good=True):
        if good:
            self.times[name] = now
        else:
            self.times.pop(name, None)

    def missing(self, now):
        return [
            k
            for k, ttl in self.limits.items()
            if k not in self.times or not 0 <= now - self.times[k] <= ttl
        ]


def usable_range(msg):
    return (
        msg.orientation == mav.MAV_SENSOR_ROTATION_PITCH_270
        and 0 < msg.min_distance <= msg.current_distance <= msg.max_distance < 65535
        and msg.signal_quality != 1
    )


def preview(encoder, boot_ms, position, yaw, system, component):
    # Use position and yaw only. Ignore velocity, acceleration and yaw rate.
    mask = 0x38 | 0x1C0 | 0x800
    return encoder.set_position_target_local_ned_encode(
        boot_ms & 0xFFFFFFFF,
        system,
        component,
        mav.MAV_FRAME_LOCAL_NED,
        mask,
        *swap_axes(*position),
        0.0,
        0.0,
        0.0,
        0.0,
        0.0,
        0.0,
        heading(yaw),
        0.0,
    )


class PacketWriter:
    def __init__(self, system, component):
        self.codec = mav.MAVLink(self, srcSystem=system, srcComponent=component)
        self.packet = None

    def write(self, buf):
        self.packet = bytes(buf)

    def encode(self, msg):
        self.codec.send(msg)
        return self.packet
