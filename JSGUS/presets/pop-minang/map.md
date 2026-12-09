# Pop Minang Instrument Map

This preset is derived directly from the General MIDI melodic and drum banks.
Selected voices are tuned for a Pop Minang ensemble with bansi-inspired flute,
accordion, strings, acoustic guitar, and a modern pop backbeat. The regional
instrument colors are synthesized interpretations, not acoustic recordings.

## Melodic voices

Program numbers are General MIDI program numbers, starting at 0.

| Program | General MIDI voice | Pop Minang role | Preset character |
| ---: | --- | --- | --- |
| 21 | Accordion | Accordion lead | Reedy, focused melody voice |
| 24 | Acoustic Guitar (nylon) | Acoustic guitar | Bright pluck for rhythmic accompaniment |
| 48 | String Ensemble 1 | Strings | Smooth sustained backing |
| 49 | String Ensemble 2 | Fuller strings | Melodic lifts and transitions |
| 73 | Flute | Bansi-inspired lead | Airy, clear flute with restrained vibrato |

## Drum map

The `note` values in `drum.json` retain General MIDI percussion note numbers.
Send them on MIDI channel 10 (channel index 9 in zero-based APIs).

| MIDI note | General MIDI percussion voice | Pop Minang role |
| ---: | --- | --- |
| 35 | Acoustic Bass Drum | Short, controlled kick |
| 36 | Bass Drum 1 | Firm pop kick |
| 37 | Side Stick | Light verse rim click |
| 38 | Acoustic Snare | Bright pop snare |
| 40 | Electric Snare | Tighter chorus accent |
| 42 | Closed Hi-Hat | Steady pop subdivisions |
| 44 | Pedal Hi-Hat | Light rhythmic pulse |
| 49 | Crash Cymbal 1 | Section and phrase lift |

All program and note numbers remain General MIDI-compatible. Other voices
retain their copied General MIDI profiles.

Reference for General MIDI names: [MIDI Association: General MIDI Level 1](https://midi.org/general-midi-level-1).
