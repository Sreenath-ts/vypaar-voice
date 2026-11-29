"""Fetch the openWakeWord models the browser needs (hey_jarvis stand-in + shared front-end).

The models are taken from the official openwakeword 0.5.1 wheel on PyPI, which bundles them.
Run once from the VyaparVoice folder:  python scripts/fetch_wake_models.py
"""
import glob
import os
import subprocess
import sys
import tempfile
import zipfile

MODELS = ["hey_jarvis_v0.1.onnx", "melspectrogram.onnx", "embedding_model.onnx"]
HERE = os.path.dirname(os.path.abspath(__file__))
DEST = os.path.join(HERE, "..", "client", "public", "models")

with tempfile.TemporaryDirectory() as tmp:
    subprocess.check_call([sys.executable, "-m", "pip", "download", "openwakeword==0.5.1", "--no-deps", "-d", tmp])
    wheel = glob.glob(os.path.join(tmp, "openwakeword-0.5.1*.whl"))[0]
    os.makedirs(DEST, exist_ok=True)
    with zipfile.ZipFile(wheel) as z:
        for name in MODELS:
            with open(os.path.join(DEST, name), "wb") as out:
                out.write(z.read(f"openwakeword/resources/models/{name}"))
            print("wrote", name)
