use jsgus_patch_generator::{
    encode_patch, encode_result, render_drum, render_melodic, GenerateOptions, GeneratorOptions,
    ProjectPatchGenerator,
};
use serde_json::json;
use std::convert::TryInto;

#[test]
fn generates_and_encodes_breath_noise() {
    let generator = ProjectPatchGenerator::new(GeneratorOptions::default()).unwrap();
    let result = generator
        .generate(GenerateOptions {
            program: 121,
            ..GenerateOptions::default()
        })
        .unwrap();
    let sample = &result.patch.samples[0];
    assert!(sample.looped, "Breath Noise should render as a loop");
    let duration = sample.pcm.len() as f64 / sample.sample_rate;
    assert!((duration - 1.072).abs() < 0.001, "duration was {duration}");
    let loop_start = sample.loop_start as f64 / sample.sample_rate;
    assert!(
        (loop_start - 0.646).abs() < 0.001,
        "loop start was {loop_start}"
    );

    let data = encode_result(&result).unwrap();
    assert_eq!(&data[..11], b"GF1PATCH110");
    assert_eq!(data.len(), 335 + sample.pcm.len() * 2);
    let encoded_loop_start = u32::from_le_bytes(data[251..255].try_into().unwrap());
    assert_eq!(encoded_loop_start, (sample.loop_start * 2) as u32);
}

#[test]
fn generates_drums_and_encodes_multiple_zones() {
    let generator = ProjectPatchGenerator::new(GeneratorOptions::default()).unwrap();
    let drum = generator
        .generate(GenerateOptions {
            is_drum: true,
            program: 42,
            ..GenerateOptions::default()
        })
        .unwrap();
    assert!(!encode_result(&drum).unwrap().is_empty());

    let low = generator
        .generate(GenerateOptions {
            program: 0,
            pitch_from: 0,
            pitch_to: 47,
            ..GenerateOptions::default()
        })
        .unwrap();
    let high = generator
        .generate(GenerateOptions {
            program: 0,
            pitch_from: 48,
            pitch_to: 127,
            ..GenerateOptions::default()
        })
        .unwrap();
    let mut patch = low.patch;
    patch
        .samples
        .push(high.patch.samples.into_iter().next().unwrap());
    let data = encode_patch(&patch).unwrap();
    let sample_count = u16::from_le_bytes(data[85..87].try_into().unwrap());
    assert_eq!(sample_count, 2);
}

#[test]
fn drum_envelope_attack_matches_configured_time() {
    let with_attack = json!({
        "duration": 0.02,
        "tones": [{
            "startFrequency": 300,
            "endFrequency": 300,
            "pitchDecay": 0.02,
            "amplitude": 1,
            "decay": 1
        }],
        "envelope": { "attack": 0.005 }
    });
    let without_attack = json!({
        "duration": 0.02,
        "tones": [{
            "startFrequency": 300,
            "endFrequency": 300,
            "pitchDecay": 0.02,
            "amplitude": 1,
            "decay": 1
        }]
    });
    let with_attack = render_drum(&with_attack, 48_000).unwrap();
    let without_attack = render_drum(&without_attack, 48_000).unwrap();
    let index = 200;
    let reference_index = 360;
    let got = (with_attack.pcm[index] / without_attack.pcm[index])
        / (with_attack.pcm[reference_index] / without_attack.pcm[reference_index]);
    let time = index as f64 / 48_000.0;
    let want = 1.0 - (-time / (0.005_f64 / 3.0)).exp();
    assert!(
        (got - want).abs() < 0.002,
        "attack gain at {time} seconds was {got}, want {want}"
    );
}

