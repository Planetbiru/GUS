use jsgus_patch_generator::{
    encode_patch, encode_result, GenerateOptions, GeneratorOptions, ProjectPatchGenerator,
};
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
