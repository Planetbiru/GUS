# Koplo Drum Note Map

The `note` values in `drum.json` retain General MIDI percussion note numbers.
Use MIDI channel 10 (channel index 9 in zero-based APIs). The Koplo labels
describe this preset's local sound roles; they are not a universal Koplo MIDI
standard.

| MIDI note | General MIDI percussion voice | Koplo role | Intended sound |
| ---: | --- | --- | --- |
| 35 | Acoustic Bass Drum | Dut | Tight, muted low kick |
| 36 | Bass Drum 1 | Dang | Punchy low kick with a shorter body |
| 37 | Side Stick | Tak | Dry, woody rim accent |
| 38 | Acoustic Snare | Tang | Short, punchy midrange slap |
| 40 | Electric Snare | Dhut (snare) | Muffled, compact low-mid slap |
| 42 | Closed Hi-Hat | Closed hat | Short, crisp subdivision |
| 44 | Pedal Hi-Hat | Pedal hat | Tight, muted metal chick |
| 45 | Low Tom | Dhut (low) | Brief low body with filtered attack |
| 46 | Open Hi-Hat | Open hat | Bright shimmer with a controlled tail |
| 47 | Low-Mid Tom | Dhut (low-mid) | Short slap with a sharper edge |

This bank is derived from the Dangdut preset: the melodic instruments and GM
note assignments are retained for compatibility, while the kick and Tang
decays are shortened and the hat tails are tightened for a more articulated
Koplo groove. Notes 45 and 47 keep the short, noise-forward Dhut treatment;
the master gain is unchanged. All sounds are synthesized preset approximations,
not recordings. Other notes retain their General MIDI percussion assignments.

The General MIDI note names provide interoperability, but do not prescribe a
specific Koplo mapping or acoustic sound.

Reference: [MIDI Association: General MIDI Level 1](https://midi.org/general-midi-level-1).