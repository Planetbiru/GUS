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

func TestDrumEnvelopeAttack(t *testing.T) {
	preset := Object{
		"duration": 0.02,
		"tones": []any{Object{
			"startFrequency": 300.0,
			"endFrequency":   300.0,
			"pitchDecay":     0.02,
			"amplitude":      1.0,
			"decay":          1.0,
		}},
		"envelope": Object{"attack": 0.005},
	}
	withAttack, err := RenderDrum(preset, 48000)
	if err != nil {
		t.Fatal(err)
	}
	delete(preset, "envelope")
	withoutAttack, err := RenderDrum(preset, 48000)
	if err != nil {
		t.Fatal(err)
	}
	index := 200
	referenceIndex := 360
	got := (withAttack.PCM[index] / withoutAttack.PCM[index]) /
		(withAttack.PCM[referenceIndex] / withoutAttack.PCM[referenceIndex])
	want := 1 - math.Exp(-(float64(index)/48000)/(0.005/3))
	if math.Abs(got-want) > 0.002 {
		t.Fatalf("attack gain at %.3f ms = %.4f, want %.4f", float64(index)/48, got, want)
	}
}

func TestDrumOnsetDelayPreservesRenderedTail(t *testing.T) {
	preset := Object{
		"duration":   0.02,
		"onsetDelay": 0.001,
		"tones": []any{Object{
			"startFrequency": 300.0,
			"endFrequency":   300.0,
			"pitchDecay":     0.02,
			"amplitude":      1.0,
			"decay":          1.0,
		}},
	}
	delayed, err := RenderDrum(preset, 48000)
	if err != nil {
		t.Fatal(err)
	}
	delete(preset, "onsetDelay")
	original, err := RenderDrum(preset, 48000)
	if err != nil {
		t.Fatal(err)
	}
	if delayed.Length != original.Length+240 {
		t.Fatalf("delayed length = %d, want %d", delayed.Length, original.Length+240)
	}
	for i := 0; i < 240; i++ {
		if delayed.PCM[i] != 0 {
			t.Fatalf("sample %d before onset is %v, want zero", i, delayed.PCM[i])
		}
	}
	for i, sample := range original.PCM {
		if delayed.PCM[i+240] != sample {
			t.Fatalf("sample %d after onset differs from undelayed render", i)
		}
	}
	if _, err := RenderDrum(Object{"duration": 0.02, "onsetDelay": -0.001}, 48000); err == nil {
		t.Fatal("negative onset delay was accepted")
	}
}

