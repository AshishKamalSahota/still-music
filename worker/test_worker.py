import io
import wave
import unittest
from main import metadata

class ImportTest(unittest.TestCase):
    def test_wave(self):
        f = io.BytesIO()
        with wave.open(f, "wb") as w:
            w.setparams((1, 2, 8000, 0, "NONE", ""))
            w.writeframes(bytes(16000))
        f.seek(0)
        info = metadata(f, "Silence.wav")
        self.assertEqual(info[0], "Silence")
        self.assertEqual(info[-1], 1)

    def test_invalid(self):
        with self.assertRaises(ValueError):
            metadata(io.BytesIO(b"invalid"), "bad.wav")
