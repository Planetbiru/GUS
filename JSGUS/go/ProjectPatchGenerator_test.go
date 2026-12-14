package jsgus

import (
	"encoding/binary"
	"math"
	"strconv"
	"testing"
)

func TestGenerateAndEncodeBreathNoise(t *testing.T) {
	generator, err := NewProjectPatchGenerator(DefaultGeneratorOptions())
	if err != nil {
		t.Fatal(err)
	}
	result, err := generator.Generate(GenerateOptions{Program: 121})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Patch.Samples) != 1 {
		t.Fatalf("want one sample, got %d", len(result.Patch.Samples))
	}
	sample := result.Patch.Samples[0]
	if !sample.Loop {
		t.Fatal("Breath Noise should render as a loop")
	}
	if got := float64(len(sample.PCM)) / sample.SampleRate; math.Abs(got-1.072) > .001 {
		t.Fatalf("sample duration = %.6f, want about 1.072", got)
	}
	if got := float64(sample.LoopStart) / sample.SampleRate; math.Abs(got-.646) > .001 {
		t.Fatalf("loop start = %.6f, want about .646", got)
	}
	data, err := EncodeResult(result)
	if err != nil {
		t.Fatal(err)
	}
	if string(data[:11]) != "GF1PATCH110" {
		t.Fatalf("unexpected PAT signature: %q", data[:11])
	}
	if got, want := len(data), 335+len(sample.PCM)*2; got != want {
		t.Fatalf("encoded size = %d, want %d", got, want)
	}
	if got := binary.LittleEndian.Uint32(data[251:255]); got != uint32(sample.LoopStart*2) {
		t.Fatalf("encoded loop start = %d, want %d", got, sample.LoopStart*2)
	}
}

func TestDrumAndMultizoneEncoding(t *testing.T) {
	generator, err := NewProjectPatchGenerator(DefaultGeneratorOptions())
	if err != nil {
		t.Fatal(err)
	}
	drum, err := generator.Generate(GenerateOptions{IsDrum: true, Program: 42})
	if err != nil {
		t.Fatal(err)
	}
	drumData, err := EncodeResult(drum)
	if err != nil || len(drumData) == 0 {
		t.Fatalf("encode drum: %v", err)
	}

	lowOptions := GenerateOptions{Program: 0, PitchFrom: 0, PitchTo: 47, PitchRangeSet: true}
	highOptions := GenerateOptions{Program: 0, PitchFrom: 48, PitchTo: 127, PitchRangeSet: true}
	low, err := generator.Generate(lowOptions)
	if err != nil {
		t.Fatal(err)
	}
	high, err := generator.Generate(highOptions)
	if err != nil {
		t.Fatal(err)
	}
	low.Patch.Samples = append(low.Patch.Samples, high.Patch.Samples[0])
	data, err := EncodePatch(low.Patch)
	if err != nil {
		t.Fatal(err)
	}
	if got := binary.LittleEndian.Uint16(data[85:87]); got != 2 {
		t.Fatalf("encoded sample-zone count = %d, want 2", got)
	}
}

func TestAllPresetSetsLoadAndRender(t *testing.T) {
	for _, id := range []string{"gm", "keroncong", "gambus", "pop-minang", "jaipong", "koplo", "dangdut", "campursari"} {
		t.Run(id, func(t *testing.T) {
			options := DefaultGeneratorOptions()
			options.PresetSetID = id
			generator, err := NewProjectPatchGenerator(options)
			if err != nil {
				t.Fatal(err)
			}
			if got := len(generator.GetPrograms(false)); got != 128 {
				t.Fatalf("melodic program count = %d, want 128", got)
			}
			if _, err := generator.Generate(GenerateOptions{Program: 121}); err != nil {
				t.Fatalf("generate melodic instrument: %v", err)
			}
			if _, err := generator.Generate(GenerateOptions{IsDrum: true, Program: 42}); err != nil {
				t.Fatalf("generate drum instrument: %v", err)
			}
		})
	}
}

func TestSpecialMelodicRenderModes(t *testing.T) {
	generator, err := NewProjectPatchGenerator(DefaultGeneratorOptions())
	if err != nil {
		t.Fatal(err)
	}
	for _, program := range []int{78, 115, 116, 117, 118, 120, 122, 123, 124, 126, 127} {
		t.Run(strconv.Itoa(program), func(t *testing.T) {
			result, err := generator.Generate(GenerateOptions{Program: program})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := EncodeResult(result); err != nil {
				t.Fatalf("encode program %d: %v", program, err)
			}
		})
	}
}
