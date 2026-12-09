# Campursari Instrument Map

The Campursari set blends synthesized gamelan-inspired colors with modern
band voices. These are sound-design interpretations, not recordings or exact
reproductions of the acoustic instruments.

## Melodic voices

Program numbers are General MIDI program numbers, starting at 0.

| Program | General MIDI voice | Campursari role | Preset character |
| ---: | --- | --- | --- |
| 9 | Glockenspiel | Bonang-inspired accent | Bright, irregular metallic chime |
| 14 | Tubular Bells | Demung-inspired line | Lower metallophone color with a sustained ring |
| 15 | Dulcimer | Saron-inspired line | Struck-metal attack and short decay |
| 24 | Acoustic Guitar (nylon) | Nylon guitar comping | Crisp pluck for offbeat accompaniment |
| 32 | Acoustic Bass | Bass support | Warm, simple low-end foundation |
| 48 | String Ensemble 1 | Strings | Smooth sustained backing |
| 49 | String Ensemble 2 | Strings | Fuller sustained melodic support |
| 73 | Flute | Suling-inspired lead | Airy onset, soft breath noise, restrained vibrato |

## Drum map

The `note` values in `drum.json` retain General MIDI percussion note numbers.
Send them on MIDI channel 10 (channel index 9 in zero-based APIs). Campursari
role labels are local to this preset; they are not an official or universal
MIDI standard.

| MIDI note | General MIDI percussion voice | Campursari role | Intended sound |
| ---: | --- | --- | --- |
| 35 | Acoustic Bass Drum | Dut | Tight, muted low kendang thump |
| 36 | Bass Drum 1 | Dang | Rounder low kendang pulse |
| 37 | Side Stick | Keprak | Dry wooden subdivision accent |
| 38 | Acoustic Snare | Kendang Tang | Rounded midrange slap |
| 40 | Electric Snare | Kendang Dhut | Compact, muted low-mid slap |
| 49 | Crash Cymbal 1 | Gong | Soft, inharmonic metallic phrase bloom |
| 56 | Cowbell | Ketuk | Short, hollow pitched metal tap |
| 60 | Hi Bongo | Kendang Cilik | High, dry kendang accent |
| 61 | Low Bongo | Kendang Gedhe | Lower kendang accent with a rounded body |

Other percussion notes retain their General MIDI assignments and source
profiles. Keeping the note and program numbers unchanged preserves
compatibility with existing MIDI patterns.

Reference for General MIDI names: [MIDI Association: General MIDI Level 1](https://midi.org/general-midi-level-1).