#[test]
fn drum_onset_delay_preserves_rendered_tail() {
    let preset = json!({
        "duration": 0.02,
        "onsetDelay": 0.001,
        "tones": [{
            "startFrequency": 300,
            "endFrequency": 300,
            "pitchDecay": 0.02,
            "amplitude": 1,
            "decay": 1
        }]
    });
    let mut undelayed_preset = preset.clone();
    undelayed_preset
        .as_object_mut()
        .unwrap()
        .remove("onsetDelay");
    let delayed = render_drum(&preset, 48_000).unwrap();
    let undelayed = render_drum(&undelayed_preset, 48_000).unwrap();
    assert_eq!(delayed.length, undelayed.length + 240);
    assert!(delayed.pcm[..240].iter().all(|sample| *sample == 0.0));
    assert_eq!(&delayed.pcm[240..], undelayed.pcm.as_slice());
    assert!(render_drum(&json!({"duration": 0.02, "onsetDelay": -0.001}), 48_000).is_err());
}

#[test]
fn low_register_layer_fades_across_pitch_range() {
    let preset = json!({
        "frequency": 110,
        "loop": true,
        "loopStartSeconds": 0.03,
        "loopEndSeconds": 0.035,
        "tailCycles": 4,
        "harmonics": [1, 0.5],
        "lowRegisterLayer": 0.18,
        "lowRegisterHarmonics": [
             0.19, 0.2, 0.77, 1.0, 0.04, 0.5, 0.35, 0.25, 0.2,
             0.15, 0.06, 0.0, 0.08, 0.06, 0.05, 0.04, 0.03, 0.025
        ]
    });
    let mut plain_preset = preset.clone();
    plain_preset
        .as_object_mut()
        .unwrap()
        .remove("lowRegisterLayer");
    let low_overrides = json!({"sampleRate": 22050, "frequency": 110});
    let layered_low = render_melodic(&preset, &low_overrides).unwrap();
    let plain_low = render_melodic(&plain_preset, &low_overrides).unwrap();
    let mut base_preset = plain_preset.clone();
    base_preset
        .as_object_mut()
        .unwrap()
        .remove("lowRegisterHarmonics");
    let base_low = render_melodic(&base_preset, &low_overrides).unwrap();
    let cycle_samples =
        (layered_low.sample_rate as f64 / layered_low.natural_frequency).round() as usize;
    let loop_cycles = (layered_low.loop_end - layered_low.loop_start) / cycle_samples;
    assert_eq!(
        loop_cycles % 2,
        0,
        "low-register loop must span whole sub-octave cycles"
    );
    assert_eq!(
        layered_low.length,
        jsgus_patch_generator::estimate_melodic_length(&preset, &low_overrides).unwrap()
    );
    assert_ne!(layered_low.pcm, plain_low.pcm);
    assert_ne!(plain_low.pcm, base_low.pcm);

    let high_overrides = json!({"sampleRate": 22050, "frequency": 220});
    let layered_high = render_melodic(&preset, &high_overrides).unwrap();
    let plain_high = render_melodic(&plain_preset, &high_overrides).unwrap();
    assert_ne!(layered_high.pcm, plain_high.pcm);

    let above_transition_overrides = json!({"sampleRate": 22050, "frequency": 440});
    let layered_above_transition = render_melodic(&preset, &above_transition_overrides).unwrap();
    let plain_above_transition =
        render_melodic(&plain_preset, &above_transition_overrides).unwrap();
    assert_eq!(layered_above_transition.pcm, plain_above_transition.pcm);
}

#[test]
fn low_register_decay_affects_only_low_notes() {
    let base = json!({
        "length": 44100,
        "harmonics": [1.0],
        "envelope": { "attack": 0.001, "decay": 0.2, "sustain": 0.0, "release": 0.0 }
    });
    let mut tuned = base.clone();
    tuned["lowRegisterDecay"] = json!(1.0);

    let high_overrides = json!({"sampleRate": 22050, "frequency": 440.0});
    assert_eq!(
        render_melodic(&tuned, &high_overrides).unwrap().pcm,
        render_melodic(&base, &high_overrides).unwrap().pcm,
        "low-register decay must not affect notes above the transition"
    );

    let low_overrides = json!({"sampleRate": 22050, "frequency": 110.0});
    assert_ne!(
        render_melodic(&tuned, &low_overrides).unwrap().pcm,
        render_melodic(&base, &low_overrides).unwrap().pcm,
        "low-register decay must affect low notes"
    );
}