func TestLowRegisterLayerFadesAcrossPitchRange(t *testing.T) {
	preset := Object{
		"frequency":        110.0,
		"loop":             true,
		"loopStartSeconds": 0.03,
		"loopEndSeconds":   0.035,
		"tailCycles":       4,
		"harmonics":        []any{1.0, 0.5},
		"lowRegisterLayer": 0.18,
		"lowRegisterHarmonics": []any{
			0.19, 0.2, 0.77, 1.0, 0.04, 0.5, 0.35, 0.25, 0.2,
			0.15, 0.06, 0.0, 0.08, 0.06, 0.05, 0.04, 0.03, 0.025,
		},
	}
	plainPreset := Object{}
	for key, value := range preset {
		plainPreset[key] = value
	}
	delete(plainPreset, "lowRegisterLayer")

	lowOverrides := Object{"sampleRate": 22050, "frequency": 110.0}
	layeredLow, err := RenderMelodic(preset, lowOverrides)
	if err != nil {
		t.Fatal(err)
	}
	plainLow, err := RenderMelodic(plainPreset, lowOverrides)
	if err != nil {
		t.Fatal(err)
	}
	basePreset := Object{}
	for key, value := range plainPreset {
		basePreset[key] = value
	}
	delete(basePreset, "lowRegisterHarmonics")
	baseLow, err := RenderMelodic(basePreset, lowOverrides)
	if err != nil {
		t.Fatal(err)
	}
	if equalFloatSamples(plainLow.PCM, baseLow.PCM) {
		t.Fatal("low-register harmonics did not affect audio without an octave layer")
	}
	cycleSamples := int(math.Round(float64(layeredLow.SampleRate) / layeredLow.NaturalFrequency))
	if loopCycles := (layeredLow.LoopEnd - layeredLow.LoopStart) / cycleSamples; loopCycles%2 != 0 {
		t.Fatalf("low-register loop contains %d base cycles, want an even count", loopCycles)
	}
	if layeredLow.Length != mustEstimateMelodicLength(t, preset, lowOverrides) {
		t.Fatal("estimated and rendered low-layer sample lengths differ")
	}
	if equalFloatSamples(layeredLow.PCM, plainLow.PCM) {
		t.Fatal("low-register layer did not change low-note audio")
	}

	highOverrides := Object{"sampleRate": 22050, "frequency": 220.0}
	layeredHigh, err := RenderMelodic(preset, highOverrides)
	if err != nil {
		t.Fatal(err)
	}
	plainHigh, err := RenderMelodic(plainPreset, highOverrides)
	if err != nil {
		t.Fatal(err)
	}
	if equalFloatSamples(layeredHigh.PCM, plainHigh.PCM) {
		t.Fatal("configured octave layer did not affect higher-pitch audio")
	}

	aboveTransition := Object{"sampleRate": 22050, "frequency": 440.0}
	plainAbove, err := RenderMelodic(plainPreset, aboveTransition)
	if err != nil {
		t.Fatal(err)
	}
	layeredAbove, err := RenderMelodic(preset, aboveTransition)
	if err != nil {
		t.Fatal(err)
	}
	if !equalFloatSamples(layeredAbove.PCM, plainAbove.PCM) {
		t.Fatal("octave layer remained active above its transition range")
	}
}

func TestLowRegisterLayerWeightFadesAcrossOneOctave(t *testing.T) {
	midpoint := math.Sqrt(lowRegisterLayerStart * lowRegisterLayerEnd)
	nearStart := lowRegisterLayerWeight(lowRegisterLayerStart * math.Pow(2, 1e-3))
	nearEnd := lowRegisterLayerWeight(lowRegisterLayerEnd * math.Pow(2, -1e-3))
	if got := lowRegisterLayerWeight(lowRegisterLayerStart); got != 1 {
		t.Fatalf("weight at C3 = %v, want 1", got)
	}
	if 1-nearStart > 5e-6 {
		t.Fatalf("weight changes abruptly after C3: %v", nearStart)
	}
	if got := lowRegisterLayerWeight(midpoint); math.Abs(got-0.5) > 1e-12 {
		t.Fatalf("weight at transition midpoint = %v, want 0.5", got)
	}
	if nearEnd > 5e-6 {
		t.Fatalf("weight changes abruptly before C4: %v", nearEnd)
	}
	if got := lowRegisterLayerWeight(lowRegisterLayerEnd); got != 0 {
		t.Fatalf("weight at C4 = %v, want 0", got)
	}
}

func TestLowRegisterDecayAffectsOnlyLowNotes(t *testing.T) {
	preset := Object{
		"length":           44100.0,
		"harmonics":        []any{1.0},
		"envelope":         Object{"attack": 0.001, "decay": 0.2, "sustain": 0.0, "release": 0.0},
		"lowRegisterDecay": 1.0,
	}
	withoutLowDecay := Object{
		"length":    44100.0,
		"harmonics": []any{1.0},
		"envelope":  Object{"attack": 0.001, "decay": 0.2, "sustain": 0.0, "release": 0.0},
	}

	highOverrides := Object{"sampleRate": 22050, "frequency": 440.0}
	withHigh, err := RenderMelodic(preset, highOverrides)
	if err != nil {
		t.Fatal(err)
	}
	withoutHigh, err := RenderMelodic(withoutLowDecay, highOverrides)
	if err != nil {
		t.Fatal(err)
	}
	if !equalFloatSamples(withHigh.PCM, withoutHigh.PCM) {
		t.Fatal("low-register decay changed a note above the register transition")
	}

	lowOverrides := Object{"sampleRate": 22050, "frequency": 110.0}
	withLow, err := RenderMelodic(preset, lowOverrides)
	if err != nil {
		t.Fatal(err)
	}
	withoutLow, err := RenderMelodic(withoutLowDecay, lowOverrides)
	if err != nil {
		t.Fatal(err)
	}
	if equalFloatSamples(withLow.PCM, withoutLow.PCM) {
		t.Fatal("low-register decay did not change a low note")
	}
}

