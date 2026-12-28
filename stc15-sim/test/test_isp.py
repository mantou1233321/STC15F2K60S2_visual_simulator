"""Hardware-free ISP tests. Run from stc15-sim with python -m unittest discover -s test."""
import time
import unittest
from unittest.mock import Mock, patch

import isp_server as isp


class FakeChip(isp.Programmer):
    """Use stcgal's real erase, write and option packets, replacing the serial link."""
    magic = 0xf408
    reject = False

    def connect(self):
        self.ser = Mock()
        data = bytearray(38)
        data[0] = 0x50
        data[7] = 1
        data[8:12] = (12000000).to_bytes(4, 'big')
        data[17:19] = b'\x72A'
        data[20:22] = self.magic.to_bytes(2, 'big')
        self.status_packet = bytes(data)
        self.initialize_model()
        self.packets = []
        FakeChip.last = self

    def handshake(self):
        self.trim_value = (1, 1)
        self.trim_frequency = 12000000

    def write_packet(self, data):
        self.packets.append(data)

    def read_packet(self):
        op = self.packets[-1][0]
        if op == 3:
            return bytes([3] + [1] * 7)
        if self.reject:
            return b'\x00'
        return bytes([2 if op == 0x22 else op, 0x54])


class TestISP(unittest.TestCase):
    def setUp(self):
        isp.current = None
        self.enter = patch.multiple(isp, Programmer=FakeChip, ports=lambda: {'mock': 'Mock'})
        self.enter.start()
        self.addCleanup(self.enter.stop)
        FakeChip.magic, FakeChip.reject = 0xf408, False
        self.body = dict(port='mock', image='b29080fc', clock=0)

    def wait(self, state):
        for _ in range(200):
            if isp.current.status['state'] == state:
                return
            time.sleep(0.01)
        self.fail(isp.current.status)

    def test_invalid(self):
        for change in [dict(port='missing'), dict(image=''), dict(image='ff'), dict(clock=-1),
                       dict(image='00' * (isp.LIMIT + 1))]:
            with self.assertRaises(ValueError):
                isp.command('/isp/probe', {**self.body, **change})

    def test_detect_confirm_write(self):
        job = isp.command('/isp/probe', self.body)
        self.wait('ready')
        chip = FakeChip.last
        self.assertEqual(chip.packets, [])
        for action, args in [('write', {}), ('probe', self.body)]:
            with self.assertRaises(ValueError):
                isp.command('/isp/' + action, args)
        isp.command('/isp/write', job)
        self.wait('done')
        self.assertEqual(chip.packets[0][:2], b'\x03\x00')
        self.assertEqual(chip.packets[1][5:], bytes.fromhex(self.body['image']) + b'\xff' * 60)
        self.assertEqual([x[0] for x in chip.packets[1:-1]], [0x22] + [2]*7 + [7, 4])

    def test_wrong_chip(self):
        FakeChip.magic = 0xf407
        isp.command('/isp/probe', self.body)
        self.wait('error')
        self.assertFalse(FakeChip.last.packets)

    def test_cancel(self):
        job = isp.command('/isp/probe', self.body)
        self.wait('ready')
        isp.command('/isp/cancel', job)
        self.wait('error')
        self.assertFalse(FakeChip.last.packets)

    def test_negative_ack(self):
        FakeChip.reject = True
        job = isp.command('/isp/probe', self.body)
        self.wait('ready')
        isp.command('/isp/write', job)
        self.wait('error')
        self.assertIn('部分擦写', isp.current.status['message'])
        self.assertEqual(len(FakeChip.last.packets), 2)
