# Dangdut Drum Note Map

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
| 40 | Electric Snare | Dhut | Muffled, compact low-mid slap |

These are the core Dangdut strokes tuned in this preset. Their MIDI note
numbers remain the standard General MIDI values so existing drum patterns can
trigger them without a custom note map. Other notes in `drum.json` retain their
existing General MIDI percussion assignments and are not aliases for these
five strokes.