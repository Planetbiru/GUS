use serde_json::{json, Map, Value};
use std::error::Error;
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

const TAU: f64 = std::f64::consts::TAU;
const LOW_REGISTER_LAYER_START: f64 = 130.81278265;
const LOW_REGISTER_LAYER_END: f64 = 261.6255653;
const EQ_BANDS: [f64; 10] = [
    31.0, 63.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];
const MAX_RENDERED_SAMPLES: usize = 20_000_000;

pub type Preset = Map<String, Value>;
pub type Result<T> = std::result::Result<T, GeneratorError>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeneratorError(pub String);

impl fmt::Display for GeneratorError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl Error for GeneratorError {}

impl From<std::io::Error> for GeneratorError {
    fn from(error: std::io::Error) -> Self {
        Self(error.to_string())
    }
}

impl From<serde_json::Error> for GeneratorError {
    fn from(error: serde_json::Error) -> Self {
        Self(error.to_string())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PitchRange {
    pub from: i32,
    pub to: i32,
}

#[derive(Clone, Debug, Default)]
pub struct InstrumentInfo {
    pub id: i32,
    pub name: String,
}

#[derive(Clone, Debug)]
pub struct RenderedSample {
    pub pcm: Vec<f64>,
    pub length: usize,
    pub looped: bool,
    pub loop_start: usize,
    pub loop_end: usize,
    pub sample_rate: i32,
    pub natural_frequency: f64,
}

#[derive(Clone, Debug)]
pub struct PatchSample {
    pub name: String,
    pub pcm: Vec<f64>,
    pub looped: bool,
    pub sustain_loop: bool,
    pub loop_start: usize,
    pub loop_end: usize,
    pub sample_rate: f64,
    pub root_frequency: f64,
    pub low_frequency: f64,
    pub high_frequency: f64,
    pub scale_frequency: i32,
    pub sample_rate_hz_in_header: bool,
    pub envelope_rates: [u8; 6],
    pub envelope_offsets: [u8; 6],
    pub tremolo: [u8; 3],
    pub vibrato: [u8; 3],
}

#[derive(Clone, Debug, Default)]
pub struct GeneratedPatch {
    pub name: String,
    pub description: String,
    pub samples: Vec<PatchSample>,
}

#[derive(Clone, Debug, Default)]
pub struct GenerationResult {
    pub patch: GeneratedPatch,
    pub name: String,
    pub program: i32,
    pub is_drum: bool,
    pub waveform: Option<String>,
    pub pitch_range: PitchRange,
}

#[derive(Clone, Debug)]
pub struct GeneratorOptions {
    pub sample_rate: i32,
    pub duration: f64,
    pub preset_set_id: String,
    pub bank: i32,
    pub preset_root: PathBuf,
    pub use_preset_duration: bool,
}

impl Default for GeneratorOptions {
    fn default() -> Self {
        Self {
            sample_rate: 22050,
            duration: 0.25,
            preset_set_id: "gm".to_string(),
            bank: 0,
            preset_root: PathBuf::new(),
            use_preset_duration: true,
        }
    }
}

#[derive(Clone, Debug)]
pub struct GenerateOptions {
    pub is_drum: bool,
    pub program: i32,
    pub pitch_from: i32,
    pub pitch_to: i32,
    pub root_frequency: Option<f64>,
    pub waveform: Option<Value>,
}

impl Default for GenerateOptions {
    fn default() -> Self {
        Self {
            is_drum: false,
            program: 0,
            pitch_from: 0,
            pitch_to: 127,
            root_frequency: None,
            waveform: None,
        }
    }
}

#[derive(Clone, Debug)]
pub struct LoadedPresets {
    pub melodic: Preset,
    pub drum: Preset,
}

pub struct ProjectPatchGenerator {
    options: GeneratorOptions,
    melodic: Preset,
    drum: Preset,
}

impl ProjectPatchGenerator {
    pub fn new(mut options: GeneratorOptions) -> Result<Self> {
        let defaults = GeneratorOptions::default();
        if options.sample_rate == 0 {
            options.sample_rate = defaults.sample_rate;
        }
        if options.duration == 0.0 {
            options.duration = defaults.duration;
        }
        if options.preset_set_id.is_empty() {
            options.preset_set_id = defaults.preset_set_id;
        }
        if options.sample_rate <= 0 {
            return Err(GeneratorError(
                "Sample rate must be a positive integer.".into(),
            ));
        }
        checked_number(options.duration, "Duration", true, false)?;
        if options.bank < 0 {
            return Err(GeneratorError(
                "Preset bank must be a non-negative integer.".into(),
            ));
        }
        let loaded =
            load_project_presets(&options.preset_set_id, options.bank, &options.preset_root)?;
        let mut generator = Self {
            options,
            melodic: loaded.melodic,
            drum: loaded.drum,
        };
        generator.prepare(false)?;
        generator.prepare(true)?;
        Ok(generator)
    }

    fn prepare(&mut self, is_drum: bool) -> Result<()> {
        let set = if is_drum {
            &mut self.drum
        } else {
            &mut self.melodic
        };
        let error = if is_drum {
            "Drum preset data is unavailable or invalid."
        } else {
            "Melodic preset data is unavailable or invalid."
        };
        let gain = number(set.get("gain").unwrap_or(&JSON_NULL))
            .ok_or_else(|| GeneratorError(error.into()))?;
        if !gain.is_finite() || gain < 0.0 {
            return Err(GeneratorError(error.into()));
        }
        let id_key = if is_drum { "note" } else { "program" };
        let mut seen = [false; 128];
        let instruments = set
            .get_mut("instruments")
            .and_then(Value::as_array_mut)
            .ok_or_else(|| GeneratorError(error.into()))?;
        for value in instruments {
            let (number, has_graphic_equalizer) = {
                let instrument = value
                    .as_object()
                    .ok_or_else(|| GeneratorError(error.into()))?;
                let id = number(instrument.get(id_key).unwrap_or(&JSON_NULL))
                    .ok_or_else(|| GeneratorError(error.into()))?;
                let name_ok = instrument.get("name").and_then(Value::as_str).is_some();
                let short_name = instrument
                    .get("shortName")
                    .and_then(Value::as_str)
                    .ok_or_else(|| GeneratorError(error.into()))?;
                let description = instrument
                    .get("description")
                    .and_then(Value::as_str)
                    .ok_or_else(|| GeneratorError(error.into()))?;
                let preset = instrument
                    .get("preset")
                    .and_then(Value::as_object)
                    .ok_or_else(|| GeneratorError(error.into()))?;
                if id.fract() != 0.0
                    || !(0.0..=127.0).contains(&id)
                    || !name_ok
                    || short_name.chars().count() > 16
                    || description.is_empty()
                {
                    return Err(GeneratorError(error.into()));
                }
                (id as usize, preset.contains_key("graphicEqualizer"))
            };
            let description = value
                .get("description")
                .and_then(Value::as_str)
                .ok_or_else(|| GeneratorError(error.into()))?
                .chars()
                .take(60)
                .collect::<String>();
            if let Some(instrument) = value.as_object_mut() {
                instrument.insert("description".to_string(), Value::String(description));
            }
            if seen[number] {
                return Err(GeneratorError(format!(
                    "Duplicate preset identifier: {number}."
                )));
            }
            seen[number] = true;
            if !has_graphic_equalizer {
                let mut zeroes = Vec::with_capacity(10);
                zeroes.resize(10, Value::from(0));
                if let Some(preset) = value.get_mut("preset").and_then(Value::as_object_mut) {
                    preset.insert("graphicEqualizer".to_string(), Value::Array(zeroes));
                }
            }
        }
        if !is_drum && (seen.iter().filter(|v| **v).count() != 128 || !seen[0] || !seen[127]) {
            return Err(GeneratorError(
                "Melodic preset data must define every program from 0 to 127.".into(),
            ));
        }
        Ok(())
    }

    pub fn get_programs(&self, is_drum: bool) -> Vec<InstrumentInfo> {
        let set = if is_drum { &self.drum } else { &self.melodic };
        let key = if is_drum { "note" } else { "program" };
        set.get("instruments")
            .and_then(Value::as_array)
            .map(|instruments| {
                instruments
                    .iter()
                    .enumerate()
                    .map(|(index, item)| InstrumentInfo {
                        id: number(item.get(key).unwrap_or(&JSON_NULL)).unwrap_or(index as f64)
                            as i32,
                        name: item
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string(),
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn generate(&self, options: GenerateOptions) -> Result<GenerationResult> {
        generate(self, options)
    }
}

static JSON_NULL: Value = Value::Null;

fn field<'a>(value: &'a Value, key: &str) -> &'a Value {
    value.get(key).unwrap_or(&JSON_NULL)
}

fn number(value: &Value) -> Option<f64> {
    value.as_f64()
}

fn low_register_layer_gain(preset: &Value) -> Result<f64> {
    let value = field(preset, "lowRegisterLayer");
    if value.is_null() {
        return Ok(0.0);
    }
    let Some(gain) = number(value) else {
        return Err(GeneratorError(
            "Low-register layer gain must be a number from 0 to 1.".into(),
        ));
    };
    if !gain.is_finite() || !(0.0..=1.0).contains(&gain) {
        return Err(GeneratorError(
            "Low-register layer gain must be a number from 0 to 1.".into(),
        ));
    }
    Ok(gain)
}

fn low_register_layer_weight(frequency: f64) -> f64 {
    if frequency <= LOW_REGISTER_LAYER_START {
        return 1.0;
    }
    if frequency >= LOW_REGISTER_LAYER_END {
        return 0.0;
    }
    let position = (frequency / LOW_REGISTER_LAYER_START).log2();
    1.0 - smoothstep(position)
}

fn low_register_harmonics(preset: &Value, fallback: &[f64], weight: f64) -> Result<Vec<f64>> {
    let value = field(preset, "lowRegisterHarmonics");
    if value.is_null() {
        return Ok(fallback.to_vec());
    }
    let Some(values) = value.as_array() else {
        return Err(GeneratorError(
            "Low-register harmonics must be a non-empty array of non-negative numbers.".into(),
        ));
    };
    if values.is_empty() {
        return Err(GeneratorError(
            "Low-register harmonics must be a non-empty array of non-negative numbers.".into(),
        ));
    }
    let harmonics = values
        .iter()
        .map(|value| {
            let Some(amplitude) = number(value) else {
                return Err(GeneratorError(
                    "Low-register harmonics must be a non-empty array of non-negative numbers."
                        .into(),
                ));
            };
            if !amplitude.is_finite() || amplitude < 0.0 {
                return Err(GeneratorError(
                    "Low-register harmonics must be a non-empty array of non-negative numbers."
                        .into(),
                ));
            }
            Ok(amplitude)
        })
        .collect::<Result<Vec<_>>>()?;
    if weight >= 1.0 {
        return Ok(harmonics);
    }
    let length = fallback.len().max(harmonics.len());
    Ok((0..length)
        .map(|index| {
            let base = fallback.get(index).copied().unwrap_or(0.0);
            let tuned = harmonics.get(index).copied().unwrap_or(0.0);
            base * (1.0 - weight) + tuned * weight
        })
        .collect())
}

fn low_register_decay(preset: &Value, fallback: f64, weight: f64) -> Result<f64> {
    let value = field(preset, "lowRegisterDecay");
    if value.is_null() {
        return Ok(fallback);
    }
    let Some(decay) = number(value) else {
        return Err(GeneratorError(
            "Low-register decay must be a finite non-negative number.".into(),
        ));
    };
    if !decay.is_finite() || decay < 0.0 {
        return Err(GeneratorError(
            "Low-register decay must be a finite non-negative number.".into(),
        ));
    }
    Ok(fallback * (1.0 - weight) + decay * weight)
}

fn number_or(value: &Value, fallback: f64) -> f64 {
    number(value).unwrap_or(fallback)
}

fn string(value: &Value) -> Option<&str> {
    value.as_str()
}

fn field_number(value: &Value, key: &str, fallback: f64) -> f64 {
    number_or(field(value, key), fallback)
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::Number(v) => v.as_f64().unwrap_or(0.0) != 0.0,
        Value::String(v) => !v.is_empty(),
        Value::Array(v) => !v.is_empty(),
        Value::Object(v) => !v.is_empty(),
    }
}

fn checked_number(value: f64, label: &str, positive: bool, nonnegative: bool) -> Result<f64> {
    if !value.is_finite() || (positive && value <= 0.0) || (nonnegative && value < 0.0) {
        Err(GeneratorError(format!(
            "{label} has an invalid numeric value."
        )))
    } else {
        Ok(value)
    }
}

fn rounded_size(value: f64) -> Result<usize> {
    if !value.is_finite() || value < 0.0 || value > usize::MAX as f64 {
        return Err(GeneratorError(
            "Calculated sample position is invalid.".into(),
        ));
    }
    Ok(value.round_ties_even() as usize)
}

fn random_unit() -> f64 {
    static SEED: OnceLock<AtomicU64> = OnceLock::new();
    let seed = SEED.get_or_init(|| {
        let initial = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9e3779b97f4a7c15);
        AtomicU64::new(initial | 1)
    });
    let previous = seed.fetch_add(0x9e3779b97f4a7c15, Ordering::Relaxed);
    let mut x = previous;
    x ^= x >> 12;
    x ^= x << 25;
    x ^= x >> 27;
    let bits = x.wrapping_mul(0x2545f4914f6cdd1d) >> 11;
    bits as f64 / ((1u64 << 53) as f64)
}

fn load_json(path: &Path) -> Result<Preset> {
    let bytes = fs::read(path)
        .map_err(|e| GeneratorError(format!("Unable to open JSON file {}: {e}", path.display())))?;
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|e| GeneratorError(format!("Invalid JSON in {}: {e}", path.display())))?;
    value.as_object().cloned().ok_or_else(|| {
        GeneratorError(format!(
            "Invalid JSON root in {}: expected an object.",
            path.display()
        ))
    })
}

pub fn load_project_presets(
    preset_set_id: &str,
    bank: i32,
    requested_root: &Path,
) -> Result<LoadedPresets> {
    if preset_set_id.is_empty() {
        return Err(GeneratorError(
            "Preset set ID must be a non-empty string.".into(),
        ));
    }
    if bank < 0 {
        return Err(GeneratorError(
            "Preset bank must be a non-negative integer.".into(),
        ));
    }
    let root = if requested_root.as_os_str().is_empty() {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("presets")
    } else {
        requested_root.to_path_buf()
    };
    let catalog = load_json(&root.join("preset.json"))?;
    let catalog_value = Value::Object(catalog);
    let entries = field(&catalog_value, "presets")
        .as_array()
        .ok_or_else(|| GeneratorError("Preset catalog is unavailable or invalid.".into()))?;
    let selected = entries
        .iter()
        .find(|entry| string(field(entry, "presetId")) == Some(preset_set_id))
        .ok_or_else(|| GeneratorError(format!("Preset set '{preset_set_id}' is unavailable.")))?;
    let melodic_path = string(field(selected, "melodic")).unwrap_or("");
    let drum_path = string(field(selected, "drum")).unwrap_or("");
    if melodic_path.is_empty() || drum_path.is_empty() {
        return Err(GeneratorError(
            "Preset catalog entry is missing melodic or drum data.".into(),
        ));
    }
    let melodic_path = root.join(melodic_path);
    let drum_path = root.join(drum_path);
    let melodic = resolve_preset_bank(load_json(&melodic_path)?, bank)?;
    let drum = resolve_preset_bank(load_json(&drum_path)?, bank)?;
    Ok(LoadedPresets { melodic, drum })
}

pub fn resolve_preset_bank(mut preset_set: Preset, bank: i32) -> Result<Preset> {
    let banks = preset_set.get("banks").and_then(Value::as_array);
    let instruments = preset_set.get("instruments").and_then(Value::as_array);
    if banks.is_none() || instruments.is_some() {
        return Ok(preset_set);
    }
    let banks = banks.unwrap();
    let mut seen = Vec::new();
    let mut selected: Option<&Value> = None;
    for entry in banks {
        let id = number(field(entry, "bank"))
            .ok_or_else(|| GeneratorError("Preset bank data is unavailable or invalid.".into()))?;
        let name = string(field(entry, "name")).unwrap_or("");
        let description = string(field(entry, "description")).unwrap_or("");
        if id < 0.0
            || id.fract() != 0.0
            || name.is_empty()
            || description.is_empty()
            || field(entry, "instruments").as_array().is_none()
        {
            return Err(GeneratorError(
                "Preset bank data is unavailable or invalid.".into(),
            ));
        }
        let id = id as i32;
        if seen.contains(&id) {
            return Err(GeneratorError(
                "Preset bank data is unavailable or invalid.".into(),
            ));
        }
        seen.push(id);
        if id == bank {
            selected = Some(entry);
        }
    }
    let selected =
        selected.ok_or_else(|| GeneratorError(format!("Preset bank {bank} is unavailable.")))?;
    let resolved_instruments = field(selected, "instruments").clone();
    preset_set.insert("instruments".into(), resolved_instruments);
    Ok(preset_set)
}

pub fn get_pitch_ranges(is_drum: bool, program: i32, preset: &Value) -> Result<Vec<PitchRange>> {
    if is_drum {
        return Ok(vec![PitchRange { from: 1, to: 127 }]);
    }
    if let Some(zones) = preset.get("zones") {
        let zones = zones
            .as_array()
            .filter(|items| !items.is_empty())
            .ok_or_else(|| GeneratorError("Preset zones must be a non-empty array.".into()))?;
        let mut widths = Vec::new();
        let mut total = 0.0;
        for zone in zones {
            let Some(width) = number(zone).filter(|n| *n > 0.0) else {
                continue;
            };
            let width = width.min(128.0 - total);
            widths.push(width as i32);
            total += width;
            if total >= 128.0 {
                break;
            }
        }
        let total: i32 = widths.iter().sum();
        if total < 128 {
            if let Some(last) = widths.last_mut() {
                *last += 128 - total;
            } else {
                widths.push(128);
            }
        }
        let mut ranges = Vec::new();
        let mut start = 0;
        for width in widths {
            let end = start + width - 1;
            ranges.push(PitchRange {
                from: start,
                to: end,
            });
            start = end + 1;
        }
        return Ok(ranges);
    }
    if (32..=39).contains(&program) {
        return Ok(vec![
            PitchRange { from: 0, to: 5 },
            PitchRange { from: 6, to: 10 },
            PitchRange { from: 11, to: 15 },
            PitchRange { from: 16, to: 20 },
            PitchRange { from: 21, to: 25 },
            PitchRange { from: 26, to: 30 },
            PitchRange { from: 31, to: 35 },
            PitchRange { from: 36, to: 40 },
            PitchRange { from: 41, to: 45 },
            PitchRange { from: 46, to: 50 },
            PitchRange { from: 51, to: 55 },
            PitchRange { from: 56, to: 60 },
            PitchRange { from: 61, to: 66 },
            PitchRange { from: 67, to: 72 },
            PitchRange { from: 73, to: 95 },
            PitchRange { from: 96, to: 127 },
        ]);
    }
    if (88..=127).contains(&program) {
        return Ok(vec![
            PitchRange { from: 0, to: 19 },
            PitchRange { from: 20, to: 39 },
            PitchRange { from: 40, to: 59 },
            PitchRange { from: 60, to: 79 },
            PitchRange { from: 80, to: 99 },
            PitchRange { from: 100, to: 127 },
        ]);
    }
    if (0..=15).contains(&program) || (24..=31).contains(&program) || (40..=79).contains(&program) {
        return Ok(vec![
            PitchRange { from: 0, to: 15 },
            PitchRange { from: 16, to: 21 },
            PitchRange { from: 22, to: 27 },
            PitchRange { from: 28, to: 33 },
            PitchRange { from: 34, to: 39 },
            PitchRange { from: 40, to: 45 },
            PitchRange { from: 46, to: 50 },
            PitchRange { from: 51, to: 55 },
            PitchRange { from: 56, to: 60 },
            PitchRange { from: 61, to: 65 },
            PitchRange { from: 66, to: 70 },
            PitchRange { from: 71, to: 75 },
            PitchRange { from: 76, to: 80 },
            PitchRange { from: 81, to: 85 },
            PitchRange { from: 86, to: 91 },
            PitchRange { from: 92, to: 97 },
            PitchRange { from: 98, to: 103 },
            PitchRange { from: 104, to: 111 },
            PitchRange { from: 112, to: 127 },
        ]);
    }
    Ok(vec![
        PitchRange { from: 0, to: 11 },
        PitchRange { from: 12, to: 23 },
        PitchRange { from: 24, to: 35 },
        PitchRange { from: 36, to: 47 },
        PitchRange { from: 48, to: 59 },
        PitchRange { from: 60, to: 71 },
        PitchRange { from: 72, to: 83 },
        PitchRange { from: 84, to: 95 },
        PitchRange { from: 96, to: 107 },
        PitchRange { from: 108, to: 127 },
    ])
}

pub fn midi_pitch_to_frequency(pitch: f64) -> Result<f64> {
    checked_number(pitch, "MIDI pitch", false, false)?;
    Ok(440.0 * 2.0_f64.powf((pitch - 69.0) / 12.0))
}

pub fn normalize_pitch_range(from: i32, to: i32) -> Result<PitchRange> {
    if !(0..=127).contains(&from) || !(0..=127).contains(&to) || from > to {
        return Err(GeneratorError(
            "Pitch range must be MIDI notes from 0 to 127, with pitchFrom no greater than pitchTo."
                .into(),
        ));
    }
    Ok(PitchRange { from, to })
}

pub fn frequency_to_midi_pitch(millihertz: f64) -> Option<i32> {
    if !millihertz.is_finite() || millihertz <= 0.0 {
        return None;
    }
    Some(
        (69.0 + 12.0 * ((millihertz / 1000.0) / 440.0).log2() + 0.5)
            .floor()
            .clamp(0.0, 127.0) as i32,
    )
}

pub fn get_sample_rate_for_fundamental(sample_rate: f64, frequency: f64) -> Result<i32> {
    checked_number(sample_rate, "Sample rate", true, false)?;
    checked_number(frequency, "Root frequency", true, false)?;
    let rate = sample_rate.max((frequency / 0.49).floor() + 1.0);
    if rate > 65535.0 {
        return Err(GeneratorError(
            "The sample root frequency exceeds the GUS patch sample-rate limit.".into(),
        ));
    }
    Ok(rate.ceil() as i32)
}

pub fn waveform_harmonics(kind: &str, count: usize) -> Option<Vec<f64>> {
    if count == 0 {
        return None;
    }
    let organ = [
        1.0, 0.08, 0.72, 0.02, 0.52, 0.06, 0.38, 0.02, 0.3, 0.04, 0.22, 0.02, 0.16, 0.02, 0.12,
        0.08,
    ];
    let bell = [
        1.0, 0.08, 0.72, 0.06, 0.46, 0.035, 0.28, 0.025, 0.19, 0.015, 0.12, 0.01, 0.08, 0.008,
        0.05, 0.005,
    ];
    let mut out = vec![0.0; count];
    for (k, amp) in out.iter_mut().enumerate() {
        let order = (k + 1) as f64;
        *amp = match kind {
            "sine" => {
                if k == 0 {
                    1.0
                } else {
                    0.0
                }
            }
            "triangle" if (k + 1) % 2 == 1 => {
                let sign = if ((k / 2) % 2) == 0 { 1.0 } else { -1.0 };
                sign / (order * order)
            }
            "triangle" => 0.0,
            "square" if (k + 1) % 2 == 1 => 1.0 / order,
            "square" => 0.0,
            "saw" => 1.0 / order,
            "pulse" => {
                (std::f64::consts::PI * order / 4.0).sin()
                    / (order * (std::f64::consts::PI / 4.0).sin())
            }
            "organ" if k < organ.len() => organ[k],
            "organ" => 0.04 / order,
            "flute" => 1.0 / order.powf(2.4),
            "clarinet" if (k + 1) % 2 == 1 => 1.0 / order,
            "clarinet" => 0.025 / order,
            "reed" => 1.0 / order.powf(0.8),
            "string" => 1.0 / order.powf(1.15),
            "bell" if k < bell.len() => bell[k],
            "bell" => 0.0,
            "pluck" => 1.0 / order.powf(1.35),
            "hammer" => (-(order) / (count as f64 * 0.45)).exp() / order.sqrt(),
            "bow" => (if (k + 1) % 2 == 1 { 1.0 } else { 0.72 }) / order.powf(1.05),
            "breath" if k == 0 => 1.0,
            "breath" => 0.16 / order.powf(1.5),
            _ => return None,
        };
    }
    Some(out)
}

fn normalize(buffer: &mut [f64], target: f64) -> f64 {
    let peak = buffer
        .iter()
        .fold(0.0_f64, |peak, sample| peak.max(sample.abs()));
    if peak > 0.0 {
        let scale = target / peak;
        buffer.iter_mut().for_each(|sample| *sample *= scale);
    }
    peak
}

fn fade_in(buffer: &mut [f64], length: usize) {
    if length == 0 {
        return;
    }
    for (i, sample) in buffer.iter_mut().take(length).enumerate() {
        *sample *= i as f64 / length as f64;
    }
}

fn fade_out(buffer: &mut [f64], length: usize) {
    let count = length.min(buffer.len());
    if count == 0 {
        return;
    }
    let size = buffer.len();
    for i in 0..count {
        buffer[size - 1 - i] *= i as f64 / count as f64;
    }
}

fn highpass(buffer: &mut [f64], cutoff: f64, sample_rate: i32) -> Result<()> {
    if cutoff <= 0.0 || sample_rate <= 0 {
        return Err(GeneratorError(
            "Filter cutoff and sample rate must be positive.".into(),
        ));
    }
    let rc = 1.0 / (TAU * cutoff);
    let dt = 1.0 / sample_rate as f64;
    let a = rc / (rc + dt);
    let (mut previous_input, mut previous_output) = (0.0, 0.0);
    for sample in buffer {
        let input = *sample;
        let output = a * (previous_output + input - previous_input);
        previous_input = input;
        previous_output = output;
        *sample = output;
    }
    Ok(())
}

fn lowpass(buffer: &mut [f64], cutoff: f64, sample_rate: i32) -> Result<()> {
    if cutoff <= 0.0 || sample_rate <= 0 {
        return Err(GeneratorError(
            "Filter cutoff and sample rate must be positive.".into(),
        ));
    }
    let rc = 1.0 / (TAU * cutoff);
    let dt = 1.0 / sample_rate as f64;
    let a = dt / (rc + dt);
    let mut previous = 0.0;
    for sample in buffer {
        previous += a * (*sample - previous);
        *sample = previous;
    }
    Ok(())
}

fn pink_noise(length: usize) -> Vec<f64> {
    let mut out = vec![0.0; length];
    let mut state = [0.0; 7];
    let coefficients = [0.99886, 0.99332, 0.969, 0.8665, 0.55, -0.7616];
    let scales = [
        0.0555179, 0.0750759, 0.153852, 0.3104856, 0.5329522, -0.016898,
    ];
    for sample in &mut out {
        let white = random_unit() * 2.0 - 1.0;
        let mut sum = 0.0;
        for j in 0..6 {
            state[j] = coefficients[j] * state[j] + scales[j] * white;
            sum += state[j];
        }
        *sample = (sum + state[6] + white * 0.5362) * 0.11;
        state[6] = white * 0.115926;
    }
    out
}

fn brown_noise(length: usize) -> Vec<f64> {
    let mut out = Vec::with_capacity(length);
    let mut last = 0.0;
    for _ in 0..length {
        last = (last + 0.02 * (random_unit() * 2.0 - 1.0)) / 1.02;
        out.push(last * 3.5);
    }
    out
}

fn peak_filter(buffer: &mut [f64], frequency: f64, q: f64, gain_db: f64, sample_rate: i32) {
    if frequency == 0.0 || frequency >= sample_rate as f64 * 0.49 {
        return;
    }
    let w = TAU * frequency / sample_rate as f64;
    let alpha = w.sin() / (2.0 * q.max(0.0).max(0.1));
    let a = 10.0_f64.powf(gain_db / 40.0);
    let a0 = 1.0 + alpha / a;
    let (b0, b1, b2) = (
        (1.0 + alpha * a) / a0,
        -2.0 * w.cos() / a0,
        (1.0 - alpha * a) / a0,
    );
    let (a1, a2) = (-2.0 * w.cos() / a0, (1.0 - alpha / a) / a0);
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for sample in buffer {
        let x = *sample;
        let y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        *sample = y;
    }
}

fn apply_graphic_equalizer(buffer: &mut [f64], gains: &Value, sample_rate: i32) -> Result<()> {
    let gains = gains
        .as_array()
        .filter(|items| items.len() == EQ_BANDS.len())
        .ok_or_else(|| {
            GeneratorError("Graphic equalizer must contain 10 gains between -12 and +12 dB.".into())
        })?;
    let mut validated_gains = Vec::with_capacity(gains.len());
    for value in gains {
        let gain = number(value).ok_or_else(|| {
            GeneratorError("Graphic equalizer must contain 10 gains between -12 and +12 dB.".into())
        })?;
        if !gain.is_finite() || !(-12.0..=12.0).contains(&gain) {
            return Err(GeneratorError(
                "Graphic equalizer must contain 10 gains between -12 and +12 dB.".into(),
            ));
        }
        validated_gains.push(gain);
    }
    if validated_gains.iter().all(|gain| *gain == 0.0) {
        return Ok(());
    }
    for (i, gain) in validated_gains.into_iter().enumerate() {
        if gain != 0.0 {
            peak_filter(buffer, EQ_BANDS[i], 1.4, gain, sample_rate);
        }
    }
    Ok(())
}

fn apply_formants(buffer: &mut [f64], formants: &Value, sample_rate: i32) -> Result<()> {
    let formants = formants
        .as_array()
        .ok_or_else(|| GeneratorError("Formants must be an array.".into()))?;
    for formant in formants {
        peak_filter(
            buffer,
            field_number(formant, "frequency", 0.0),
            field_number(formant, "qualityFactor", 0.0),
            field_number(formant, "gain", 0.0),
            sample_rate,
        );
    }
    Ok(())
}

fn brightness_sweep(buffer: &mut [f64], start_hz: f64, end_hz: f64, sample_rate: i32) {
    if buffer.is_empty() || start_hz == 0.0 || end_hz == 0.0 {
        return;
    }
    let log_ratio = (end_hz / start_hz).ln();
    let mut previous = 0.0;
    let length = buffer.len();
    for (i, sample) in buffer.iter_mut().enumerate() {
        let position = if length > 1 {
            i as f64 / (length - 1) as f64
        } else {
            0.0
        };
        let frequency =
            (start_hz * (log_ratio * position).exp()).clamp(20.0, sample_rate as f64 * 0.49);
        let rc = 1.0 / (TAU * frequency);
        let dt = 1.0 / sample_rate as f64;
        let a = dt / (rc + dt);
        previous += a * (*sample - previous);
        *sample = previous;
    }
}

fn soft_clip(buffer: &mut [f64], drive: f64) {
    if drive <= 0.0 {
        return;
    }
    let normalization = drive.tanh();
    buffer
        .iter_mut()
        .for_each(|x| *x = (*x * drive).tanh() / normalization);
}

fn guitar_amplifier(buffer: &mut [f64], config: &Value, sample_rate: i32) -> Result<()> {
    if !config.is_object() {
        return Err(GeneratorError(
            "Guitar amplifier configuration must be an object.".into(),
        ));
    }
    if field(config, "enabled").as_bool() == Some(false) {
        return Ok(());
    }
    let character = field_number(config, "character", 0.5);
    if !(0.0..=1.0).contains(&character) {
        return Err(GeneratorError(
            "Guitar amplifier character must be a number from 0 to 1.".into(),
        ));
    }
    let presence = if let Some(value) = config.get("presence") {
        number(value)
            .filter(|gain| gain.is_finite() && (-12.0..=12.0).contains(gain))
            .ok_or_else(|| {
                GeneratorError(
                    "Guitar amplifier presence must be a finite number from -12 to 12 dB.".into(),
                )
            })?
    } else {
        0.0
    };
    let tone_gain = |key| {
        if let Some(value) = config.get(key) {
            number(value)
                .filter(|gain| gain.is_finite() && (-12.0..=12.0).contains(gain))
                .ok_or_else(|| {
                    GeneratorError(
                        "Guitar amplifier tone gains must be finite numbers from -12 to 12 dB."
                            .into(),
                    )
                })
        } else {
            Ok(0.0)
        }
    };
    let bass = tone_gain("bass")?;
    let middle = tone_gain("middle")?;
    let treble = tone_gain("treble")?;
    let mid_frequency = if let Some(value) = config.get("midFrequency") {
        number(value)
            .filter(|frequency| frequency.is_finite() && (400.0..=2500.0).contains(frequency))
            .ok_or_else(|| {
                GeneratorError(
                    "Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz."
                        .into(),
                )
            })?
    } else {
        850.0
    };
    let range = (character - 0.5) * 2.0;
    let preamp = field_number(config, "preampCutoff", 0.0) * 2.0_f64.powf(range * 0.55);
    if preamp > 0.0 {
        highpass(buffer, preamp, sample_rate)?;
    }
    let drive = field_number(config, "drive", 1.0).max(0.1) * 2.0_f64.powf(range * 1.5);
    let bias = field_number(config, "bias", 0.0);
    let mix = (field_number(config, "mix", 1.0) + range * 0.15).clamp(0.0, 1.0);
    let clip = (field_number(config, "clip", 0.0) + range * 0.22).clamp(0.0, 1.0);
    let bias_offset = (bias * drive).tanh();
    let clipped_bias = (bias * drive).clamp(-1.0, 1.0);
    for sample in buffer.iter_mut() {
        let dry = *sample;
        let driven = (dry + bias) * drive;
        let distorted = ((driven.tanh() - bias_offset) * (1.0 - clip))
            + ((driven.clamp(-1.0, 1.0) - clipped_bias) * clip);
        *sample = dry * (1.0 - mix) + distorted * mix;
    }
    let cabinet = field_number(config, "cabinetCutoff", 0.0) * 2.0_f64.powf(range * 0.75);
    if cabinet > 0.0 {
        lowpass(buffer, cabinet, sample_rate)?;
    }
    if bass != 0.0 {
        peak_filter(buffer, 120.0, 0.7, bass, sample_rate);
    }
    if middle != 0.0 {
        peak_filter(buffer, mid_frequency, 0.8, middle, sample_rate);
    }
    if treble != 0.0 {
        peak_filter(buffer, 6000.0, 0.7, treble, sample_rate);
    }
    if presence != 0.0 {
        peak_filter(buffer, 3500.0, 0.8, presence, sample_rate);
    }
    Ok(())
}

fn bandpass_noise(
    length: usize,
    center_frequency: f64,
    q: f64,
    sample_rate: i32,
    kind: &str,
) -> Vec<f64> {
    let mut buffer = match kind {
        "pink" => pink_noise(length),
        "brown" => brown_noise(length),
        _ => (0..length).map(|_| random_unit() * 2.0 - 1.0).collect(),
    };
    let center = center_frequency.clamp(1.0, sample_rate as f64 * 0.49);
    let w = TAU * center / sample_rate as f64;
    let alpha = w.sin() / (2.0 * if q == 0.0 { 1.0 } else { q }.max(0.1));
    let a0 = 1.0 + alpha;
    let b0 = alpha / a0;
    let b2 = -alpha / a0;
    let a1 = -2.0 * w.cos() / a0;
    let a2 = (1.0 - alpha) / a0;
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for sample in &mut buffer {
        let x = *sample;
        let y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        *sample = y;
    }
    buffer
}

pub fn encode_result(result: &GenerationResult) -> Result<Vec<u8>> {
    encode_patch(&result.patch)
}

pub fn encode_patch(patch: &GeneratedPatch) -> Result<Vec<u8>> {
    if patch.samples.is_empty() || patch.samples.len() > 255 {
        return Err(GeneratorError(
            "A GUS patch must contain between 1 and 255 samples per layer.".into(),
        ));
    }
    let mut layer_size: u64 = 47;
    for sample in &patch.samples {
        if sample.pcm.is_empty() {
            return Err(GeneratorError("Patch PCM data must not be empty.".into()));
        }
        if sample.pcm.len() as u64 > (u32::MAX as u64 - 96) / 2 {
            return Err(GeneratorError(
                "Patch sample exceeds the GUS format size limit.".into(),
            ));
        }
        checked_number(sample.root_frequency, "Root frequency", true, false)?;
        checked_number(sample.low_frequency, "Low frequency", true, false)?;
        checked_number(sample.high_frequency, "High frequency", true, false)?;
        checked_number(sample.sample_rate, "Sample rate", true, false)?;
        if !(0..=127).contains(&sample.scale_frequency) {
            return Err(GeneratorError(
                "Scale frequency must be an integer MIDI pitch from 0 to 127.".into(),
            ));
        }
        if sample.looped
            && (sample.loop_end <= sample.loop_start || sample.loop_end > sample.pcm.len())
        {
            return Err(GeneratorError(
                "Loop points must be increasing sample indices within the PCM data.".into(),
            ));
        }
        layer_size += 96 + sample.pcm.len() as u64 * 2;
        let rate_field = if sample.sample_rate_hz_in_header {
            sample.sample_rate.round_ties_even()
        } else {
            (1_000_000_000.0 / sample.sample_rate).round_ties_even()
        };
        if !(0.0..=65535.0).contains(&rate_field) {
            return Err(GeneratorError("Sample rate does not fit the 16-bit GUS header field; use sampleRateHzInHeader for low-rate PCM.".into()));
        }
    }
    if layer_size > u32::MAX as u64 - 63 {
        return Err(GeneratorError(
            "GUS patch exceeds the format size limit.".into(),
        ));
    }
    let instrument_size = 63 + layer_size as u32;
    let data_size = instrument_size;
    let mut out = Vec::with_capacity(129 + data_size as usize);
    append_fixed(&mut out, "GF1PATCH110", 12);
    append_fixed(&mut out, "ID#000002", 10);
    append_fixed(&mut out, "Generated by Rust ProjectPatchGenerator", 60);
    append_u8(&mut out, 1);
    append_u8(&mut out, 1);
    append_u8(&mut out, 1);
    append_u16(&mut out, patch.samples.len() as u32);
    append_u16(&mut out, 100);
    append_u32(&mut out, data_size as u64);
    out.resize(out.len() + 36, 0);
    append_u16(&mut out, 0);
    append_fixed(&mut out, &patch.name, 16);
    append_u32(&mut out, instrument_size as u64);
    append_u8(&mut out, 1);
    out.resize(out.len() + 40, 0);
    append_u8(&mut out, 0);
    append_u8(&mut out, 0);
    append_u32(&mut out, layer_size);
    append_u8(&mut out, patch.samples.len() as u32);
    out.resize(out.len() + 40, 0);

    for sample in &patch.samples {
        append_fixed(
            &mut out,
            &sample.name.chars().take(7).collect::<String>(),
            7,
        );
        append_u8(&mut out, 0);
        append_u32(&mut out, (sample.pcm.len() * 2) as u64);
        append_u32(
            &mut out,
            if sample.looped {
                (sample.loop_start * 2) as u64
            } else {
                0
            },
        );
        append_u32(
            &mut out,
            if sample.looped {
                (sample.loop_end * 2) as u64
            } else {
                0
            },
        );
        let rate = if sample.sample_rate_hz_in_header {
            sample.sample_rate.round_ties_even()
        } else {
            (1_000_000_000.0 / sample.sample_rate).round_ties_even()
        };
        append_u16(&mut out, rate as u32);
        append_u32(&mut out, sample.low_frequency.round_ties_even() as u64);
        append_u32(&mut out, sample.high_frequency.round_ties_even() as u64);
        append_u32(&mut out, sample.root_frequency.round_ties_even() as u64);
        append_u16(&mut out, 0);
        append_u8(&mut out, 7);
        if sample.looped {
            sample
                .envelope_rates
                .iter()
                .for_each(|x| append_u8(&mut out, *x as u32));
            sample
                .envelope_offsets
                .iter()
                .for_each(|x| append_u8(&mut out, *x as u32));
        } else {
            out.extend_from_slice(&[0; 6]);
            out.extend_from_slice(&[255, 255, 255, 0, 0, 0]);
        }
        sample
            .tremolo
            .iter()
            .for_each(|x| append_u8(&mut out, *x as u32));
        out.extend_from_slice(&[0; 3]);
        let mut mode = 1u8;
        if sample.looped {
            mode |= 0x04 | 0x40;
            if sample.sustain_loop {
                mode |= 0x20;
            }
        }
        append_u8(&mut out, mode as u32);
        append_u16(&mut out, sample.scale_frequency as u32);
        append_u16(&mut out, 1024);
        out.resize(out.len() + 36, 0);
        out.extend_from_slice(&pcm16(&sample.pcm));
    }
    if out.len() != 129 + data_size as usize {
        return Err(GeneratorError(
            "Internal GUS patch size calculation failed.".into(),
        ));
    }
    Ok(out)
}

fn append_u8(out: &mut Vec<u8>, value: u32) {
    out.push(value as u8);
}

fn append_u16(out: &mut Vec<u8>, value: u32) {
    append_u8(out, value);
    append_u8(out, value >> 8);
}

fn append_u32(out: &mut Vec<u8>, value: u64) {
    append_u8(out, value as u32);
    append_u8(out, (value >> 8) as u32);
    append_u8(out, (value >> 16) as u32);
    append_u8(out, (value >> 24) as u32);
}

fn append_fixed(out: &mut Vec<u8>, value: &str, size: usize) {
    for i in 0..size {
        match value.as_bytes().get(i) {
            Some(byte) if *byte < 0x80 => out.push(*byte),
            Some(_) => out.push(b'?'),
            None => out.push(0),
        }
    }
}

fn pcm16(samples: &[f64]) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        let value = (sample.clamp(-1.0, 1.0) * 32768.0 + 0.5)
            .floor()
            .clamp(-32768.0, 32767.0) as i16;
        out.extend_from_slice(&value.to_le_bytes());
    }
    out
}

