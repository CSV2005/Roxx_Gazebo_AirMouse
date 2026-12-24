"""Receive-only streams. No serial port discovery or writes."""

import os
import socket
import termios
import tty


class Receiver:
    def __init__(self, port, device="", baud=115200):
        self.sock = None
        self.fd = None
        if not device:
            self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self.sock.bind(("127.0.0.1", port))
            self.sock.setblocking(False)
            self.description = str(self.sock.getsockname())
            return
        if not device.startswith("/dev/") or baud not in (57600, 115200, 230400, 460800, 921600):
            raise ValueError("Specify a /dev/ serial path and a supported baud rate")
        self.fd = os.open(device, os.O_RDONLY | os.O_NONBLOCK | os.O_NOCTTY)
        try:
            self.original = termios.tcgetattr(self.fd)
            attrs = termios.tcgetattr(self.fd)
            tty.cfmakeraw(attrs)  # Python 3.12 on Ubuntu 24.04
            attrs[2] &= ~(termios.CRTSCTS | termios.CSTOPB)
            attrs[2] |= termios.CLOCAL | termios.CREAD
            attrs[4] = attrs[5] = getattr(termios, "B" + str(baud))
            termios.tcsetattr(self.fd, termios.TCSANOW, attrs)
        except Exception:
            os.close(self.fd)
            raise
        self.description = f"{device} at {baud} baud"

    def receive(self):
        try:
            if self.sock is not None:
                return self.sock.recv(65535)
            return os.read(self.fd, 4096)
        except BlockingIOError:
            return b""

    def close(self):
        if self.sock is not None:
            self.sock.close()
        if self.fd is not None:
            try:
                termios.tcsetattr(self.fd, termios.TCSANOW, self.original)
            except termios.error:
                pass  # Device was disconnected.
            finally:
                os.close(self.fd)
                self.fd = None