func mustEstimateMelodicLength(t *testing.T, preset, overrides Object) int {
	t.Helper()
	length, err := EstimateMelodicLength(preset, overrides)
	if err != nil {
		t.Fatal(err)
	}
	return length
}

func equalFloatSamples(a, b []float64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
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
			if id == "gm" {
				tunedStrings, err := generator.Generate(GenerateOptions{Program: 48})
				if err != nil {
					t.Fatal(err)
				}
				rootFrequency := tunedStrings.Patch.Samples[0].RootFrequency
				if rootFrequency <= 439500 || rootFrequency >= 440000 {
					t.Fatalf("Strings 1 tuned root frequency = %.0f mHz, want between 439500 and 440000 mHz", rootFrequency)
				}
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

func TestGuitarAmplifierPresenceChangesToneAndValidatesRange(t *testing.T) {
	const sampleRate = 48000
	input := make([]float64, 4096)
	for i := range input {
		input[i] = .3 * math.Sin(2*math.Pi*3500*float64(i)/sampleRate)
	}

	withoutPresence := append([]float64(nil), input...)
	if err := guitarAmplifier(withoutPresence, Object{}, sampleRate); err != nil {
		t.Fatal(err)
	}
	zeroPresence := append([]float64(nil), input...)
	if err := guitarAmplifier(zeroPresence, Object{"presence": 0.0}, sampleRate); err != nil {
		t.Fatal(err)
	}
	for i := range withoutPresence {
		if withoutPresence[i] != zeroPresence[i] {
			t.Fatalf("zero presence changed sample %d", i)
		}
	}

	withPresence := append([]float64(nil), input...)
	if err := guitarAmplifier(withPresence, Object{"presence": 3.0}, sampleRate); err != nil {
		t.Fatal(err)
	}
	changed := false
	for i := range withoutPresence {
		if withoutPresence[i] != withPresence[i] {
			changed = true
			break
		}
	}
	if !changed {
		t.Fatal("presence did not change the guitar amplifier output")
	}
	if err := guitarAmplifier(input, Object{"presence": 12.1}, sampleRate); err == nil {
		t.Fatal("out-of-range presence was accepted")
	}

	midInput := make([]float64, 4096)
	for i := range midInput {
		midInput[i] = .3 * math.Sin(2*math.Pi*850*float64(i)/sampleRate)
	}
	flatMid := append([]float64(nil), midInput...)
	if err := guitarAmplifier(flatMid, Object{"drive": 1.0, "mix": 1.0}, sampleRate); err != nil {
		t.Fatal(err)
	}
	boostedMid := append([]float64(nil), midInput...)
	if err := guitarAmplifier(boostedMid, Object{
		"drive": 1.0, "mix": 1.0, "middle": 6.0, "midFrequency": 850.0,
	}, sampleRate); err != nil {
		t.Fatal(err)
	}
	changed = false
	for i := range flatMid {
		if flatMid[i] != boostedMid[i] {
			changed = true
			break
		}
	}
	if !changed {
		t.Fatal("middle EQ did not change the guitar amplifier output")
	}
	if err := guitarAmplifier(midInput, Object{"middle": 12.1}, sampleRate); err == nil {
		t.Fatal("out-of-range middle gain was accepted")
	}
	if err := guitarAmplifier(midInput, Object{"midFrequency": 2500.1}, sampleRate); err == nil {
		t.Fatal("out-of-range midFrequency was accepted")
	}
}
