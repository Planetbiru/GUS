# Dangdut Instrument Map

## Drum map

The `note` values in `drum.json` use the General MIDI percussion note numbers
commonly supported by DAWs and MIDI drum maps. Send these notes on MIDI channel
10 (channel index 9 in zero-based APIs). The Dangdut names below describe this
preset's sound roles; they are not a separate official Indonesian MIDI
standard.

| MIDI note | General MIDI percussion voice | Dangdut role | Intended sound |
| ---: | --- | --- | --- |
| 35 | Acoustic Bass Drum | Dut | Short, muted low kick |
| 36 | Bass Drum 1 | Dang | Open low kick with a resonant body |
| 37 | Side Stick | Tak | Dry, woody rim slap |
| 38 | Acoustic Snare | Tang | Open, rounded midrange slap |
| 40 | Electric Snare | Dhut (snare) | Muffled, compact low-mid slap |
| 45 | Low Tom | Dhut (low tom) | Dry slap with a brief low body |
| 47 | Low-Mid Tom | Dhut (low-mid tom) | Dry low-mid slap with a sharper edge |

These are local Dangdut mappings, not a universal Dangdut MIDI standard. The
Dhut variants at notes 45 and 47 minimize tom-like pitch and resonance: a very
short membrane body is paired with a stronger filtered noise transient. They
are synthetic kendang/tabla-inspired approximations, not recordings; note 40
remains the snare-like Dhut variant. The GM note numbers are preserved so
existing drum patterns can still trigger them. Other notes in `drum.json`
retain their General MIDI percussion assignments.

References:
- [MIDI Association: General MIDI Level 1](https://midi.org/general-midi-level-1)
  defines shared GM naming and compatibility, while leaving acoustic
  characteristics to the sound generator.
- [Dangdut (Indonesian Wikipedia)](https://id.wikipedia.org/wiki/Dangdut)
  describes tabla/gendang and kendang as characteristic percussion, and the
  genre name as an onomatopoeia related to tabla/gendang sounds.