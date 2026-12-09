# Gambus Instrument Map

This General MIDI-based preset blends synthetic oud/gambus and rebab colors
with choir, strings, and a simple darbuka-oriented percussion palette. These
are synthesized interpretations, not recordings or exact acoustic replicas.

## Melodic voices

Program numbers are General MIDI program numbers, starting at 0.

| Program | General MIDI voice | Gambus role | Preset character |
| ---: | --- | --- | --- |
| 24 | Acoustic Guitar (nylon) | Oud/gambus | Warm plucked lead with a controlled decay |
| 48 | String Ensemble 1 | Strings | Gentle sustained backing |
| 49 | String Ensemble 2 | Fuller strings | Slow harmonic and melodic support |
| 52 | Choir Aahs | Choir | Soft sustained qasidah-style harmony |
| 110 | Fiddle | Rebab-inspired lead | Nasal bowed tone with gentle vibrato |

## Drum map

The `note` values in `drum.json` retain General MIDI percussion note numbers.
Send them on MIDI channel 10 (channel index 9 in zero-based APIs). Local role
labels are descriptive suggestions, not an official or universal MIDI
standard.

| MIDI note | General MIDI percussion voice | Gambus role | Intended sound |
| ---: | --- | --- | --- |
| 35 | Acoustic Bass Drum | Low pulse | Quiet foundation |
| 36 | Bass Drum 1 | Soft kick | Simple modern accompaniment |
| 38 | Acoustic Snare | Restrained snare | Occasional backbeat |
| 40 | Electric Snare | Alternate snare | Compact accent |
| 60 | Hi Bongo | Darbuka tek | High, tight finger tap |
| 61 | Low Bongo | Darbuka dum | Lower rounded pulse |
| 62 | Mute Hi Conga | Darbuka slap | Dry, bright skin attack |
| 63 | Open Hi Conga | Open darbuka | Resonant high accent |
| 64 | Low Conga | Low darbuka | Warm, controlled low resonance |

Other voices retain their copied General MIDI profiles. Keeping program and
note numbers unchanged preserves compatibility with existing MIDI patterns.

Reference for General MIDI names: [MIDI Association: General MIDI Level 1](https://midi.org/general-midi-level-1).
