# Lagu Anak-anak Preset Map

This preset is derived directly from General MIDI. It keeps GM program and
percussion-note assignments, banks, and unlisted instruments intact. The
selected changes aim for a cheerful, clear sound with gentler metallic
highs and lighter percussion for sing-along arrangements for ages 3–12.

## Melodic voices

Program numbers are General MIDI program numbers, starting at 0.

| Program | General MIDI voice | Role | Preset character |
| ---: | --- | --- | --- |
| 0 | Acoustic Grand Piano | Main accompaniment | Warmed upper range for a rounded, clear piano |
| 4 | Electric Piano 1 | Chord bed | Adds light midrange presence |
| 5 | Electric Piano 2 | Keyboard accents | Reduces level and softens the EQ curve |
| 9 | Glockenspiel | Short melodic accents | Bright chime with slightly reduced level |
| 10 | Music Box | Playful melody | Gentle ring with a shorter release |
| 11 | Vibraphone | Optional melodic color | Lower cutoff and softer vibrato |
| 12 | Marimba | Rhythmic melody | Slightly longer, smoother decay |
| 13 | Xylophone | Rhythmic accents | Reduced level to soften its sharp attack |
| 14 | Tubular Bells | Phrase accents | Shorter, softer ring |
| 15 | Dulcimer | Plucked melody | Lower level and a softened attack |
| 24 | Acoustic Nylon Guitar | Plucked accompaniment | Warm strum with less upper brightness |
| 27 | Electric Clean Guitar | Rhythm guitar | Tames upper EQ, attack noise, and brightness |
| 29 | Overdriven Guitar | Mild crunchy rhythm | Low drive with a smooth, rounded top |
| 30 | Distortion Guitar | Soft distorted accents | Lower drive and mix, with restrained highs |
| 32 | Acoustic Bass | Low foundation | Fuller low end for simple pop bass lines |
| 33 | Finger Bass | Pop bass | Reduces upper-band emphasis |
| 48 | String Ensemble 1 | Sustained backing | Tighter, smoother string blend |
| 49 | String Ensemble 2 | Chorus lift | Smooths the upper range |
| 52 | Choir Aahs | Backing layer | Slightly lower level |
| 73 | Flute | Main melody | Clear tone with less vibrato |
| 74 | Recorder | Simple melodies | Gentle tone with very subtle vibrato |
| 75 | Pan Flute | Playful melody | Less breath noise and vibrato |
| 89 | Pad (warm) | Soft pop backing | Slightly quicker onset and longer release |
| 112 | Tinkle Bell | Light melodic accents | Shorter, softer ring |
| 114 | Steel Drums | Playful melody | Shorter, softer resonant notes |

## Drum map

MIDI note numbers remain General MIDI-compatible. Use channel 10 (channel
index 9 in zero-based APIs).

| MIDI note | General MIDI voice | Role | Preset character |
| ---: | --- | --- | --- |
| 36 | Bass Drum 1 | Light pulse | Softer click and controlled low end |
| 38 | Acoustic Snare | Backbeat | Reduced click and noise for a gentler snare |
| 39 | Hand Clap | Playful accents | Softer, less hiss-heavy clap |
| 40 | Electric Snare | Pop backbeat | Controls click, noise, and upper edge |
| 42 | Closed Hi-Hat | Timekeeping | Reduced level and less sharp high end |
| 49 | Crash Cymbal 1 | Section accent | Shorter tail and softer high end |
| 54 | Tambourine | Rhythmic accents | Lighter jingle with a less emphasized top end |
| 70 | Maracas | Hand percussion | Softer rattle with more body |
| 75 | Claves | Rhythmic accents | Lower level and a rounder click |
| 82 | Shaker | Hand percussion | More audible, less sharp texture |

Voices and notes not listed in the tables above retain their copied GM presets,
as do all variation banks. This single preset covers children's songs,
including light children's pop arrangements. It adjusts timbre and balance
only; the arrangement, lyrics, and playback volume remain controlled by the
MIDI and player.