fn array(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or(&[])
}

fn field_true(value: &Value, key: &str) -> bool {
    field(value, key).as_bool().unwrap_or(false)
}

fn numeric_array(value: &Value, fallback: &[f64]) -> Vec<f64> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .map(|item| number(item).unwrap_or(0.0))
                .collect()
        })
        .unwrap_or_else(|| fallback.to_vec())
}

fn smoothstep(value: f64) -> f64 {
    let value = value.clamp(0.0, 1.0);
    value * value * (3.0 - 2.0 * value)
}

#[derive(Clone)]
struct ToneState {
    config: Value,
    phase: f64,
    mod_phase: f64,
}

#[derive(Clone)]
struct MembraneMode {
    f_start: f64,
    f_end: f64,
    pitch_decay: f64,
    amp: f64,
    decay: f64,
    phase: f64,
}

#[derive(Clone)]
struct MetallicMode {
    frequency: f64,
    phase: f64,
    amp: f64,
    decay: f64,
}

#[derive(Clone)]
struct NoiseLayer {
    config: Value,
    buffer: Vec<f64>,
}

fn build_noise(config: &Value, count: usize, sample_rate: i32) -> Vec<f64> {
    let kind = field(config, "type").as_str().unwrap_or("white");
    let bandpass = field(config, "bandpass");
    if truthy(bandpass) {
        return bandpass_noise(
            count,
            field_number(bandpass, "center", 0.0),
            field_number(bandpass, "qualityFactor", 1.0),
            sample_rate,
            kind,
        );
    }
    match kind {
        "pink" => pink_noise(count),
        "brown" => brown_noise(count),
        _ => (0..count).map(|_| random_unit() * 2.0 - 1.0).collect(),
    }
}

