# Keroncong Modern Instrument Map

This preset supports a relaxed 4/4 arrangement built around the repeated
"crong-crong" guitar rhythm, with an optional ukulele color, plucked bass,
flute, strings, and piano. These are synthesized GM-based interpretations,
not recordings of acoustic instruments.

## Melodic voices

Program numbers are General MIDI program numbers, starting at 0.

| Program | General MIDI voice | Keroncong role | Preset character |
| ---: | --- | --- | --- |
| 0 | Acoustic Grand Piano | Modern piano layer | Soft, rounded attack behind the ensemble |
| 24 | Acoustic Guitar (nylon) | Nylon rhythm guitar | Warm pluck with a clear repeated crong-crong attack |
| 25 | Acoustic Guitar (steel) | Ukulele-inspired patch | Bright, compact pluck with a short decay |
| 32 | Acoustic Bass | Plucked contrabass role | Rounded low end for a relaxed bass line |
| 48 | String Ensemble 1 | Strings | Gentle sustained backing |
| 49 | String Ensemble 2 | Fuller strings | Slow swell for melodic and harmonic support |
| 73 | Flute | Flute lead | Airy onset with restrained vibrato |

Program 25 is a special ukulele-inspired timbre on the Steel Guitar GM slot;
it does not change the MIDI program number.

## Drum map

The `note` values in `drum.json` retain General MIDI percussion note numbers.
Send them on MIDI channel 10 (channel index 9 in zero-based APIs). Local role
labels are descriptive suggestions, not an official MIDI standard.

| MIDI note | General MIDI percussion voice | Keroncong role | Intended sound |
| ---: | --- | --- | --- |
| 35 | Acoustic Bass Drum | Soft low pulse | Quiet foundation for relaxed 4/4 |
| 36 | Bass Drum 1 | Rounded kick | Gentle low accent behind the guitars |
| 37 | Side Stick | Rim tap | Light woody backbeat |
| 38 | Acoustic Snare | Soft snare | Occasional restrained accent |
| 40 | Electric Snare | Compact snare | Softened transient for an alternate backbeat |
| 42 | Closed Hi-Hat | Closed timekeeping | Subtle short hiss |
| 44 | Pedal Hi-Hat | Pedal timekeeping | Muted, short metallic chick |
| 49 | Crash Cymbal 1 | Light crash | Phrase-ending wash rather than constant timekeeping |

The characteristic rhythmic strum is assigned to the melodic guitar voices;
the drum kit remains deliberately understated. MIDI note and program numbers
are unchanged for compatibility with existing patterns.

Reference for General MIDI names: [MIDI Association: General MIDI Level 1](https://midi.org/general-midi-level-1).
