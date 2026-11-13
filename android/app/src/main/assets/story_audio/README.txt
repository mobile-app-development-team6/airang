AIRANG offline demo narration

The fourteen Korean sentences are original local demonstration copy in
domain/StoryModels.kt (DemoStoryCatalog), created for issue #64. They are
not the team's twenty approved stories, a voice actor recording, or a clone
of a family member. The app labels these as basic Korean demo narration.

WAV files were generated locally using eSpeak NG 1.52.0, Korean voice ko,
135 words per minute. Source commit: 4870adfa25b1a32b4361592f1be8a40337c58d6c.
Project: https://github.com/espeak-ng/espeak-ng/tree/1.52.0
Only generated audio is packaged; the eSpeak library, executable, and voice
data are not included or linked into the app. No runtime dependency or
network service is required. This is a functional synthetic narration
fixture; pronunciation/naturalness is not approved production audio.

Regeneration (optional development tool, not needed to build or run):
  python3 android/tools/generate_story_demo.py --espeak /path/to/espeak-ng
The tool must be eSpeak NG 1.52.0 and have its Korean data installed.
For a source build, set ESPEAK_DATA_PATH to its build directory.

Replace the catalog and SentenceAudioProvider with the team's approved
content and audio provider before production use.