pub fn render_drum(preset: &Value, sample_rate: i32) -> Result<RenderedSample> {
    if !preset.is_object() {
        return Err(GeneratorError("Drum preset must be an object.".into()));
    }
    if sample_rate <= 0 {
        return Err(GeneratorError("Sample rate must be positive.".into()));
    }
    let envelope = field(preset, "envelope");
    if !envelope.is_null() && !envelope.is_object() {
        return Err(GeneratorError("Drum envelope must be an object.".into()));
    }
    let attack_seconds = if let Some(value) = envelope.get("attack") {
        number(value)
            .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
            .ok_or_else(|| {
                GeneratorError("Drum envelope attack must be a finite non-negative number.".into())
            })?
    } else {
        0.0
    };
    let onset_delay = if let Some(value) = preset.get("onsetDelay") {
        number(value)
            .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
            .ok_or_else(|| {
                GeneratorError("Drum onset delay must be a finite non-negative number.".into())
            })?
    } else {
        0.0
    };
    let mut duration = field_number(preset, "duration", 0.5);
    if duration == 0.0 {
        duration = 0.5;
    }
    let length = rounded_size(sample_rate as f64 * duration)?;
    if length == 0 || length > MAX_RENDERED_SAMPLES {
        return Err(GeneratorError(
            "Rendered sample length is invalid or too large.".into(),
        ));
    }
    let onset_delay_samples = rounded_size((sample_rate as f64 * onset_delay + 0.5).floor())?;
    let rendered_length = length
        .checked_add(onset_delay_samples)
        .filter(|value| *value <= MAX_RENDERED_SAMPLES)
        .ok_or_else(|| {
            GeneratorError("Rendered sample length is invalid or too large.".into())
        })?;
    let mut output = vec![0.0; length];

    let mut tones: Vec<ToneState> = array(field(preset, "tones"))
        .iter()
        .map(|config| ToneState {
            config: config.clone(),
            phase: 0.0,
            mod_phase: 0.0,
        })
        .collect();
    let mut membrane = Vec::<MembraneMode>::new();
    let membrane_config = field(preset, "membrane");
    if truthy(membrane_config) {
        let base = field_number(membrane_config, "frequency", 200.0);
        let pitch_decay = nonzero_or(field_number(membrane_config, "pitchDecay", 0.05), 0.05);
        let decay = nonzero_or(field_number(membrane_config, "decay", 0.4), 0.4);
        let ratios = [1.0, 1.593, 2.136, 2.295, 2.653, 2.917, 3.156];
        let amps = [1.0, 0.55, 0.3, 0.2, 0.13, 0.08, 0.05];
        let decays = [1.0, 0.75, 0.55, 0.45, 0.35, 0.28, 0.22];
        let modes = array(field(membrane_config, "modes"));
        if !modes.is_empty() {
            for mode in modes {
                let ratio = field_number(mode, "ratio", 1.0);
                let start_ratio = nonzero_or(field_number(mode, "startRatio", 1.2), 1.2);
                membrane.push(MembraneMode {
                    f_start: base * ratio * start_ratio,
                    f_end: base * ratio,
                    pitch_decay,
                    amp: field_number(mode, "amplitude", 0.0),
                    decay: decay * field_number(mode, "decay", 1.0),
                    phase: 0.0,
                });
            }
        } else {
            for i in 0..ratios.len() {
                membrane.push(MembraneMode {
                    f_start: base * ratios[i] * 1.2,
                    f_end: base * ratios[i],
                    pitch_decay,
                    amp: amps[i],
                    decay: decay * decays[i],
                    phase: 0.0,
                });
            }
        }
    }

    let mut metallic = Vec::<MetallicMode>::new();
    let metallic_config = field(preset, "metallic");
    if truthy(metallic_config) {
        let base = field_number(metallic_config, "baseFreq", 400.0);
        let decay = field_number(metallic_config, "decay", 0.3);
        let amp = field_number(metallic_config, "amplitude", 0.5);
        let random_phase = field_true(metallic_config, "randomPhase");
        let default_partials = [1.0, 1.34, 1.71, 2.04, 2.42, 2.83, 3.17, 3.62, 4.15, 4.68];
        let partials = numeric_array(field(metallic_config, "partials"), &default_partials);
        let modes = array(field(metallic_config, "modes"));
        if !modes.is_empty() {
            for mode in modes {
                metallic.push(MetallicMode {
                    frequency: base * field_number(mode, "ratio", 0.0),
                    phase: if random_phase { random_unit() } else { 0.0 },
                    amp: field_number(mode, "amplitude", 0.0),
                    decay: field_number(mode, "decay", 0.0),
                });
            }
        } else {
            for (i, ratio) in partials.iter().enumerate() {
                metallic.push(MetallicMode {
                    frequency: base * ratio,
                    phase: if random_phase { random_unit() } else { 0.0 },
                    amp: amp / (1.0 + i as f64 * 0.35),
                    decay: decay / (1.0 + i as f64 * 0.25),
                });
            }
        }
    }

    let mut impacts = Vec::<NoiseLayer>::new();
    if let Some(items) = field(preset, "impacts").as_array() {
        for config in items {
            impacts.push(NoiseLayer {
                config: config.clone(),
                buffer: build_noise(config, length, sample_rate),
            });
        }
    } else if truthy(field(preset, "impact")) {
        let config = field(preset, "impact").clone();
        impacts.push(NoiseLayer {
            buffer: build_noise(&config, length, sample_rate),
            config,
        });
    }
    let noise = if truthy(field(preset, "noise")) {
        let config = field(preset, "noise").clone();
        Some(NoiseLayer {
            buffer: build_noise(&config, length, sample_rate),
            config,
        })
    } else {
        None
    };
    let mut noise_layers = Vec::<NoiseLayer>::new();
    for config in array(field(preset, "noiseLayers")) {
        noise_layers.push(NoiseLayer {
            config: config.clone(),
            buffer: build_noise(config, length, sample_rate),
        });
    }

    let mut burst_samples = Vec::<f64>::new();
    let burst_config = field(preset, "noiseBursts");
    if truthy(burst_config) {
        burst_samples.resize(length, 0.0);
        let default_bands = vec![
            json!({"center":900.0,"qualityFactor":0.7,"amplitude":0.31}),
            json!({"center":1800.0,"qualityFactor":0.75,"amplitude":0.69}),
            json!({"center":3400.0,"qualityFactor":0.8,"amplitude":0.60}),
            json!({"center":6500.0,"qualityFactor":0.7,"amplitude":0.24}),
        ];
        let bands = field(burst_config, "bands")
            .as_array()
            .unwrap_or(&default_bands);
        let burst_len = rounded_size(sample_rate as f64 * 0.08)?.max(256);
        let mut banks = Vec::<(Vec<f64>, f64)>::new();
        for band in bands {
            let mut buffer = bandpass_noise(
                burst_len,
                field_number(band, "center", 0.0),
                field_number(band, "qualityFactor", 0.7),
                sample_rate,
                "white",
            );
            let rms =
                (buffer.iter().map(|x| x * x).sum::<f64>() / buffer.len().max(1) as f64).sqrt();
            if rms > 0.0 {
                buffer.iter_mut().for_each(|x| *x /= rms);
            }
            banks.push((buffer, field_number(band, "amplitude", 0.0)));
        }
        let mut add_clap = |start: usize, intensity: f64| -> Result<()> {
            let fd = 0.004 + random_unit() * 0.009;
            let rd = 0.018 + random_unit() * 0.045;
            let size = rounded_size(sample_rate as f64 * (0.008 + random_unit() * 0.045))?;
            let attack =
                rounded_size(sample_rate as f64 * (0.0004 + random_unit() * 0.0012))?.max(1);
            let offsets: Vec<usize> = banks
                .iter()
                .map(|(buffer, _)| {
                    if buffer.is_empty() {
                        0
                    } else {
                        (random_unit() * buffer.len() as f64) as usize % buffer.len()
                    }
                })
                .collect();
            for j in 0..size {
                if start + j >= length {
                    break;
                }
                let t = j as f64 / sample_rate as f64;
                let envelope = (j as f64 / attack as f64).min(1.0)
                    * (0.72 * (-t / fd).exp() + 0.28 * (-t / rd).exp());
                let mixed: f64 = banks
                    .iter()
                    .enumerate()
                    .filter_map(|(k, (buffer, band_amp))| {
                        (!buffer.is_empty())
                            .then_some(buffer[(offsets[k] + j) % buffer.len()] * band_amp)
                    })
                    .sum();
                burst_samples[start + j] += mixed * envelope * intensity;
            }
            Ok(())
        };
        let density = field_number(burst_config, "density", 155.0).max(1.0);
        let mut time = random_unit() * 0.012;
        while time < length as f64 / sample_rate as f64 {
            let start = rounded_size(time * sample_rate as f64)?;
            let intensity = 0.35 + random_unit() * 0.9;
            add_clap(start, intensity)?;
            if random_unit() < 0.24 {
                let offset = rounded_size(sample_rate as f64 * (0.006 + random_unit() * 0.018))?;
                add_clap(start + offset, intensity * (0.18 + random_unit() * 0.3))?;
            }
            time += -random_unit().max(1e-6).ln() / density;
        }
        normalize(&mut burst_samples, field_number(burst_config, "peak", 0.95));
    }

    let mut tones_at = |time: f64| -> f64 {
        let mut total = 0.0;
        for tone in &mut tones {
            let delay = field_number(&tone.config, "delay", 0.0).max(0.0);
            let elapsed = time - delay;
            if elapsed < 0.0 {
                continue;
            }
            let frequency = if let Some(peak) = tone.config.get("peakFrequency").and_then(Value::as_f64) {
                let rise = field_number(&tone.config, "riseTime", 0.1).max(0.001);
                let fall = field_number(&tone.config, "fallTime", 0.03).max(0.001);
                if elapsed < rise {
                    let progress = elapsed / rise;
                    let eased = progress * progress * (3.0 - 2.0 * progress);
                    field_number(&tone.config, "startFrequency", 0.0)
                        + (peak - field_number(&tone.config, "startFrequency", 0.0)) * eased
                } else {
                    let progress = ((elapsed - rise) / fall).min(1.0);
                    peak + (field_number(&tone.config, "endFrequency", 0.0) - peak) * progress * progress
                }
            } else {
                let pitch_decay = nonzero_or(field_number(&tone.config, "pitchDecay", 0.02), 0.02);
                field_number(&tone.config, "endFrequency", 0.0)
                    + (field_number(&tone.config, "startFrequency", 0.0)
                        - field_number(&tone.config, "endFrequency", 0.0))
                        * (-elapsed / pitch_decay).exp()
            };
            tone.phase = (tone.phase + frequency / sample_rate as f64).rem_euclid(1.0);
            let mut value = (TAU * tone.phase).sin();
            let fm = field(&tone.config, "frequencyModulation");
            if truthy(fm) {
                tone.mod_phase = (tone.mod_phase
                    + frequency * field_number(fm, "ratio", 0.0) / sample_rate as f64)
                    .rem_euclid(1.0);
                value = (TAU * tone.phase
                    + (TAU * tone.mod_phase).sin() * field_number(fm, "index", 0.0))
                .sin();
            }
            let amp = nonzero_or(field_number(&tone.config, "amplitude", 1.0), 1.0);
            let decay = nonzero_or(field_number(&tone.config, "decay", 0.3), 0.3);
            total += value * amp * (-elapsed / decay).exp();
        }
        total
    };
    let noise_at = |time: f64, layer: &NoiseLayer| -> f64 {
        let amp = field_number(&layer.config, "amplitude", 0.0);
        if amp == 0.0 || layer.buffer.is_empty() {
            return 0.0;
        }
        let index = ((time * sample_rate as f64).floor() as usize).min(layer.buffer.len() - 1);
        let attack_time = field_number(&layer.config, "attack", 0.0);
        let attack_progress = if attack_time > 0.0 {
            (time / attack_time).min(1.0)
        } else {
            1.0
        };
        let decay = nonzero_or(field_number(&layer.config, "decay", 0.1), 0.1);
        layer.buffer[index] * amp * smoothstep(attack_progress) * (-time / decay).exp()
    };
    let mut membrane_at = |time: f64| -> f64 {
        let mut result = 0.0;
        for mode in &mut membrane {
            let frequency = mode.f_end
                + (mode.f_start - mode.f_end) * (-time / nonzero_or(mode.pitch_decay, 0.05)).exp();
            mode.phase = (mode.phase + frequency / sample_rate as f64).rem_euclid(1.0);
            result += (TAU * mode.phase).sin() * mode.amp * (-time / mode.decay).exp();
        }
        result
    };
    let mut metallic_at = |time: f64| -> f64 {
        let mut result = 0.0;
        for mode in &mut metallic {
            mode.phase = (mode.phase + mode.frequency / sample_rate as f64).rem_euclid(1.0);
            result += (TAU * mode.phase).sin() * mode.amp * (-time / mode.decay).exp();
        }
        result
    };
    let impact_at = |time: f64, layer: &NoiseLayer| -> f64 {
        let elapsed = time - field_number(&layer.config, "delay", 0.0);
        let duration = nonzero_or(field_number(&layer.config, "duration", 0.06), 0.06);
        if elapsed < 0.0 || elapsed >= duration || layer.buffer.is_empty() {
            return 0.0;
        }
        let index = ((elapsed * sample_rate as f64).floor() as usize).min(layer.buffer.len() - 1);
        let amp = nonzero_or(field_number(&layer.config, "amplitude", 1.0), 1.0);
        let decay = nonzero_or(field_number(&layer.config, "decay", 0.015), 0.015);
        layer.buffer[index] * amp * (-elapsed / decay).exp()
    };

    let burst_times = array(field(preset, "bursts"));
    let click = field(preset, "click");
    for (i, output_sample) in output.iter_mut().enumerate() {
        let time = i as f64 / sample_rate as f64;
        let mut sample = tones_at(time);
        if !burst_samples.is_empty() {
            sample += burst_samples[i];
        }
        sample += membrane_at(time);
        sample += metallic_at(time);
        for impact in &impacts {
            sample += impact_at(time, impact);
        }
        if let Some(noise) = &noise {
            sample += noise_at(time, noise);
        }
        for layer in &noise_layers {
            sample += noise_at(time, layer);
        }
        if truthy(click) {
            let click_duration = field_number(click, "duration", 0.0);
            if click_duration > 0.0 && time < click_duration {
                sample += (random_unit() * 2.0 - 1.0)
                    * field_number(click, "amplitude", 0.0)
                    * (1.0 - time / click_duration);
            }
        }
        for burst_time in burst_times {
            if let Some(start) = number(burst_time) {
                if start <= time && time < start + 0.012 {
                    sample = sample * 0.2
                        + (random_unit() * 2.0 - 1.0) * (1.0 - (time - start) / 0.012) * 0.95;
                }
            }
        }
        if attack_seconds > 0.0 && time < attack_seconds {
            sample *= 1.0 - (-time / (attack_seconds / 3.0).max(0.001)).exp();
        }
        *output_sample = sample;
    }

    let high_cut = field_number(preset, "highpass", 0.0);
    if high_cut > 0.0 {
        highpass(&mut output, high_cut, sample_rate)?;
    }
    let low_cut = field_number(preset, "lowpass", 0.0);
    if low_cut > 0.0 {
        lowpass(&mut output, low_cut, sample_rate)?;
    }
    if !field(preset, "graphicEqualizer").is_null() && preset.get("graphicEqualizer").is_some() {
        apply_graphic_equalizer(&mut output, field(preset, "graphicEqualizer"), sample_rate)?;
    }
    fade_in(&mut output, 64.min((length as f64 * 0.01).floor() as usize));
    let mut fade_length = 96.min((length as f64 * 0.05).floor() as usize);
    if let Some(value) = number(field(preset, "fadeOut")).filter(|v| *v > 0.0) {
        fade_length = rounded_size(sample_rate as f64 * value)?;
    }
    fade_out(&mut output, length.min(fade_length));
    normalize(&mut output, 0.9);
    if onset_delay_samples > 0 {
        let mut delayed = vec![0.0; rendered_length];
        delayed[onset_delay_samples..].copy_from_slice(&output);
        output = delayed;
    }
    Ok(RenderedSample {
        pcm: output,
        length: rendered_length,
        looped: false,
        loop_start: 0,
        loop_end: 0,
        sample_rate,
        natural_frequency: 0.0,
    })
}

