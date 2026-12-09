#!/usr/bin/env python3
"""Rebuild original Korean demo WAVs with the pinned, optional authoring tool."""
import argparse
import re
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--espeak', required=True, help='eSpeak NG 1.52.0 executable')
args = parser.parse_args()
version = subprocess.check_output([args.espeak, '--version'], text=True)
if not re.search(r'\b1\.52\.0\b', version):
    raise SystemExit('This fixture is pinned to eSpeak NG 1.52.0.')
android = Path(__file__).resolve().parents[1]
source = android / 'app/src/main/java/com/airang/app/domain/StoryModels.kt'
output = android / 'app/src/main/assets/story_audio'
sentences = re.findall(r'StorySentence\("([^\"]+)", \d+, "[^\"]+", "([^\"]+)"\)', source.read_text())
if not sentences:
    raise SystemExit('No demo sentences found.')
output.mkdir(parents=True, exist_ok=True)
for identifier, text in sentences:
    subprocess.run([args.espeak, '-v', 'ko', '-s', '135', '-w', str(output / (identifier + '.wav')), text], check=True)
print(f'Generated {len(sentences)} original demo sentences.')