#[test]
fn loads_and_renders_all_preset_sets() {
    for preset_set_id in [
        "gm",
        "keroncong",
        "gambus",
        "pop-minang",
        "jaipong",
        "koplo",
        "dangdut",
        "campursari",
    ] {
        let options = GeneratorOptions {
            preset_set_id: preset_set_id.to_string(),
            ..GeneratorOptions::default()
        };
        let generator = ProjectPatchGenerator::new(options).unwrap();
        assert_eq!(generator.get_programs(false).len(), 128);
        if preset_set_id == "gm" {
            let tuned_strings = generator
                .generate(GenerateOptions {
                    program: 48,
                    ..GenerateOptions::default()
                })
                .unwrap();
            let root_frequency = tuned_strings.patch.samples[0].root_frequency;
            assert!(
                root_frequency > 439_500.0 && root_frequency < 440_000.0,
                "Strings 1 tuned root frequency was {root_frequency} mHz"
            );
        }
        generator
            .generate(GenerateOptions {
                program: 121,
                ..GenerateOptions::default()
            })
            .unwrap();
        generator
            .generate(GenerateOptions {
                is_drum: true,
                program: 42,
                ..GenerateOptions::default()
            })
            .unwrap();
    }
}

#[test]
fn encodes_special_melodic_render_modes() {
    let generator = ProjectPatchGenerator::new(GeneratorOptions::default()).unwrap();
    for program in [78, 115, 116, 117, 118, 120, 122, 123, 124, 126, 127] {
        let result = generator
            .generate(GenerateOptions {
                program,
                ..GenerateOptions::default()
            })
            .unwrap();
        encode_result(&result).unwrap();
    }
}

#[test]
fn guitar_amplifier_presence_changes_tone_and_validates_range() {
    let preset = json!({
        "length": 4096,
        "frequency": 3500,
        "harmonics": [1.0],
        "envelope": { "attack": 0.001, "decay": 0.2, "sustain": 1.0, "release": 0.0 },
        "guitarAmplifier": { "drive": 1.0, "mix": 1.0 }
    });
    let overrides = json!({"sampleRate": 48000});
    let without_presence = render_melodic(&preset, &overrides).unwrap();

    let mut zero_preset = preset.clone();
    zero_preset["guitarAmplifier"]["presence"] = json!(0.0);
    let zero_presence = render_melodic(&zero_preset, &overrides).unwrap();
    assert_eq!(without_presence.pcm, zero_presence.pcm);

    let mut boosted_preset = preset.clone();
    boosted_preset["guitarAmplifier"]["presence"] = json!(3.0);
    let boosted = render_melodic(&boosted_preset, &overrides).unwrap();
    assert_ne!(without_presence.pcm, boosted.pcm);

    boosted_preset["guitarAmplifier"]["presence"] = json!(12.1);
    assert!(render_melodic(&boosted_preset, &overrides).is_err());

    let tone_preset = json!({
        "length": 4096,
        "frequency": 850,
        "harmonics": [1.0],
        "envelope": { "attack": 0.001, "decay": 0.2, "sustain": 1.0, "release": 0.0 },
        "guitarAmplifier": { "drive": 1.0, "mix": 1.0, "middle": 0.0 }
    });
    let flat_mid = render_melodic(&tone_preset, &overrides).unwrap();
    let mut boosted_mid_preset = tone_preset.clone();
    boosted_mid_preset["guitarAmplifier"]["middle"] = json!(6.0);
    let boosted_mid = render_melodic(&boosted_mid_preset, &overrides).unwrap();
    assert_ne!(flat_mid.pcm, boosted_mid.pcm);

    boosted_mid_preset["guitarAmplifier"]["middle"] = json!(12.1);
    assert!(render_melodic(&boosted_mid_preset, &overrides).is_err());
    boosted_mid_preset["guitarAmplifier"]["middle"] = json!(0.0);
    boosted_mid_preset["guitarAmplifier"]["midFrequency"] = json!(2500.1);
    assert!(render_melodic(&boosted_mid_preset, &overrides).is_err());
}