fn nonzero_or(value: f64, fallback: f64) -> f64 {
    if value == 0.0 {
        fallback
    } else {
        value
    }
}

pub fn estimate_melodic_length(preset: &Value, overrides: &Value) -> Result<usize> {
    let sample_rate = field_number(
        overrides,
        "sampleRate",
        field_number(preset, "sampleRate", 22050.0),
    ) as i32;
    if sample_rate <= 0 {
        return Err(GeneratorError("Sample rate must be positive.".into()));
    }
    if field(preset, "renderMode").as_str() == Some("drum") {
        let duration = nonzero_or(
            field_number(overrides, "duration", field_number(preset, "duration", 0.5)),
            0.5,
        );
        let length = rounded_size(sample_rate as f64 * duration)?;
        if !field_true(preset, "loop") {
            return Ok(length);
        }
        if length == 0 {
            return Err(GeneratorError(
                "Rendered sample length is invalid or too large.".into(),
            ));
        }
        let start = rounded_size(
            field_number(preset, "loopStartSeconds", 0.0).max(0.0) * sample_rate as f64,
        )?
        .min(length - 1);
        let end =
            rounded_size(field_number(preset, "loopEndSeconds", duration) * sample_rate as f64)?
                .max(start + 1)
                .min(length);
        let cross =
            rounded_size(field_number(preset, "loopCrossfadeSeconds", 0.0) * sample_rate as f64)?
                .min((end - start) / 4);
        return Ok(if cross > 1 { length - cross } else { length });
    }
    if truthy(field(preset, "loop")) && !field_true(overrides, "forceNoLoop") {
        let target = field_number(overrides, "frequency", field_number(preset, "frequency", 441.0));
        if target <= 0.0 {
            return Err(GeneratorError("Loop frequency must be positive.".into()));
        }
        let cycle_samples =
            if let Some(value) = number(preset.get("cycleSamples").unwrap_or(&JSON_NULL)) {
                rounded_size(value)?
            } else {
                rounded_size(sample_rate as f64 / target)?.max(2)
            };
        let natural = sample_rate as f64 / cycle_samples as f64;
        let explicit =
            preset.get("loopStartSeconds").is_some() || preset.get("loopEndSeconds").is_some();
        let (start_seconds, end_seconds) = if explicit {
            let start = number(field(preset, "loopStartSeconds")).ok_or_else(|| {
                GeneratorError(
                    "Loop start and end times must be valid, increasing seconds values.".into(),
                )
            })?;
            let end = number(field(preset, "loopEndSeconds")).ok_or_else(|| {
                GeneratorError(
                    "Loop start and end times must be valid, increasing seconds values.".into(),
                )
            })?;
            if start < 0.0 || end <= start {
                return Err(GeneratorError(
                    "Loop start and end times must be valid, increasing seconds values.".into(),
                ));
            }
            (start, end)
        } else {
            (0.0, 0.0)
        };
        let start = if explicit {
            rounded_size(start_seconds * natural)?
        } else {
            rounded_size(field_number(preset, "loopSkip", 3.0))?
        };
        let cycles = if explicit {
            rounded_size(end_seconds * natural)?.max(start + 1)
        } else {
            rounded_size(field_number(preset, "cycles", 12.0))?
        };
        let release = field_number(field(preset, "envelope"), "release", 0.3);
        let tail = if let Some(value) = number(preset.get("tailCycles").unwrap_or(&JSON_NULL)) {
            rounded_size(value)?
        } else {
            rounded_size(target * nonzero_or(release, 0.3))?.max(4)
        };
        return Ok(cycle_samples * (cycles + tail));
    }
    if let Some(length) = number(preset.get("length").unwrap_or(&JSON_NULL)).filter(|n| *n != 0.0) {
        return rounded_size(length * sample_rate as f64 / 22050.0);
    }
    let duration = nonzero_or(field_number(overrides, "duration", 0.25), 0.25);
    rounded_size(sample_rate as f64 * duration)
}

