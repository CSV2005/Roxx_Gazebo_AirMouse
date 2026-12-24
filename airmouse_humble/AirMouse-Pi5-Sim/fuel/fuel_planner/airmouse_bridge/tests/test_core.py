import math
import os
import pty
import select
import unittest

import numpy as np
from airmouse_bridge import core as c
from airmouse_bridge.transport import Receiver


class Checks(unittest.TestCase):
    def test_heading(self):
        self.assertAlmostEqual(c.heading(0), math.pi / 2)
        self.assertAlmostEqual(c.heading(math.pi / 2), 0.0)
        self.assertAlmostEqual(c.heading(-math.pi), -math.pi / 2)

    def test_attitude(self):
        # Independent basis matrices for NED -> ENU and FLU -> FRD.
        world = np.array([[0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]])
        body = np.diag([1.0, -1.0, -1.0])
        a = c.rotation(c.rpy_quat(0.3, 0.15, -0.7))
        b = c.rotation(c.rpy_quat(0.3, -0.15, c.heading(-0.7)))
        np.testing.assert_allclose(world @ a @ body, b, atol=1e-10)

    def test_mask_and_packet(self):
        w = c.PacketWriter(191, 191)
        m = c.preview(w.codec, 127, (2, 5, 1.2), math.pi / 2, 1, 1)
        packet = w.encode(m)
        self.assertEqual(packet[0], 0xFD)
        decoded = c.mav.MAVLink(None).parse_char(packet)
        self.assertEqual(decoded.get_msgId(), 84)
        self.assertEqual(decoded.type_mask, 2552)
        np.testing.assert_allclose(
            (decoded.x, decoded.y, decoded.z, decoded.yaw), (5.0, 2.0, -1.2, 0.0)
        )

    def test_scan(self):
        a = c.rpy_quat(0, 0, math.pi / 4)
        q = c.quaternion_product(a, a)
        pts = c.scan_points(
            [2, 1, 0, float("nan"), float("inf"), 0.01, 8],
            0.0,
            math.pi / 2,
            0.1,
            8,
            np.array([3.0, 4.0, 1.0]),
            q,
        )
        np.testing.assert_allclose(pts, [[3, 6, 1], [2, 4, 1]], atol=1e-6)

    def test_freshness(self):
        state = c.Freshness()
        for key in state.limits:
            state.mark(key, 1.0)
        self.assertFalse(state.missing(1.1))
        for key, ttl in state.limits.items():
            self.assertIn(key, state.missing(1.0 + ttl + 0.01))
            state.mark(key, 1.0, False)
            self.assertIn(key, state.missing(1.1))
            state.mark(key, 1.0)

    def test_downward(self):
        codec = c.mav.MAVLink(None)
        msg = codec.distance_sensor_encode(10, 10, 800, 140, 0, 0, 25, 255)
        self.assertTrue(c.usable_range(msg))
        msg.orientation = 0
        self.assertFalse(c.usable_range(msg))
        msg.orientation = 25
        msg.current_distance = 801
        self.assertFalse(c.usable_range(msg))

    def test_serial(self):
        master, slave = pty.openpty()
        try:
            rx = Receiver(0, os.ttyname(slave))
            try:
                writer = c.PacketWriter(1, 1)
                packet = writer.encode(writer.codec.heartbeat_encode(2, 3, 0, 0, 3))
                decoder = c.mav.MAVLink(None)
                os.write(master, packet[:4])
                self.assertTrue(select.select([rx.fd], [], [], 1)[0])
                self.assertIsNone(decoder.parse_char(rx.receive()))
                os.write(master, packet[4:])
                self.assertTrue(select.select([rx.fd], [], [], 1)[0])
                self.assertEqual(decoder.parse_char(rx.receive()).get_type(), "HEARTBEAT")
                self.assertFalse(select.select([master], [], [], 0.05)[0])
            finally:
                rx.close()
        finally:
            os.close(master)
            os.close(slave)
