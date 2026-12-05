# Planetbiru Instrument Creator — User Manual

Planetbiru Instrument Creator is a browser-based tool for creating and editing Gravis Ultrasound (GUS) instrument patches, organizing them into projects and banks, and previewing them with MIDI.

## 1. Getting Started

Open `instrument-creator.html` in a supported browser. Use the **Language** selector in the header to switch between English and Indonesian. The language preference is saved in the browser.

Instrument Creator stores projects, patches, and their sample data in the browser's IndexedDB. This storage is local to the current browser profile and website. Export projects or patches before clearing browser data or moving to another browser or computer.

The welcome area lets you open an instrument file or create a demo project. You can also use **Add Project** to create a project before importing files.

## 2. Projects

A project groups patches and their bank settings. Select a project in the left sidebar to view and edit its contents. Project properties include its name, author, source file, start and end dates, and description.

When creating a project, choose one of these starting points:

- **Empty project** — create a blank project and add your own patches.
- **Project with generated instruments** — generate melodic and drum patches automatically.
- **From a factory preset** — generate patches from the selected factory preset. Only instruments present in that preset's banks are added.
- **From an Instrument Generator project** — use the selected generator project's preset set and saved preset edits. The source project must be available in this browser.

Generation may take a little time; progress appears in the status area. You can create additional projects at any time and switch between them from the project list.

Deleting a project also deletes patches used only by that project. Patches shared with other projects are retained. The **Clear** action removes all patches from the library and leaves the projects empty, so use it with care.

## 3. Importing Instruments

Select a project before importing. Imported patches are added to the currently selected project.

Use **Add Patch** to open a GUS `.PAT` file or generate a patch for a selected melodic or drum program. Use **Import Package** to import supported packages and soundfonts:

- GUS `.PAT`
- SoundFont `.SF2` or `.SF3`
- Surge VST2 `.FXP`
- ZIP packages containing PAT files or an SFZ package
- MIDI.js soundfont `.js` files; a MIDI.js soundfont can also be fetched from a URL

SoundFonts and ZIP packages are converted into GUS patches. On import, the application may offer to prevent duplicate samples; this can reduce project size while preserving samples mapped to different pitch ranges.

Only Surge VST2 FXP presets are supported. FXP wavetable or sample data is converted to an approximate GUS patch; the source synthesizer's modulation and effects are not preserved. SoundFont and SFZ imports can expand substantially during conversion and may require considerable memory and browser storage.

## 4. Patch Library and Bank Tools

The **Library** panel lists patches in the selected project. Use **Show all library** to browse patches across projects, or switch back to the selected project's library. Filter by bank or instrument type (melodic or drum), or search by patch name, description, or MIDI code.

Select a patch to open it in the editor. Library entries also provide patch export and delete actions. Use **GM Map** to see which General MIDI programs are available in bank 0; select an available instrument name to open its patch.

For patches with a General MIDI program assignment, the bank manager lets you organize entries by target bank. Drag rows to reorder them, change target-bank assignments, select patches for export, compact bank numbers, or refresh the display order. Bank settings are saved automatically.

The **Frequency Map** shows the low-to-high frequency range of each sample. Overlapping ranges may cause multiple samples to play at once, which can lead to clicks or unstable sound.

## 5. Editing a Patch

The editor displays patch properties, instruments, layers, and samples. Select an instrument or sample card to edit it. Patch and instrument fields include descriptive names and General MIDI assignments; sample cards show details such as sample count, duration, and bit depth.

Each instrument can contain layers and samples. Samples can cover different frequency or MIDI-note ranges, allowing the instrument to use different recordings or generated sounds across the keyboard.

### Waveform editing

The Sample Editor displays the selected sample's waveform. Use **Select** to choose a range or **Pencil** to draw on the waveform. The available editing tools include:

- Normalize, fade in, fade out, silence, reverse, amplify, and remove DC offset
- Undo the most recent waveform edits
- Zoom in, zoom out, and reset zoom
- Set a loop to the selected range or the entire sample; create a loop by analyzing the waveform
- Play the sample while holding the control, or use **Play Once**

Waveform navigation supports scrolling to zoom and Shift+Scroll, middle-click, or Alt+Drag to pan. A valid loop must cover at least 20 ms and 64 samples (whichever requires more). Loop detection thresholds control the permitted amplitude variation, drift, and boundary mismatch; threshold values are saved in the browser.