pub fn render_melodic(preset: &Value, overrides: &Value) -> Result<RenderedSample> {
    if !preset.is_object() {
        return Err(GeneratorError("Melodic preset must be an object.".into()));
    }
    let sample_rate = field_number(
        overrides,
        "sampleRate",
        field_number(preset, "sampleRate", 22050.0),
    ) as i32;
    if sample_rate <= 0 {
        return Err(GeneratorError("Sample rate must be positive.".into()));
    }
    let is_loop = truthy(field(preset, "loop")) && !field_true(overrides, "forceNoLoop");

    if field(preset, "renderMode").as_str() == Some("drum") {
        let mut reference = field_number(preset, "frequency", 0.0);
        if reference <= 0.0 {
            if let Some(first) = array(field(preset, "tones")).first() {
                reference = field_number(first, "endFrequency", 0.0);
            }
        }
        let frequency = field_number(overrides, "frequency", reference);
        if reference <= 0.0 || frequency <= 0.0 {
            return Err(GeneratorError(
                "One-shot melodic presets require a positive reference frequency.".into(),
            ));
        }
        let scale = if field_true(preset, "pitchInvariant") {
            1.0
        } else {
            frequency / reference
        };
        let mut drum_preset = preset
            .as_object()
            .cloned()
            .ok_or_else(|| GeneratorError("Melodic preset must be an object.".into()))?;
        drum_preset.insert(
            "duration".into(),
            json!(field_number(
                overrides,
                "duration",
                field_number(preset, "duration", 0.5)
            )),
        );
        let tones = array(field(preset, "tones"))
            .iter()
            .map(|source| {
                let mut tone = source.as_object().cloned().unwrap_or_default();
                tone.insert(
                    "startFrequency".into(),
                    json!(field_number(source, "startFrequency", 0.0) * scale),
                );
                tone.insert(
                    "endFrequency".into(),
                    json!(field_number(source, "endFrequency", 0.0) * scale),
                );
                if let Some(peak) = number(source.get("peakFrequency").unwrap_or(&JSON_NULL)) {
                    tone.insert("peakFrequency".into(), json!(peak * scale));
                }
                Value::Object(tone)
            })
            .collect();
        drum_preset.insert("tones".into(), Value::Array(tones));
        if let Some(noise) = field(preset, "noise").as_object() {
            if let Some(band) = noise.get("bandpass").and_then(Value::as_object) {
                let mut noise = noise.clone();
                let mut band = band.clone();
                band.insert(
                    "center".into(),
                    json!(
                        field_number(
                            field(preset, "noise").get("bandpass").unwrap(),
                            "center",
                            0.0
                        ) * scale
                    ),
                );
                noise.insert("bandpass".into(), Value::Object(band));
                drum_preset.insert("noise".into(), Value::Object(noise));
            }
        }
        for key in ["highpass", "lowpass"] {
            if let Some(value) = number(preset.get(key).unwrap_or(&JSON_NULL)) {
                drum_preset.insert(key.to_string(), json!(value * scale));
            }
        }
        let rendered = render_drum(&Value::Object(drum_preset), sample_rate)?;
        let looped = field_true(preset, "loop");
        let mut pcm = rendered.pcm.clone();
        let mut loop_start = 0usize;
        let mut loop_end = rendered.length;
        if looped {
            loop_start = rounded_size(
                field_number(preset, "loopStartSeconds", 0.0).max(0.0) * sample_rate as f64,
            )?
            .min(rendered.length - 1);
            loop_end = rounded_size(
                field_number(
                    preset,
                    "loopEndSeconds",
                    field_number(preset, "duration", 0.5),
                ) * sample_rate as f64,
            )?
            .max(loop_start + 1)
            .min(rendered.length);
            let cross = rounded_size(
                field_number(preset, "loopCrossfadeSeconds", 0.0) * sample_rate as f64,
            )?
            .min((loop_end - loop_start) / 4);
            if cross > 1 {
                let mut loop_pcm = vec![0.0; loop_end - loop_start - cross];
                for (i, sample) in loop_pcm.iter_mut().take(cross).enumerate() {
                    let mix = i as f64 / (cross - 1) as f64;
                    *sample = rendered.pcm[loop_end - cross + i] * (1.0 - mix)
                        + rendered.pcm[loop_start + i] * mix;
                }
                loop_pcm[cross..]
                    .copy_from_slice(&rendered.pcm[loop_start + cross..loop_end - cross]);
                let mut joined =
                    Vec::with_capacity(loop_start + loop_pcm.len() + rendered.length - loop_end);
                joined.extend_from_slice(&rendered.pcm[..loop_start]);
                joined.extend_from_slice(&loop_pcm);
                joined.extend_from_slice(&rendered.pcm[loop_end..]);
                pcm = joined;
                loop_end = loop_start + loop_pcm.len();
            }
        }
        return Ok(RenderedSample {
            length: pcm.len(),
            pcm,
            looped,
            loop_start,
            loop_end,
            sample_rate,
            natural_frequency: frequency,
        });
    }

    let default_env = json!({"attack":0.005,"decay":0.5,"sustain":0.0,"release":0.3});
    let env = if preset.get("envelope").is_some() {
        field(preset, "envelope")
    } else {
        &default_env
    };
    let (base, natural, cycle_samples, loop_start, loop_end, length) = if is_loop {
        let mut target = field_number(overrides, "frequency", field_number(preset, "frequency", 441.0));
        if target == 0.0 {
            target = 441.0;
        }
        let cycle_samples =
            if let Some(value) = number(preset.get("cycleSamples").unwrap_or(&JSON_NULL)) {
                rounded_size(value)?
            } else {
                rounded_size(sample_rate as f64 / target)?.max(2)
            };
        let natural = sample_rate as f64 / cycle_samples as f64;
        let explicit =
            preset.get("loopStartSeconds").is_some() || preset.get("loopEndSeconds").is_some();
        let (start_seconds, end_seconds) = if explicit {
            let start = number(field(preset, "loopStartSeconds")).ok_or_else(|| {
                GeneratorError(
                    "Loop start and end times must be valid, increasing seconds values.".into(),
                )
            })?;
            let end = number(field(preset, "loopEndSeconds")).ok_or_else(|| {
                GeneratorError(
                    "Loop start and end times must be valid, increasing seconds values.".into(),
                )
            })?;
            if start < 0.0 || end <= start {
                return Err(GeneratorError(
                    "Loop start and end times must be valid, increasing seconds values.".into(),
                ));
            }
            (start, end)
        } else {
            (0.0, 0.0)
        };
        let mut start_cycles = if explicit {
            rounded_size(start_seconds * natural)?
        } else {
            rounded_size(field_number(preset, "loopSkip", 3.0))?
        };
        let mut cycles = if explicit {
            rounded_size(end_seconds * natural)?.max(start_cycles + 1)
        } else {
            rounded_size(field_number(preset, "cycles", 12.0))?
        };
        let layer_gain = low_register_layer_gain(preset)?;
        if layer_gain > 0.0 && low_register_layer_weight(natural) > 0.0 {
            start_cycles -= start_cycles % 2;
            cycles += cycles % 2;
            cycles = cycles.max(start_cycles + 2);
        }
        let release = field_number(env, "release", 0.3);
        let tail_cycles =
            if let Some(value) = number(preset.get("tailCycles").unwrap_or(&JSON_NULL)) {
                rounded_size(value)?
            } else {
                rounded_size(target * nonzero_or(release, 0.3))?.max(4)
            };
        let loop_start = start_cycles * cycle_samples;
        let loop_end = cycles * cycle_samples;
        let length = loop_end + tail_cycles * cycle_samples;
        (
            natural,
            natural,
            cycle_samples,
            loop_start,
            loop_end,
            length,
        )
    } else {
        let length = if let Some(value) =
            number(preset.get("length").unwrap_or(&JSON_NULL)).filter(|v| *v != 0.0)
        {
            rounded_size(value * sample_rate as f64 / 22050.0)?
        } else {
            let duration = nonzero_or(field_number(overrides, "duration", 0.25), 0.25);
            rounded_size(sample_rate as f64 * duration)?
        };
        let mut base = field_number(overrides, "frequency", field_number(preset, "frequency", 441.0));
        if base == 0.0 {
            base = 441.0;
        }
        (base, base, 50, 0, 0, length)
    };
    if length == 0 || length > MAX_RENDERED_SAMPLES {
        return Err(GeneratorError(
            "Rendered sample length is invalid or too large.".into(),
        ));
    }

    let vibrato = if is_loop {
        &JSON_NULL
    } else {
        field(preset, "vibrato")
    };
    let detunes = if is_loop {
        vec![0.0]
    } else {
        numeric_array(field(preset, "detune"), &[0.0])
    };
    if detunes.is_empty() {
        return Err(GeneratorError(
            "Detune must define at least one voice.".into(),
        ));
    }
    let noise_amount = field_number(preset, "noise", 0.0);
    let fm = field(preset, "frequencyModulation");
    let mut use_fm = truthy(fm);
    if use_fm && is_loop {
        use_fm = number(fm.get("ratio").unwrap_or(&JSON_NULL))
            .map(|ratio| ratio.fract() == 0.0)
            .unwrap_or(false);
    }
    let layer_weight = low_register_layer_weight(natural);
    let envelope_decay = low_register_decay(preset, field_number(env, "decay", 0.5), layer_weight)?;
    let layer_gain = low_register_layer_gain(preset)? * layer_weight;
    let layer_active = layer_gain > 0.0;
    let base_harmonics = numeric_array(field(preset, "harmonics"), &[1.0]);
    let harmonics = if layer_weight > 0.0 {
        low_register_harmonics(preset, &base_harmonics, layer_weight)?
    } else {
        base_harmonics
    };
    if use_fm && harmonics.is_empty() {
        return Err(GeneratorError(
            "FM rendering requires at least one harmonic.".into(),
        ));
    }
    let inharmonicity = if is_loop {
        0.0
    } else {
        field_number(preset, "inharmonicity", 0.0)
    };
    let detune_ratios: Vec<f64> = detunes
        .iter()
        .map(|cents| 2.0_f64.powf(cents / 1200.0))
        .collect();
    let mut phases = vec![0.0; harmonics.len()];
    if !is_loop {
        for (i, phase) in array(field(preset, "phases"))
            .iter()
            .take(phases.len())
            .enumerate()
        {
            phases[i] = number_or(phase, 0.0).rem_euclid(1.0);
        }
    }
    let mut voice_phases = vec![phases; detune_ratios.len()];
    let mut layer_phases = if layer_active {
        vec![vec![0.0; harmonics.len()]; detune_ratios.len()]
    } else {
        Vec::new()
    };
    let mut mod_phases = vec![0.0; detune_ratios.len()];
    let mut output = vec![0.0; length];
    let noise_loop_length = if is_loop && field_true(preset, "loopNoise") {
        (loop_end - loop_start).max(2)
    } else {
        cycle_samples
    };
    let mut noise_buffer = Vec::new();
    if is_loop && noise_amount != 0.0 && !field_true(preset, "noiseOnly") {
        noise_buffer = pink_noise(noise_loop_length);
        normalize(&mut noise_buffer, 1.0);
    }
    let low_noise_amount = if is_loop && field_true(preset, "noiseOnly") {
        field_number(preset, "lowNoise", 0.0)
    } else {
        0.0
    };
    let mut low_noise_buffer = Vec::new();
    if low_noise_amount > 0.0 {
        low_noise_buffer = brown_noise(cycle_samples);
        normalize(&mut low_noise_buffer, 1.0);
    }
    let loop_fade_in_enabled = field(preset, "loopFadeIn").as_bool() != Some(false);
    let fade = if is_loop && loop_fade_in_enabled {
        cycle_samples
    } else {
        0
    };
    let loop_attack =
        if is_loop && loop_fade_in_enabled && field_number(preset, "loopAttack", 0.0) > 0.0 {
            rounded_size(sample_rate as f64 * field_number(preset, "loopAttack", 0.0))?
                .max(1)
                .min(loop_start)
        } else {
            0
        };
    let pluck_position = number(preset.get("pluckPosition").unwrap_or(&JSON_NULL))
        .map(|value| value.clamp(0.01, 0.49));

    for (i, output_sample) in output.iter_mut().enumerate() {
        let time = i as f64 / sample_rate as f64;
        let pitch_scoop = if is_loop {
            &JSON_NULL
        } else {
            field(preset, "pitchScoop")
        };
        let scoop_time = field_number(pitch_scoop, "time", 0.03);
        let scoop_depth = field_number(pitch_scoop, "depth", 0.05);
        let scoop = if !is_loop && truthy(pitch_scoop) && time < scoop_time * 4.0 {
            scoop_depth * (-time / scoop_time).exp()
        } else {
            0.0
        };
        let vibrato_value = if !is_loop && truthy(vibrato) {
            field_number(vibrato, "depth", 0.0)
                * (time / field_number(preset, "vibratoOnset", 0.12).max(0.001)).min(1.0)
                * (TAU * field_number(vibrato, "rate", 0.0) * time).sin()
        } else {
            0.0
        };
        let mut sample = 0.0;
        for voice in 0..detune_ratios.len() {
            let frequency = base * detune_ratios[voice] * (1.0 + vibrato_value) * (1.0 + scoop);
            if use_fm {
                mod_phases[voice] = (mod_phases[voice]
                    + frequency * field_number(fm, "ratio", 0.0) / sample_rate as f64)
                    .rem_euclid(1.0);
                voice_phases[voice][0] =
                    (voice_phases[voice][0] + frequency / sample_rate as f64).rem_euclid(1.0);
                sample += (TAU * voice_phases[voice][0]
                    + (TAU * mod_phases[voice]).sin() * field_number(fm, "index", 0.0))
                .sin();
            } else {
                for (k, harmonic) in harmonics.iter().enumerate() {
                    if *harmonic == 0.0 {
                        continue;
                    }
                    let order = (k + 1) as f64;
                    let stretch = if inharmonicity > 0.0 {
                        order * (1.0 + inharmonicity * order * order).sqrt()
                    } else {
                        order
                    };
                    let partial_frequency = frequency * stretch;
                    voice_phases[voice][k] = (voice_phases[voice][k]
                        + partial_frequency / sample_rate as f64)
                        .rem_euclid(1.0);
                    if field_true(preset, "antiAlias")
                        && partial_frequency >= sample_rate as f64 * 0.49
                    {
                        continue;
                    }
                    let mut amplitude = *harmonic;
                    if let Some(position) = pluck_position {
                        amplitude *= (std::f64::consts::PI * order * position).sin().abs()
                            / (std::f64::consts::PI * position).sin().abs().max(0.01);
                    }
                    if let Some(decay) = array(field(preset, "partialDecay")).get(k) {
                        let decay = nonzero_or(number_or(decay, 1.0), 1.0);
                        amplitude *= (-time / decay).exp();
                    }
                    sample += amplitude * (TAU * voice_phases[voice][k]).sin();
                    if layer_active {
                        let layer_frequency = frequency * 0.5 * (k + 1) as f64;
                        layer_phases[voice][k] = (layer_phases[voice][k]
                            + layer_frequency / sample_rate as f64)
                            .rem_euclid(1.0);
                        if !field_true(preset, "antiAlias")
                            || layer_frequency < sample_rate as f64 * 0.49
                        {
                            sample += layer_gain * harmonic * (TAU * layer_phases[voice][k]).sin();
                        }
                    }
                }
            }
        }
        sample /= detune_ratios.len() as f64;
        if noise_amount != 0.0 {
            let noise = if noise_buffer.is_empty() {
                random_unit() * 2.0 - 1.0
            } else {
                noise_buffer[i % noise_loop_length]
            };
            sample = sample * (1.0 - noise_amount) + noise * noise_amount;
        }
        if !low_noise_buffer.is_empty() {
            let noise = low_noise_buffer[i % cycle_samples];
            sample = sample * (1.0 - low_noise_amount) + noise * low_noise_amount;
        }
        let tremolo = field(preset, "tremolo");
        if is_loop && truthy(tremolo) {
            let rate = nonzero_or(field_number(tremolo, "rate", 12.0), 12.0).clamp(0.1, 25.0);
            let depth = nonzero_or(field_number(tremolo, "depth", 0.75), 0.75).clamp(0.0, 1.0);
            sample *= 1.0 - depth + depth * (0.5 + 0.5 * (TAU * rate * time).sin());
        }
        let envelope = if is_loop {
            if loop_attack > 0 && i < loop_attack {
                0.5 * (1.0 - (std::f64::consts::PI * i as f64 / loop_attack as f64).cos())
            } else if loop_attack == 0 && i < fade {
                i as f64 / fade as f64
            } else {
                1.0
            }
        } else {
            let attack = field_number(env, "attack", 0.005);
            let decay = envelope_decay;
            let sustain = field_number(env, "sustain", 0.0);
            let release = field_number(env, "release", 0.3);
            let mut envelope = if time < attack {
                1.0 - (-time / (attack / 3.0).max(0.001)).exp()
            } else if time < attack + decay {
                sustain + (1.0 - sustain) * (-(time - attack) / (decay / 3.0).max(0.001)).exp()
            } else {
                sustain
            };
            if release > 0.0 {
                let release_time = length as f64 / sample_rate as f64 - release;
                if time > release_time {
                    envelope *= (-3.0 * ((time - release_time) / release)).exp();
                }
            }
            envelope
        };
        *output_sample = sample * envelope;
    }

    let attack_config = if is_loop {
        field(preset, "loopAttackNoise")
    } else {
        field(preset, "attackNoise")
    };
    if truthy(attack_config) {
        let duration = field_number(attack_config, "duration", 0.015);
        let mut count = rounded_size(sample_rate as f64 * duration)?.min(length);
        if is_loop {
            count = count.min(loop_start);
        }
        let burst = pink_noise(count);
        for i in 0..count {
            output[i] += burst[i]
                * field_number(attack_config, "amplitude", 0.1)
                * (-(i as f64) / (sample_rate as f64 * duration * 0.3)).exp();
        }
    }
    let pluck = field(preset, "pluckTransient");
    if !is_loop && truthy(pluck) {
        let duration = field_number(pluck, "duration", 0.012);
        let count = rounded_size(sample_rate as f64 * duration)?
            .max(1)
            .min(length);
        let duration = count as f64 / sample_rate as f64;
        let burst = bandpass_noise(
            count,
            field_number(pluck, "frequency", 2500.0),
            field_number(pluck, "qualityFactor", 1.0),
            sample_rate,
            field(pluck, "type").as_str().unwrap_or("pink"),
        );
        let decay = nonzero_or(
            field_number(pluck, "decay", duration * 0.45),
            duration * 0.45,
        );
        for i in 0..count {
            output[i] += burst[i]
                * field_number(pluck, "amplitude", 0.03)
                * (-(i as f64 / sample_rate as f64) / decay).exp();
        }
    }
    let attack_boost = field(preset, "attackBoost");
    if !is_loop && truthy(attack_boost) {
        let duration = field_number(attack_boost, "duration", 0.05).clamp(0.001, 0.5);
        let gain = field_number(attack_boost, "gain", 1.0).max(1.0);
        let count = rounded_size(sample_rate as f64 * duration)?.min(length);
        for (i, sample) in output.iter_mut().take(count).enumerate() {
            let time = i as f64 / sample_rate as f64;
            *sample *= 1.0 + (gain - 1.0) * (-time / (duration / 3.0).max(0.001)).exp();
        }
    }
    if is_loop && length > loop_end {
        let tail = length - loop_end;
        for i in 0..tail {
            output[loop_end + i] *=
                0.5 * (1.0 + (std::f64::consts::PI * (i + 1) as f64 / tail as f64).cos());
        }
    }
    let brightness = field(preset, "brightness");
    if truthy(brightness) {
        let loop_cutoff = field_number(brightness, "loopCutoff", 0.0);
        if is_loop && loop_cutoff > 0.0 {
            lowpass(&mut output, loop_cutoff, sample_rate)?;
        } else if !is_loop {
            brightness_sweep(
                &mut output,
                field_number(brightness, "start", 8000.0),
                field_number(brightness, "end", 1200.0),
                sample_rate,
            );
        }
    }
    if truthy(field(preset, "guitarAmplifier")) {
        guitar_amplifier(&mut output, field(preset, "guitarAmplifier"), sample_rate)?;
    }
    if truthy(field(preset, "formants")) {
        apply_formants(&mut output, field(preset, "formants"), sample_rate)?;
    }
    let drive = field_number(preset, "drive", 0.0);
    if truthy(field(preset, "drive")) {
        soft_clip(&mut output, drive);
    }
    if preset.get("graphicEqualizer").is_some() && !field(preset, "graphicEqualizer").is_null() {
        apply_graphic_equalizer(&mut output, field(preset, "graphicEqualizer"), sample_rate)?;
    }
    if !is_loop {
        let count = rounded_size(sample_rate as f64 * 0.002)?.min(length);
        if count > 0 {
            for (i, sample) in output.iter_mut().take(count).enumerate() {
                *sample *= i as f64 / count as f64;
            }
        }
    }
    let high_cut = field_number(preset, "highpass", 0.0);
    if high_cut > 0.0 {
        highpass(&mut output, high_cut, sample_rate)?;
    }
    normalize(&mut output, 0.9);
    Ok(RenderedSample {
        pcm: output,
        length,
        looped: is_loop,
        loop_start,
        loop_end,
        sample_rate,
        natural_frequency: natural,
    })
}

