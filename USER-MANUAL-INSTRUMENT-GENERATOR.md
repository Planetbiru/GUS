# Planetbiru GUS Patch Generator User Manual

This manual explains the controls and workflows on the root `instrument-generator.html` page. The page creates Gravis Ultrasound (GUS) `.pat` patches from instrument presets, previews sounds, and plays or exports MIDI audio.

## Contents

- [Getting started and saved data](#getting-started-and-saved-data)
- [Projects](#projects)
- [Find an instrument](#find-an-instrument)
- [Preview and generate patches](#preview-and-generate-patches)
- [Instrument banks](#instrument-banks)
- [Edit presets](#edit-presets)
- [Graphic equalizer](#graphic-equalizer)
- [Project exports and preset archives](#project-exports-and-preset-archives)
- [MIDI file playback](#midi-file-playback)
- [MIDI mixer and channel controls](#midi-mixer-and-channel-controls)
- [MIDI clipping map](#midi-clipping-map)
- [Sequencer](#sequencer)
- [MIDI controller](#midi-controller)
- [Live output monitor](#live-output-monitor)
- [Keyboard shortcuts and troubleshooting](#keyboard-shortcuts-and-troubleshooting)

## Getting started and saved data

The page runs in a web browser. It loads the preset catalog and synthesizer code when it starts. Use the **About** button for a short product description and **Fullscreen** to toggle fullscreen mode.

The application stores data in browser storage for the current site origin:

- Projects contain their own preset edits, bank contents, and generator settings. They are stored in IndexedDB.
- The last loaded MIDI file is also stored in IndexedDB and is restored automatically the next time the page opens. **Clear MIDI** removes both the current file and its saved copy.
- Generated MIDI patch data can be cached in IndexedDB to speed up later playback. The **Patch Cache** toggle controls cache use; **Clear Patch Cache** removes cached patch data without deleting projects or presets.
- Instrument search, the instrument-list preset filter, and waveform zoom preferences are stored locally by the browser.

Browser storage is specific to the site origin and browser profile. Clearing site data, changing the domain or protocol, or using a different browser can make existing projects and saved MIDI unavailable. The generated ZIP and SoundFont downloads are exports, not backups that can restore project metadata.

## Projects

Projects keep preset changes, instrument settings, and project bank metadata separate.

- Use the **Project** selector to switch between projects.
- Select **New Project**, enter a name, choose a **Factory Preset Reference**, and select **Create**. A new project starts with the selected factory preset set.
- Select **Edit Project** to change the project name, description, year created, creator name, or factory preset reference. The name is required; the other descriptive fields are optional.
- Select **Reset Saved State** to clear the active project's saved generator settings, preset overrides, and custom bank data while keeping the project itself. Solve the arithmetic challenge to confirm.
- Select **Delete Project** to permanently remove the active project and its saved state. Solve the arithmetic challenge to confirm. The last project can also be deleted; create a new project afterward when needed.

Switching projects saves the current project and loads the selected project's preset reference and saved state. If there are no projects, create one before editing project-specific presets or banks.

## Find an instrument

The left sidebar contains the project controls and instrument list.

- Select **Melodic** or **Drum Kit** to change the instrument list.
- Use the **Bank** selector above the list to show instruments available in a particular factory or project bank. **All banks** shows instruments from every available bank.
- Search by instrument name or MIDI program/note number. Use the clear-search button to remove the query.
- The **All / Modified / Original** button cycles the preset filter. **Modified** shows instruments with a saved preset override; **Original** shows instruments without an override.

The bank filter, search query, and preset filter work together. If no instruments match, the sidebar reports that no items match the selected filters. The bank filter controls which instruments are listed; it does not select the preset bank used by the editor.

## Preview and generate patches

Select an instrument in the sidebar to load it into the editor. The instrument name and family appear above its controls.

### Generator controls

- **Base Waveform** selects **From Preset** or a waveform profile: Sine, Triangle, Square, Saw, Pulse, Organ, Flute, Clarinet, Reed, String, Bell, Pluck, Hammer, Bow, or Breath. Drum instruments do not use this waveform selector.
- **Sample Rate** supports 11,025 Hz, 22,050 Hz, and 44,100 Hz.
- **Root Frequency** sets the reference frequency for melodic sample generation.
- **Duration** controls generated sample duration, from 0.05 to 3 seconds.

These settings update the waveform preview and are saved with the active project. When an edited instrument is used by MIDI playback, the application regenerates and reloads its patch.

The waveform canvas displays the generated sample. **Zoom In** and **Zoom Out** double or halve the vertical scale, from 1× to 64×; **Reset** returns it to 1×. The zoom preference is retained across instrument changes and page reloads.

### Preview and patch actions

- **Play C4** previews the selected instrument at MIDI note C4. For a drum selection, it previews that drum sound.
- **Scale** plays a short melodic scale or a sequence of drum sounds.
- **Download PAT** creates a `.pat` patch for the selected instrument. Melodic instruments can contain multiple pitch zones; drum patches cover MIDI pitches 1–127.
- **Export JSON** downloads the current preset editor contents. **Import JSON** loads a preset file into the editor draft.

The statistics show generated sample count and loop information. **Bytes** is an estimate for a single-sample patch, while **PAT Size** estimates the complete multi-zone patch without generating all PCM samples.

## Instrument banks

Bank selection and bank management are in the **Instrument Preset** section and are available when a project and instrument are selected.

- **Preset bank** selects among banks that contain the currently selected instrument. The editor displays the preset for that instrument in the selected bank.
- Select **Manage Banks** to create, rename, and manage project banks.
- **Create Empty Bank** asks for a bank name and adds a new empty project bank.
- To copy the current instrument preset into another bank, choose the target in **Add current instrument to** and select **Add Instrument to Bank**. The copied instrument becomes available in that bank.
- To remove the selected instrument from a nonzero bank, select **Remove Instrument from Bank**. The instrument is removed from that bank and the editor returns to bank 0.
- **Rename Bank** changes the selected bank's project name.
- **Delete Empty Bank** removes a nonzero bank only when it contains no instruments. Bank 0 cannot be deleted.

Bank names and contents belong to the active project. Use the sidebar bank filter to filter the instrument list by bank, and use **Preset bank** to change the actual preset currently being edited.

## Edit presets

The **Instrument Preset** editor has **Form** and **JSON** modes.

- In **Form** mode, preset fields are shown as controls. Nested objects and arrays can be expanded and edited; array items can be added or removed where supported.
- In **JSON** mode, edit the preset object directly. Invalid JSON cannot be applied, and the status area explains validation or generation errors.
- Select **Apply Preset** to validate the current draft, regenerate its patch, refresh the preview, and update MIDI playback when the instrument is in use.
- Turn **Auto Apply** on to automatically apply valid edits after a short pause. Turn it off to require **Apply Preset**.
- Select **Reset to Factory Preset** to discard changes for the selected instrument and bank and restore its factory/default preset.
- Use **Copy** and **Paste** in JSON mode to transfer preset text. **Export JSON** and **Import JSON** are available in either editor mode. Importing JSON updates the editor draft; apply it unless Auto Apply is on.

If clipboard access is denied by the browser, focus the JSON editor and use Ctrl+V. Preset changes are saved in the active project when they are applied.

## Graphic equalizer

The **Graphic Equalizer** button appears only when the selected preset supports `graphicEqualizer`. It has ten bands: 31 Hz, 63 Hz, 125 Hz, 250 Hz, 500 Hz, 1 kHz, 2 kHz, 4 kHz, 8 kHz, and 16 kHz. Each band ranges from -12 dB to +12 dB in 0.01 dB steps.

- Select **Test** to audition the current equalizer draft.
- Select **Reset to 0 dB**, then confirm, to reset all bands.
- Select **Apply** to update the preset and regenerate samples. The equalizer affects generated playback and `.pat`, ZIP, and SF2 exports.
- Select **Close** to close the dialog.

The MIDI mixer also provides an equalizer button for eligible channels. It selects that channel's instrument in the editor and opens its equalizer.

## Project exports and preset archives

The **Preset Archives** section in the sidebar provides project-level exports and preset-set import/export.

- **Download ZIP** generates `.pat` files for the populated banks in the active project. The archive includes bank-specific `tone` and `drum` folders, `timidity.cfg`, `manifest.json`, and `README.txt`.
- **Download SF2** builds a SoundFont 2 file from the active project's populated banks, presets, and generator settings. Preset `pan` values (0–127, with 64 centered) are written to the SoundFont preset zones. SF3 uses the same pan generator; converting the exported SF2 to SF3 preserves panning when the converter retains standard SoundFont generators. This page does not export SF3 directly.
- **Export Melodic** and **Export Drum** download JSON preset archives.
- **Import Melodic** and **Import Drum** merge valid matching program/note presets into the active project. Matching entries are replaced; entries absent from the archive are left unchanged. Invalid or unknown entries are skipped, and an archive with no valid entries is rejected.

Individual **Export JSON / Import JSON** buttons in the instrument editor operate on the selected preset draft; the sidebar preset archives operate on a set of melodic or drum presets. ZIP and SF2 exports can take time for large projects. Progress and errors are reported in the **Log** card.

## MIDI file playback

In the **MIDI Playback** card, select **MIDI File** and choose a `.mid` or `.midi` file. The file is loaded with the generated GM bank, and the **Melodic** and **Drum Kit** lists show the instruments detected in the MIDI.

- **Play** starts playback and changes to **Pause** while the MIDI is playing.
- **Stop** stops playback and returns the position to the beginning.
- Use the seek slider to move through the song.
- Adjust **Volume** from 0% to 100%; the change applies during playback.
- **Render** opens options for mixed stereo WAV, stereo FLAC stems, or mono FLAC stems. Choose 44,100 Hz, 48,000 Hz, or 96,000 Hz.
- Enable **Trim MIDI after the last event** to shorten silent MIDI endings while preserving the rendered audio tail. Trimming is off by default.

Stem exports are packed in a ZIP. MIDI Type 1 files produce one stem per note-containing track; Type 0 files produce one stem per note-containing channel. Mono stems contain one audio channel and omit MIDI pan (CC 10) events. Type 2 files are not supported for stem export.

The **Patch Cache** toggle controls whether generated MIDI patches are reused to speed up loading. **Clear Patch Cache** removes cached patches; it does not clear project data or the loaded MIDI file.

## MIDI mixer and channel controls

After loading a MIDI file, use **Mixer** to open controls for its channels. The **Channels** list in the MIDI File panel also provides per-channel **M** (mute) and **S** (solo) controls.

- The mixer exposes channel Volume, Expression, and Pan for live auditioning.
- MIDI automation for these controllers is reflected during playback and after seeking. Manual slider changes affect playback but do not modify the source MIDI file.
- Mute and Solo state is shared between the mixer and the Channels list. Multiple channels can be soloed; while any channel is soloed, nonsolo channels are muted. A muted channel remains muted even if it is also soloed.

The mixer is intended for auditioning channel levels and finding suitable instrument gain, not for replacing the song's arrangement or mix.

## MIDI clipping map

Select **Clipping Map** in MIDI File mode after loading a MIDI file. The application renders the MIDI offline at 11,025 Hz, analyzes the PCM peak for each measure, and displays one colored bar per measure. The analysis render is not played or downloaded.

The categories use the same normalized ranges as the live VU meter:

- **Safe (green):** below 68%.
- **Warning (yellow):** 68% to below 82%.
- **Danger (red):** 82% or higher.

The Clipping Map is not a MIDI mixing tool. Use it to locate measures where instrument levels approach clipping, then adjust the affected instrument's gain and cutoff frequency in its preset. It helps you jump straight to potential problem areas instead of listening through the entire song or trying to remember where clipping occurred during an earlier playback. The map does not change the MIDI arrangement or mix.

The white dot at the top of a bar marks the measure at the current playback position. Use **Play / Pause**, **Stop**, and the seek slider in the dialog footer to control playback; these controls stay synchronized with the main MIDI player. Click a bar to seek playback to the start of that measure; the dialog closes so you can listen. Use the mouse wheel over the bar viewport or the Left and Right arrow keys while the dialog is open to scroll horizontally through long MIDI files.

The first opening runs the analysis. Results are cached only in memory for the currently loaded MIDI; reopening the dialog shows the cached map. Select **Update analysis** to render and analyze again. Loading another MIDI file or selecting **Clear MIDI** discards the cached results. The map is not saved for a page reload.

## Sequencer

Select **Sequencer** in MIDI Playback to play a repeating pattern using the selected instrument.

- For a melodic instrument, the pattern cycles through C4, D4, E4, and F4.
- For a drum instrument, it repeats that drum's MIDI pitch.
- Set **Tempo** from 40 to 240 BPM and **Velocity** from 1 to 127.
- Each note lasts one beat. Tempo is locked while the sequencer is running; velocity can still be changed.
- **Play Sequence** starts playback and changes to **Pause**. Select **Play** to resume or **Stop** to end it.
- You can select a different instrument while the sequencer is running; the pattern updates to use it.

## MIDI controller

Select **MIDI Controller** to play from a connected hardware MIDI keyboard or other MIDI input. Install any required device drivers, then connect and power on the controller before opening the browser so it can be detected. Browser Web MIDI support and permission are also required.

1. Select an available device in **MIDI Input**.
2. Select **Connect** and grant access if the browser asks.
3. Play notes on the device. Program changes select instruments, and MIDI channel 10 is used for drums.
4. Select **Disconnect** when finished.

The MIDI controller sends live performance events to the synthesizer; it does not edit the source of a MIDI file.

## Live output monitor

The **Live Output** section displays left and right channel activity while audio is playing. Click the waveform, or focus it and press Enter or Space, to switch between amplitude and frequency views. The adjacent stereo VU meter shows level and peak indication for both channels.

The monitor follows the active audio source, including MIDI playback, sequencer playback, MIDI controller input, and instrument preview.

## Keyboard shortcuts and troubleshooting

- **F2** focuses and selects the instrument search text.
- **Up / Down** navigates the instrument list.
- **Space** plays the selected instrument preview when focus is not in an input or select control.
- In the clipping map, **Left / Right** scrolls horizontally through measures.

If high notes in a generated melodic patch sound percussive or at the wrong
pitch after changing zones, apply the preset again to regenerate the patch.
Each generated sample's pitch-scaling reference must match its root note, and
its sample rate must retain that root frequency. Zone roots follow the MIDI
range midpoint, with the **Root Frequency** setting applied as a tuning offset
from the preset default; the generator selects a sufficient sample rate for
each zone.

If a factory preset JSON file has changed but its sound does not, reload the
page so the updated preset data is loaded. Existing projects can have a saved
preset override; use **Reset to Factory Preset** for that instrument to use the
updated factory data. This removes that instrument's project override. MIDI
patches are also cached by project, instrument, and bank. Select **Clear Patch
Cache**, then reload the page and reopen MIDI playback to regenerate loaded
patches. Clearing the patch cache does not remove projects or preset data.

If projects or presets appear to be missing, check that the page is open under the same browser origin and that browser site data has not been cleared. If MIDI controller devices do not appear, use a browser with Web MIDI support, connect the device, and grant MIDI access. If an export fails, read the status and progress information in the **Log** card.