### Sample properties and modes

The sample properties panel includes the sample name, sample rate, root/low/high frequencies, panning, loop points, tuning, scale settings, envelope rates and offsets, tremolo, vibrato, and sample modes. Modes include 16-bit, unsigned, loop, ping-pong, reverse, sustain, envelope, and clamped release. SF2/SF3 imports map preset and instrument pan to each GUS sample's balance; SFZ import maps its region `pan` opcode. SF2 exports preserve each sample's GUS balance as an instrument-zone pan generator, and SFZ exports write the equivalent region-level `pan` opcode.

The on-screen keyboard lets you test a sample. Click a key or use **A W S E D F T G Y H U J K** on the keyboard.

## 6. Adding or Replacing Samples

Select an instrument, then choose **Add Sample**. You can:

- Import a WAV or MP3 audio file.
- Record audio through the microphone. The browser will ask for microphone permission.
- Generate a sample using a waveform and, for melodic sounds, a MIDI pitch range.

Imported or recorded audio is converted to 16-bit mono PCM. The application estimates parameters such as root frequency and envelope values, then lets you edit the sample properties before adding the sample to the patch. WAV import and export are also available from the Sample Editor; WAV loop data is read from the `smpl` chunk when present.

Generated samples can cover one pitch range at a time. Add more samples with suitable ranges to build a multi-sample instrument. Samples created by the automatic instrument generator can be regenerated where the **Regenerate Sample** controls are available.

You can export an individual sample as a WAV or as a GUS sample JSON file, and import a GUS sample JSON file into the selected instrument.

## 7. MIDI Preview

The **MIDI Preview** panel plays MIDI files using the patches in the selected project. Select a project, choose **Load MIDI**, and open a `.mid` or `.midi` file. Use the seek bar, **Play/Pause**, **Stop**, and volume control to monitor playback.

While playing, the panel displays a waveform and VU meter. Click the waveform to switch between amplitude and frequency analysis. Use **Select Bank** to choose which project bank is used for preview.

Additional MIDI tools include:

- **Render WAV** — render the loaded MIDI to a downloadable WAV file.
- **Timeline** — view the instruments and banks used on each MIDI channel over time. Click a timeline entry to select its patch in the library.
- **View Libraries** — inspect patches loaded during playback and their load status.
- **Drum Pads** — audition drum notes from a selected drum bank.
- **Drum Kit Preview** — audition the drum sounds available in a kit.

### MIDI controller input

Use the **Enable** button in the header to request Web MIDI access, then select an available MIDI input. The browser may ask for permission. MIDI input can audition the selected sample and change the selected instrument in the editor. Incoming messages appear in **MIDI Monitor**. If an input is not listed, check that the device is connected, the browser supports Web MIDI, and permission has been granted.

## 8. Exporting

Use the project export buttons in the sidebar to create:

- **ZIP** — PAT files organized by target bank, with a `timidity.cfg` file and a manifest.
- **SF2** — a SoundFont converted from the project.
- **SFZ ZIP** — SFZ instrument files, WAV samples, and a manifest.

The application does not export SF3 directly. SF3 uses the SoundFont 2 generator model, so converting an exported SF2 to SF3 preserves its pan generators when the converter retains standard SoundFont data.

The ZIP export dialog lets you choose which patches to export and whether to include full patch names. You can also export an individual patch as `.PAT`, or use **Export This Instrument** in the editor to export the selected instrument.

## 9. Troubleshooting and Data Safety

- **Import controls are unavailable:** create or select a project first.
- **An imported file is rejected:** verify that it is a supported file type and that the file is valid. Only Surge VST2 FXP presets are supported for FXP import.
- **MIDI is silent or a patch fails to load:** confirm that the selected project contains patches for the MIDI program and bank. Check **View Libraries** for load errors or missing patches.
- **A microphone or MIDI controller is unavailable:** check browser support and permissions, then reconnect or reselect the device.
- **The browser slows down during conversion:** SoundFont and SFZ packages may expand significantly when converted. Close other memory-intensive tabs and ensure enough free browser storage is available.
- **Projects or patches are missing:** confirm that you are using the same browser profile and website. Browser data clearing removes locally stored IndexedDB content.

Export important work regularly. Deleting a project, clearing the library, or clearing site data can remove locally stored patches and samples.
