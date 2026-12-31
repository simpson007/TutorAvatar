"""Build local-only test audio. Requires macOS say and a Mandarin voice."""
import json
import os
import subprocess
import tempfile
import wave
from pathlib import Path
from course import TRACKS

OUT = Path(__file__).parent / 'media'
VOICE = os.getenv('TUTOR_VOICE', 'Tingting')
RATE = 24000


def prepare():
    OUT.mkdir(exist_ok=True)
    clips = []
    with tempfile.TemporaryDirectory() as tmp:
        for index, (title, phrases) in enumerate(TRACKS):
            pcm, cues = bytearray(), []
            for num, phrase in enumerate(phrases):
                wav = Path(tmp) / f'{index}-{num}.wav'
                subprocess.run(['say', '-v', VOICE, '-r', '175', '-o', str(wav),
                                '--data-format=LEI16@24000', phrase], check=True)
                with wave.open(str(wav)) as f:
                    if f.getparams()[:3] != (1, 2, RATE) or f.getnframes() == 0:
                        raise ValueError(f'Expected mono 24k PCM16: {f.getparams()}')
                    cues.append({'at': len(pcm)//2, 'text': phrase})
                    pcm.extend(f.readframes(f.getnframes()))
            (OUT / f'{index}.pcm').write_bytes(pcm)
            clips.append({'id':index, 'title':title, 'cues':cues, 'samples':len(pcm)//2})
            print(title, round(len(pcm)/2/RATE, 2), 's', flush=True)
    (OUT / 'clips.json').write_text(json.dumps(clips, ensure_ascii=False))


if __name__ == '__main__':
    prepare()