fn generate(
    generator: &ProjectPatchGenerator,
    options: GenerateOptions,
) -> Result<GenerationResult> {
    if !(0..=127).contains(&options.program) {
        let label = if options.is_drum { "drum" } else { "melodic" };
        return Err(GeneratorError(format!(
            "Unknown {label} instrument: {}.",
            options.program
        )));
    }
    if let Some(root) = options.root_frequency {
        checked_number(root, "Root frequency", true, false)?;
    }
    let range = normalize_pitch_range(options.pitch_from, options.pitch_to)?;
    let set = if options.is_drum {
        &generator.drum
    } else {
        &generator.melodic
    };
    let set_value = Value::Object(set.clone());
    let id_key = if options.is_drum { "note" } else { "program" };
    let instrument = array(field(&set_value, "instruments"))
        .iter()
        .find(|item| field_number(item, id_key, -1.0) as i32 == options.program)
        .ok_or_else(|| {
            let label = if options.is_drum { "drum" } else { "melodic" };
            GeneratorError(format!("Unknown {label} instrument: {}.", options.program))
        })?;
    let mut preset = field(instrument, "preset").clone();
    let mut render_rate = generator.options.sample_rate;
    let root_frequency;
    let natural_frequency;
    let mut patch_name = field(instrument, "name").as_str().unwrap_or("").to_string();
    let short_name = field(instrument, "shortName")
        .as_str()
        .unwrap_or("")
        .to_string();
    let description = field(instrument, "description")
        .as_str()
        .unwrap_or("")
        .to_string();
    let mut applied_waveform = None;
    let rendered;

    if options.is_drum {
        if let Some(rate) = number(preset.get("sampleRate").unwrap_or(&JSON_NULL)) {
            if rate <= 0.0 || rate.fract() != 0.0 {
                return Err(GeneratorError(format!(
                    "Invalid sample rate for drum instrument: {patch_name}."
                )));
            }
            render_rate = render_rate.max(rate as i32);
        }
        rendered = render_drum(&preset, render_rate)?;
        root_frequency = options.root_frequency.unwrap_or_else(|| {
            (440.0 * 2.0_f64.powf((options.program as f64 - 69.0) / 12.0)).round_ties_even()
        });
        natural_frequency = root_frequency;
    } else {
        let selected = match options.waveform.as_ref() {
            Some(Value::String(name)) if name == "preset" => preset.get("defaultWaveform"),
            Some(value) => Some(value),
            None => preset.get("defaultWaveform"),
        };
        if let Some(selected) = selected.filter(|value| !value.is_null()) {
            let harmonics = if let Some(items) = selected.as_array() {
                let mut harmonics = Vec::with_capacity(items.len());
                for item in items {
                    let value = number(item).filter(|v| v.is_finite()).ok_or_else(|| {
                        GeneratorError("Custom waveform must contain finite numbers.".into())
                    })?;
                    harmonics.push(value);
                }
                applied_waveform = Some("custom".to_string());
                harmonics
            } else if let Some(name) = selected.as_str() {
                let count = array(field(&preset, "harmonics")).len().max(1);
                let harmonics = waveform_harmonics(name, count)
                    .ok_or_else(|| GeneratorError(format!("Unknown waveform: {name}. Use a supported waveform name or harmonic array.")))?;
                applied_waveform = Some(name.to_string());
                harmonics
            } else {
                return Err(GeneratorError(
                    "Waveform must be a supported name or harmonic array.".into(),
                ));
            };
            let preset = preset
                .as_object_mut()
                .ok_or_else(|| GeneratorError("Melodic preset must be an object.".into()))?;
            preset.insert(
                "harmonics".into(),
                Value::Array(harmonics.into_iter().map(Value::from).collect()),
            );
            preset.remove("renderMode");
            patch_name.push_str(&format!(
                " ({})",
                applied_waveform.as_deref().unwrap_or("custom")
            ));
        }
        let full_range = range.from == 0 && range.to == 127;
        root_frequency = if let Some(root) = options.root_frequency {
            root
        } else if full_range {
            field_number(&preset, "frequency", 441.0)
        } else {
            midi_pitch_to_frequency(((range.from + range.to) as f64 / 2.0).round_ties_even())?
        };
        if root_frequency <= 0.0 {
            return Err(GeneratorError("Root frequency must be positive.".into()));
        }
        if truthy(field(&preset, "loop")) && root_frequency > render_rate as f64 / 5.0 {
            render_rate = (root_frequency * 5.0).ceil() as i32;
        }
        render_rate = get_sample_rate_for_fundamental(render_rate as f64, root_frequency)?;
        let use_preset_duration = field(&preset, "renderMode").as_str() == Some("drum")
            && generator.options.use_preset_duration;
        let render_duration = if use_preset_duration {
            field_number(&preset, "duration", 0.5)
        } else {
            generator.options.duration
        };
        let overrides =
            json!({"sampleRate":render_rate,"frequency":root_frequency,"duration":render_duration});
        rendered = render_melodic(&preset, &overrides)?;
        natural_frequency = if rendered.natural_frequency > 0.0 {
            rendered.natural_frequency
        } else {
            root_frequency
        };
    }

    let preset_gain = field_number(&preset, "gain", 1.0);
    checked_number(preset_gain, "Instrument gain", false, true)?;
    let gain = if field_true(&preset, "mute") {
        0.0
    } else {
        field_number(&set_value, "gain", 0.0) * preset_gain
    };
    let mut sample_name = slugify(&patch_name);
    sample_name.truncate(7);
    if sample_name.is_empty() {
        sample_name = "PATCH".to_string();
    }
    let full_range = !options.is_drum && range.from == 0 && range.to == 127;
    let (low_frequency, high_frequency) = if options.is_drum || full_range {
        (8176.0, 12543854.0)
    } else {
        (
            (midi_pitch_to_frequency(range.from as f64)? * 1000.0).floor(),
            (midi_pitch_to_frequency(range.to as f64)? * 1000.0).ceil(),
        )
    };
    let scale_frequency = if options.is_drum {
        options.program
    } else if full_range {
        frequency_to_midi_pitch((natural_frequency * 1000.0).round_ties_even()).unwrap_or(60)
    } else {
        ((range.from + range.to) as f64 / 2.0).round_ties_even() as i32
    };
    let tuning_offset_cents = if options.is_drum {
        0.0
    } else if let Some(value) = preset.get("tuningOffsetCents") {
        let cents = number(value)
            .filter(|cents| cents.is_finite() && cents.abs() <= 100.0)
            .ok_or_else(|| {
                GeneratorError(
                    "Tuning offset must be a finite value between -100 and 100 cents.".into(),
                )
            })?;
        cents
    } else {
        0.0
    };
    let tuning_ratio = 2.0_f64.powf(tuning_offset_cents / 1200.0);
    let mut sample = PatchSample {
        name: sample_name,
        pcm: rendered.pcm.iter().map(|value| value * gain).collect(),
        looped: rendered.looped,
        sustain_loop: field(&preset, "sustainLoop").as_bool().unwrap_or(true),
        loop_start: if rendered.looped {
            rendered.loop_start
        } else {
            0
        },
        loop_end: if rendered.looped {
            rendered.loop_end
        } else {
            0
        },
        sample_rate: render_rate as f64,
        root_frequency: (natural_frequency * 1000.0 / tuning_ratio).round_ties_even(),
        low_frequency,
        high_frequency,
        scale_frequency,
        sample_rate_hz_in_header: (1_000_000_000.0 / render_rate as f64).round_ties_even()
            > 65535.0,
        envelope_rates: [9, 0, 0, 69, 0, 0],
        envelope_offsets: [255, 255, 255, 0, 0, 0],
        tremolo: [0; 3],
        vibrato: [0; 3],
    };
    if rendered.looped || !options.is_drum {
        let envelope = field(&preset, "patchEnvelope");
        if envelope.is_object() {
            if let Some(rates) = field(envelope, "rates").as_array() {
                if rates.len() != 6 {
                    return Err(GeneratorError(
                        "Patch envelopes must contain six rates and offsets.".into(),
                    ));
                }
                for (i, value) in rates.iter().enumerate() {
                    sample.envelope_rates[i] = rounded_size(number_or(value, 0.0))? as u8;
                }
            }
            if let Some(offsets) = field(envelope, "offsets").as_array() {
                if offsets.len() != 6 {
                    return Err(GeneratorError(
                        "Patch envelopes must contain six rates and offsets.".into(),
                    ));
                }
                for (i, value) in offsets.iter().enumerate() {
                    sample.envelope_offsets[i] = rounded_size(number_or(value, 0.0))? as u8;
                }
            }
        }
    } else {
        sample.envelope_rates = [0; 6];
    }
    let tremolo = field(&preset, "tremolo");
    if !tremolo.is_null() {
        if !tremolo.is_object() {
            return Err(GeneratorError(format!(
                "Invalid tremolo settings for instrument: {patch_name}."
            )));
        }
        let rate = field_number(tremolo, "rate", 0.0).clamp(0.0, 25.0);
        let depth = field_number(tremolo, "depth", 0.0).clamp(0.0, 1.0);
        let sweep = field_number(tremolo, "sweep", 0.0).clamp(0.0, 255.0);
        sample.tremolo = [
            sweep.round_ties_even() as u8,
            (rate * 255.0 / 25.0).round_ties_even() as u8,
            (depth * 255.0).round_ties_even() as u8,
        ];
    }
    let vibrato = field(&preset, "vibrato");
    if rendered.looped && vibrato.is_object() && field_number(vibrato, "rate", 0.0) > 0.0 {
        let rate = field_number(vibrato, "rate", 0.0).clamp(0.0, 25.0);
        let depth = field_number(vibrato, "depth", 0.005).clamp(0.0, 0.02);
        let sweep = field_number(vibrato, "sweep", 0.0).clamp(0.0, 255.0);
        sample.vibrato = [
            sweep.round_ties_even() as u8,
            (rate * 255.0 / 25.0).round_ties_even() as u8,
            (depth * 500.0).round_ties_even() as u8,
        ];
    }
    Ok(GenerationResult {
        patch: GeneratedPatch {
            name: short_name,
            description,
            samples: vec![sample],
        },
        name: patch_name,
        program: options.program,
        is_drum: options.is_drum,
        waveform: applied_waveform,
        pitch_range: range,
    })
}

fn slugify(value: &str) -> String {
    value
        .bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() {
                byte as char
            } else {
                '_'
            }
        })
        .collect()
}
