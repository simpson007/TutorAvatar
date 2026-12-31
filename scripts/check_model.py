"""Offline compatibility and provenance check for the unmodified CC0 MPFB fixture."""
import json
import struct
import subprocess
from pathlib import Path

path = Path(__file__).resolve().parents[1] / 'web/public/models/mpfb.glb'
expected_blob = 'cd2ebbe1fe8bcbf3d5b2dfbf1262a7f76814e68f'
actual = subprocess.check_output(['git', 'hash-object', str(path)], text=True).strip()
if actual != expected_blob:
    raise SystemExit(f'Unexpected MPFB asset {actual}, expected v1.8.2 {expected_blob}')
with path.open('rb') as f:
    magic, version, size, length, chunk = struct.unpack('<4sIII4s', f.read(20))
    if (magic, version, size, chunk) != (b'glTF', 2, path.stat().st_size, b'JSON'):
        raise SystemExit('Invalid GLB header')
    gltf = json.loads(f.read(length))
meshes = gltf['meshes']
targets = {name for m in meshes for name in m.get('extras', {}).get('targetNames', [])}
missing = {'viseme_aa', 'viseme_E', 'viseme_I', 'eyeBlinkLeft', 'eyeBlinkRight'} - targets
if missing:
    raise SystemExit(f'Missing demo expressions: {missing}')
print(f'MPFB v1.8.2 verified: {size} bytes, {len(meshes)} meshes, {len(targets)} expressions')
