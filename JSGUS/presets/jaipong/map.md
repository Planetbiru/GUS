# Jaipong Instrument Map

The Jaipong set started from the Dangdut bank, but these voices have been
reshaped around a Jaipong palette: kendang strokes, keprak/kecrek accents,
gong and ketuk colors, plus kacapi-, suling-, and rebab-inspired melodic
voices. These are synthesized interpretations, not recordings or claims to
reproduce the acoustic instruments exactly.

## Melodic voices

Program numbers are General MIDI program numbers, starting at 0.

| Program | General MIDI voice | Jaipong role | Preset character |
| ---: | --- | --- | --- |
| 73 | Flute | Suling-inspired lead | Airy onset, light breath noise, restrained vibrato |
| 107 | Koto | Kacapi-inspired plucked strings | Clear pluck transient with a warm, decaying upper spectrum |
| 110 | Fiddle | Rebab-inspired bowed lead | Nasal midrange formants and gentle expressive vibrato |

## Drum map

The `note` values in `drum.json` retain General MIDI percussion note numbers.
Send them on MIDI channel 10 (channel index 9 in zero-based APIs). Jaipong role
labels are local to this preset; they are not an official or universal MIDI
standard.

| MIDI note | General MIDI percussion voice | Jaipong role | Intended sound |
| ---: | --- | --- | --- |
| 35 | Acoustic Bass Drum | Dut | Tight, grounded low kendang stroke |
| 36 | Bass Drum 1 | Dang | Resonant low kendang stroke |
| 37 | Side Stick | Keprak | Dry, sharp wooden accent |
| 38 | Acoustic Snare | Tang | Bright, rounded kendang slap |
| 40 | Electric Snare | Dhut | Compact low kendang slap |
| 42 | Closed Hi-Hat | Keprak | Very short, bright tick |
| 44 | Pedal Hi-Hat | Muted keprak | Clipped metallic response |
| 45 | Low Tom | Dhut low | Dry slap with a brief low body |
| 46 | Open Hi-Hat | Kecrek | Light rattle with a controlled tail |
| 47 | Low-Mid Tom | Dhut low-mid | Sharper filtered slap |
| 49 | Crash Cymbal 1 | Gong accent | Low, inharmonic metallic resonance |
| 54 | Tambourine | Kecrek roll | Dense, short metallic rattle |
| 56 | Cowbell | Ketuk | Hollow, pitched two-tone strike |

The gong, kecrek, and kendang sounds are generated from oscillator, membrane,
metallic, and noise layers. Other drum notes retain their General MIDI
assignments. Keeping the note numbers unchanged preserves compatibility with
existing MIDI patterns.

Reference for General MIDI names: [MIDI Association: General MIDI Level 1](https://midi.org/general-midi-level-1).
