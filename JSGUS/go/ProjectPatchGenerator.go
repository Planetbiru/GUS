package jsgus

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/rand"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

const tau = 2 * math.Pi
const lowRegisterLayerStart = 130.81278265
const lowRegisterLayerEnd = 261.6255653

var eqBands = [...]float64{31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000}

type Object = map[string]any

type PitchRange struct {
	From int
	To   int
}

type InstrumentInfo struct {
	ID   int
	Name string
}

type RenderedSample struct {
	PCM              []float64
	Length           int
	Loop             bool
	LoopStart        int
	LoopEnd          int
	SampleRate       int
	NaturalFrequency float64
}

type PatchSample struct {
	Name                 string
	PCM                  []float64
	Loop                 bool
	SustainLoop          bool
	LoopStart            int
	LoopEnd              int
	SampleRate           float64
	RootFrequency        float64
	LowFrequency         float64
	HighFrequency        float64
	ScaleFrequency       int
	SampleRateHzInHeader bool
	EnvelopeRates        [6]uint8
	EnvelopeOffsets      [6]uint8
	Tremolo              [3]uint8
	Vibrato              [3]uint8
}

type GeneratedPatch struct {
	Name        string
	Description string
	Samples     []PatchSample
}

type GenerationResult struct {
	Patch       GeneratedPatch
	Name        string
	Program     int
	IsDrum      bool
	Waveform    string
	HasWaveform bool
	PitchRange  PitchRange
}

type GeneratorOptions struct {
	SampleRate           int
	Duration             float64
	PresetSetID          string
	Bank                 int
	PresetRoot           string
	UsePresetDuration    bool
	UsePresetDurationSet bool
}

type GenerateOptions struct {
	IsDrum        bool
	Program       int
	PitchFrom     int
	PitchTo       int
	RootFrequency *float64
	Waveform      any
	PitchRangeSet bool
}

type LoadedPresets struct {
	Melodic Object
	Drum    Object
}

type ProjectPatchGenerator struct {
	options GeneratorOptions
	melodic Object
	drum    Object
}

func DefaultGeneratorOptions() GeneratorOptions {
	return GeneratorOptions{
		SampleRate:           22050,
		Duration:             .25,
		PresetSetID:          "gm",
		UsePresetDuration:    true,
		UsePresetDurationSet: true,
	}
}

func DefaultGenerateOptions() GenerateOptions {
	return GenerateOptions{PitchFrom: 0, PitchTo: 127, PitchRangeSet: true}
}

func NewProjectPatchGenerator(options GeneratorOptions) (*ProjectPatchGenerator, error) {
	defaults := DefaultGeneratorOptions()
	if options.SampleRate == 0 {
		options.SampleRate = defaults.SampleRate
	}
	if options.Duration == 0 {
		options.Duration = defaults.Duration
	}
	if options.PresetSetID == "" {
		options.PresetSetID = defaults.PresetSetID
	}
	if !options.UsePresetDurationSet {
		options.UsePresetDuration = defaults.UsePresetDuration
	}
	if options.SampleRate <= 0 {
		return nil, errors.New("Sample rate must be a positive integer.")
	}
	if err := checkedNumber(options.Duration, "Duration", true, false); err != nil {
		return nil, err
	}
	if options.Bank < 0 {
		return nil, errors.New("Preset bank must be a non-negative integer.")
	}
	presets, err := LoadProjectPresets(options.PresetSetID, options.Bank, options.PresetRoot)
	if err != nil {
		return nil, err
	}
	g := &ProjectPatchGenerator{options: options, melodic: presets.Melodic, drum: presets.Drum}
	if err := g.prepare(g.melodic, false); err != nil {
		return nil, err
	}
	if err := g.prepare(g.drum, true); err != nil {
		return nil, err
	}
	return g, nil
}

func (g *ProjectPatchGenerator) prepare(set Object, isDrum bool) error {
	instruments, ok := get(set, "instruments").([]any)
	gain, gainOK := numberValue(get(set, "gain"))
	message := "Melodic preset data is unavailable or invalid."
	if isDrum {
		message = "Drum preset data is unavailable or invalid."
	}
	if !ok || !gainOK || math.IsNaN(gain) || math.IsInf(gain, 0) || gain < 0 {
		return errors.New(message)
	}
	seen := map[int]bool{}
	for _, value := range instruments {
		instrument, ok := value.(map[string]any)
		if !ok {
			return errors.New(message)
		}
		idKey := "program"
		if isDrum {
			idKey = "note"
		}
		id, idOK := numberValue(get(instrument, idKey))
		_, nameOK := get(instrument, "name").(string)
		shortName, shortNameOK := get(instrument, "shortName").(string)
		description, descriptionOK := get(instrument, "description").(string)
		preset, presetOK := get(instrument, "preset").(map[string]any)
		if !idOK || math.Trunc(id) != id || id < 0 || id > 127 ||
			!nameOK || !shortNameOK || len([]rune(shortName)) > 16 ||
			!descriptionOK || description == "" || !presetOK {
			return errors.New(message)
		}
		runes := []rune(description)
		if len(runes) > 60 {
			instrument["description"] = string(runes[:60])
		}
		number := int(id)
		if seen[number] {
			return fmt.Errorf("Duplicate preset identifier: %d.", number)
		}
		seen[number] = true
		if _, exists := preset["graphicEqualizer"]; !exists {
			preset["graphicEqualizer"] = []any{float64(0), float64(0), float64(0), float64(0), float64(0),
				float64(0), float64(0), float64(0), float64(0), float64(0)}
		}
	}
	if !isDrum && (len(seen) != 128 || !seen[0] || !seen[127]) {
		return errors.New("Melodic preset data must define every program from 0 to 127.")
	}
	return nil
}

func (g *ProjectPatchGenerator) GetPrograms(isDrum bool) []InstrumentInfo {
	set := g.melodic
	key := "program"
	if isDrum {
		set, key = g.drum, "note"
	}
	instruments, _ := get(set, "instruments").([]any)
	out := make([]InstrumentInfo, 0, len(instruments))
	for i, value := range instruments {
		item, _ := value.(map[string]any)
		id, ok := numberValue(get(item, key))
		if !ok {
			id = float64(i)
		}
		out = append(out, InstrumentInfo{ID: int(id), Name: stringValue(get(item, "name"), "")})
	}
	return out
}

func LoadProjectPresets(presetSetID string, bank int, root string) (LoadedPresets, error) {
	if presetSetID == "" {
		return LoadedPresets{}, errors.New("Preset set ID must be a non-empty string.")
	}
	if bank < 0 {
		return LoadedPresets{}, errors.New("Preset bank must be a non-negative integer.")
	}
	if root == "" {
		_, source, _, ok := runtime.Caller(0)
		if !ok {
			return LoadedPresets{}, errors.New("Unable to resolve the preset directory.")
		}
		root = filepath.Join(filepath.Dir(source), "presets")
	}
	catalog, err := loadJSON(filepath.Join(root, "preset.json"))
	if err != nil {
		return LoadedPresets{}, err
	}
	entries, ok := get(catalog, "presets").([]any)
	if !ok {
		return LoadedPresets{}, errors.New("Preset catalog is unavailable or invalid.")
	}
	var selected map[string]any
	for _, value := range entries {
		entry, _ := value.(map[string]any)
		if stringValue(get(entry, "presetId"), "") == presetSetID {
			selected = entry
			break
		}
	}
	if selected == nil {
		return LoadedPresets{}, fmt.Errorf("Preset set '%s' is unavailable.", presetSetID)
	}
	melodicPath := stringValue(get(selected, "melodic"), "")
	drumPath := stringValue(get(selected, "drum"), "")
	if melodicPath == "" || drumPath == "" {
		return LoadedPresets{}, errors.New("Preset catalog entry is missing melodic or drum data.")
	}
	melodic, err := loadJSON(filepath.Join(root, filepath.FromSlash(melodicPath)))
	if err != nil {
		return LoadedPresets{}, err
	}
	drum, err := loadJSON(filepath.Join(root, filepath.FromSlash(drumPath)))
	if err != nil {
		return LoadedPresets{}, err
	}
	melodic, err = ResolvePresetBank(melodic, bank)
	if err != nil {
		return LoadedPresets{}, err
	}
	drum, err = ResolvePresetBank(drum, bank)
	if err != nil {
		return LoadedPresets{}, err
	}
	return LoadedPresets{Melodic: melodic, Drum: drum}, nil
}

func ResolvePresetBank(set Object, bank int) (Object, error) {
	banks, hasBanks := get(set, "banks").([]any)
	_, hasInstruments := get(set, "instruments").([]any)
	if !hasBanks || hasInstruments {
		return set, nil
	}
	seen := map[int]bool{}
	var selected map[string]any
	for _, value := range banks {
		entry, ok := value.(map[string]any)
		if !ok {
			return nil, errors.New("Preset bank data is unavailable or invalid.")
		}
		id, idOK := numberValue(get(entry, "bank"))
		name, nameOK := get(entry, "name").(string)
		description, descOK := get(entry, "description").(string)
		_, itemsOK := get(entry, "instruments").([]any)
		if !idOK || id < 0 || math.Trunc(id) != id || !nameOK || name == "" ||
			!descOK || description == "" || !itemsOK {
			return nil, errors.New("Preset bank data is unavailable or invalid.")
		}
		bankID := int(id)
		if seen[bankID] {
			return nil, errors.New("Preset bank data is unavailable or invalid.")
		}
		seen[bankID] = true
		if bankID == bank {
			selected = entry
		}
	}
	if selected == nil {
		return nil, fmt.Errorf("Preset bank %d is unavailable.", bank)
	}
	resolved := cloneObject(set)
	resolved["instruments"] = get(selected, "instruments")
	return resolved, nil
}

func GetPitchRanges(isDrum bool, program int, preset Object) ([]PitchRange, error) {
	if isDrum {
		return []PitchRange{{From: 1, To: 127}}, nil
	}
	if zones, exists := preset["zones"]; exists {
		values, ok := zones.([]any)
		if !ok || len(values) == 0 {
			return nil, errors.New("Preset zones must be a non-empty array.")
		}
		widths := make([]int, 0, len(values))
		total := 0
		for _, value := range values {
			width, ok := numberValue(value)
			if !ok || width <= 0 {
				continue
			}
			n := int(math.Min(width, float64(128-total)))
			widths = append(widths, n)
			total += n
			if total >= 128 {
				break
			}
		}
		if total < 128 {
			if len(widths) > 0 {
				widths[len(widths)-1] += 128 - total
			} else {
				widths = append(widths, 128)
			}
		}
		ranges := make([]PitchRange, 0, len(widths))
		start := 0
		for _, width := range widths {
			end := start + width - 1
			ranges = append(ranges, PitchRange{From: start, To: end})
			start = end + 1
		}
		return ranges, nil
	}
	if program >= 32 && program <= 39 {
		ranges := make([]PitchRange, 0, 16)
		bounds := [][2]int{{0, 5}, {6, 10}, {11, 15}, {16, 20}, {21, 25}, {26, 30}, {31, 35}, {36, 40},
			{41, 45}, {46, 50}, {51, 55}, {56, 60}, {61, 66}, {67, 72}, {73, 95}, {96, 127}}
		for _, b := range bounds {
			ranges = append(ranges, PitchRange{From: b[0], To: b[1]})
		}
		return ranges, nil
	}
	if program >= 88 && program <= 127 {
		return []PitchRange{{0, 19}, {20, 39}, {40, 59}, {60, 79}, {80, 99}, {100, 127}}, nil
	}
	high := (program >= 0 && program <= 15) || (program >= 24 && program <= 31) ||
		(program >= 40 && program <= 79)
	if high {
		bounds := [][2]int{{0, 15}, {16, 21}, {22, 27}, {28, 33}, {34, 39}, {40, 45}, {46, 50},
			{51, 55}, {56, 60}, {61, 65}, {66, 70}, {71, 75}, {76, 80}, {81, 85}, {86, 91},
			{92, 97}, {98, 103}, {104, 111}, {112, 127}}
		ranges := make([]PitchRange, len(bounds))
		for i, b := range bounds {
			ranges[i] = PitchRange{From: b[0], To: b[1]}
		}
		return ranges, nil
	}
	return []PitchRange{{0, 11}, {12, 23}, {24, 35}, {36, 47}, {48, 59},
		{60, 71}, {72, 83}, {84, 95}, {96, 107}, {108, 127}}, nil
}

func MIDIPitchToFrequency(pitch float64) (float64, error) {
	if err := checkedNumber(pitch, "MIDI pitch", false, false); err != nil {
		return 0, err
	}
	return 440 * math.Pow(2, (pitch-69)/12), nil
}

func NormalizePitchRange(from, to int) (PitchRange, error) {
	if from < 0 || from > 127 || to < 0 || to > 127 || from > to {
		return PitchRange{}, errors.New("Pitch range must be MIDI notes from 0 to 127, with pitchFrom no greater than pitchTo.")
	}
	return PitchRange{From: from, To: to}, nil
}

func FrequencyToMIDIPitch(milliHertz float64) (int, bool) {
	if math.IsNaN(milliHertz) || math.IsInf(milliHertz, 0) || milliHertz <= 0 {
		return 0, false
	}
	pitch := math.Floor(69 + 12*math.Log2((milliHertz/1000)/440) + .5)
	return int(clamp(pitch, 0, 127)), true
}

func GetSampleRateForFundamental(sampleRate, frequency float64) (int, error) {
	if err := checkedNumber(sampleRate, "Sample rate", true, false); err != nil {
		return 0, err
	}
	if err := checkedNumber(frequency, "Root frequency", true, false); err != nil {
		return 0, err
	}
	rate := math.Max(sampleRate, math.Floor(frequency/.49)+1)
	if rate > 0xffff {
		return 0, errors.New("The sample root frequency exceeds the GUS patch sample-rate limit.")
	}
	return int(math.Ceil(rate)), nil
}

func WaveformHarmonics(kind string, count int) ([]float64, bool) {
	if count < 1 {
		return nil, false
	}
	organ := [...]float64{1, .08, .72, .02, .52, .06, .38, .02, .3, .04, .22, .02, .16, .02, .12, .08}
	bell := [...]float64{1, .08, .72, .06, .46, .035, .28, .025, .19, .015, .12, .01, .08, .008, .05, .005}
	output := make([]float64, count)
	for k := range output {
		order := float64(k + 1)
		switch kind {
		case "sine":
			if k == 0 {
				output[k] = 1
			}
		case "triangle":
			if int(order)%2 == 1 {
				sign := 1.0
				if ((int(order)-1)/2)%2 != 0 {
					sign = -1
				}
				output[k] = sign / (order * order)
			}
		case "square":
			if int(order)%2 == 1 {
				output[k] = 1 / order
			}
		case "saw":
			output[k] = 1 / order
		case "pulse":
			output[k] = math.Sin(math.Pi*order/4) / (order * math.Sin(math.Pi/4))
		case "organ":
			if k < len(organ) {
				output[k] = organ[k]
			} else {
				output[k] = .04 / order
			}
		case "flute":
			output[k] = 1 / math.Pow(order, 2.4)
		case "clarinet":
			if int(order)%2 == 1 {
				output[k] = 1 / order
			} else {
				output[k] = .025 / order
			}
		case "reed":
			output[k] = 1 / math.Pow(order, .8)
		case "string":
			output[k] = 1 / math.Pow(order, 1.15)
		case "bell":
			if k < len(bell) {
				output[k] = bell[k]
			}
		case "pluck":
			output[k] = 1 / math.Pow(order, 1.35)
		case "hammer":
			output[k] = math.Exp(-order/(float64(count)*.45)) / math.Sqrt(order)
		case "bow":
			amp := .72
			if int(order)%2 == 1 {
				amp = 1
			}
			output[k] = amp / math.Pow(order, 1.05)
		case "breath":
			if k == 0 {
				output[k] = 1
			} else {
				output[k] = .16 / math.Pow(order, 1.5)
			}
		default:
			return nil, false
		}
	}
	return output, true
}

func loadJSON(path string) (Object, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("Unable to open JSON file %s: %w", path, err)
	}
	var value any
	if err := json.Unmarshal(data, &value); err != nil {
		return nil, fmt.Errorf("Invalid JSON in %s: %w", path, err)
	}
	object, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("Invalid JSON root in %s: expected an object.", path)
	}
	return object, nil
}

func get(value any, key string) any {
	object, ok := value.(map[string]any)
	if !ok {
		return nil
	}
	return object[key]
}

func numberValue(value any) (float64, bool) {
	switch n := value.(type) {
	case float64:
		return n, true
	case float32:
		return float64(n), true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case uint:
		return float64(n), true
	case uint64:
		return float64(n), true
	default:
		return 0, false
	}
}

func numberOr(value any, fallback float64) float64 {
	if n, ok := numberValue(value); ok {
		return n
	}
	return fallback
}

func stringValue(value any, fallback string) string {
	if text, ok := value.(string); ok {
		return text
	}
	return fallback
}

func array(value any) []any {
	items, _ := value.([]any)
	return items
}

func object(value any) map[string]any {
	items, _ := value.(map[string]any)
	return items
}

func truthy(value any) bool {
	switch item := value.(type) {
	case nil:
		return false
	case bool:
		return item
	case float64:
		return item != 0
	case int:
		return item != 0
	case string:
		return item != ""
	case []any:
		return len(item) != 0
	case map[string]any:
		return len(item) != 0
	default:
		return true
	}
}

func boolField(value any, key string) bool {
	result, _ := get(value, key).(bool)
	return result
}

func checkedNumber(value float64, label string, positive, nonnegative bool) error {
	if math.IsNaN(value) || math.IsInf(value, 0) ||
		(positive && value <= 0) || (nonnegative && value < 0) {
		return fmt.Errorf("%s has an invalid numeric value.", label)
	}
	return nil
}

func rounded(value float64) int {
	return int(math.RoundToEven(value))
}

func roundedSize(value float64) (int, error) {
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > float64(math.MaxInt32) {
		return 0, errors.New("Calculated sample position is invalid.")
	}
	return rounded(value), nil
}

func clamp(value, low, high float64) float64 {
	return math.Max(low, math.Min(high, value))
}

func cloneObject(value map[string]any) map[string]any {
	out := make(map[string]any, len(value))
	for key, item := range value {
		out[key] = item
	}
	return out
}

func slugify(value string) string {
	var out strings.Builder
	for _, b := range []byte(value) {
		if (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9') {
			out.WriteByte(b)
		} else {
			out.WriteByte('_')
		}
	}
	return out.String()
}

func randomUnit() float64 { return rand.Float64() }

func normalize(buffer []float64, target float64) float64 {
	peak := 0.0
	for _, sample := range buffer {
		peak = math.Max(peak, math.Abs(sample))
	}
	if peak > 0 {
		scale := target / peak
		for i := range buffer {
			buffer[i] *= scale
		}
	}
	return peak
}

func fadeIn(buffer []float64, length int) {
	if length <= 0 {
		return
	}
	count := minInt(length, len(buffer))
	for i := 0; i < count; i++ {
		buffer[i] *= float64(i) / float64(length)
	}
}

func fadeOut(buffer []float64, length int) {
	count := minInt(length, len(buffer))
	if count == 0 {
		return
	}
	for i := 0; i < count; i++ {
		buffer[len(buffer)-1-i] *= float64(i) / float64(count)
	}
}

func highpass(buffer []float64, cutoff float64, sampleRate int) error {
	if cutoff <= 0 || sampleRate <= 0 {
		return errors.New("Filter cutoff and sample rate must be positive.")
	}
	rc, dt := 1/(tau*cutoff), 1/float64(sampleRate)
	a := rc / (rc + dt)
	prevIn, prevOut := 0.0, 0.0
	for i, sample := range buffer {
		out := a * (prevOut + sample - prevIn)
		prevIn, prevOut, buffer[i] = sample, out, out
	}
	return nil
}

func lowpass(buffer []float64, cutoff float64, sampleRate int) error {
	if cutoff <= 0 || sampleRate <= 0 {
		return errors.New("Filter cutoff and sample rate must be positive.")
	}
	rc, dt := 1/(tau*cutoff), 1/float64(sampleRate)
	a, previous := dt/(rc+dt), 0.0
	for i, sample := range buffer {
		previous += a * (sample - previous)
		buffer[i] = previous
	}
	return nil
}

func pinkNoise(length int) []float64 {
	out := make([]float64, length)
	var state [7]float64
	coefficients := [...]float64{.99886, .99332, .969, .8665, .55, -.7616}
	scales := [...]float64{.0555179, .0750759, .153852, .3104856, .5329522, -.016898}
	for i := range out {
		white, sum := randomUnit()*2-1, 0.0
		for j := 0; j < 6; j++ {
			state[j] = coefficients[j]*state[j] + scales[j]*white
			sum += state[j]
		}
		out[i] = (sum + state[6] + white*.5362) * .11
		state[6] = white * .115926
	}
	return out
}

func brownNoise(length int) []float64 {
	out := make([]float64, length)
	last := 0.0
	for i := range out {
		last = (last + .02*(randomUnit()*2-1)) / 1.02
		out[i] = last * 3.5
	}
	return out
}

func peakFilter(buffer []float64, frequency, q, gainDB float64, sampleRate int) {
	if frequency == 0 || frequency >= float64(sampleRate)*.49 {
		return
	}
	w := tau * frequency / float64(sampleRate)
	alpha := math.Sin(w) / (2 * math.Max(.1, valueOr(q, 1)))
	a := math.Pow(10, gainDB/40)
	a0 := 1 + alpha/a
	b0, b1, b2 := (1+alpha*a)/a0, -2*math.Cos(w)/a0, (1-alpha*a)/a0
	a1, a2 := b1, (1-alpha/a)/a0
	x1, x2, y1, y2 := 0.0, 0.0, 0.0, 0.0
	for i, sample := range buffer {
		y := b0*sample + b1*x1 + b2*x2 - a1*y1 - a2*y2
		x2, x1, y2, y1 = x1, sample, y1, y
		buffer[i] = y
	}
}

func applyGraphicEqualizer(buffer []float64, value any, sampleRate int) error {
	gains, ok := value.([]any)
	if !ok || len(gains) != len(eqBands) {
		return errors.New("Graphic equalizer must contain 10 gains between -12 and +12 dB.")
	}
	validatedGains := make([]float64, len(gains))
	hasNonZeroGain := false
	for i, gain := range gains {
		n, ok := numberValue(gain)
		if !ok || math.IsNaN(n) || math.IsInf(n, 0) || n < -12 || n > 12 {
			return errors.New("Graphic equalizer must contain 10 gains between -12 and +12 dB.")
		}
		validatedGains[i] = n
		if n != 0 {
			hasNonZeroGain = true
		}
	}
	if !hasNonZeroGain {
		return nil
	}
	for i, gain := range validatedGains {
		if gain != 0 {
			peakFilter(buffer, eqBands[i], 1.4, gain, sampleRate)
		}
	}
	return nil
}

func applyFormants(buffer []float64, value any, sampleRate int) error {
	formants, ok := value.([]any)
	if !ok {
		return errors.New("Formants must be an array.")
	}
	for _, formant := range formants {
		peakFilter(buffer, fieldNumber(formant, "frequency", 0), fieldNumber(formant, "qualityFactor", 0),
			fieldNumber(formant, "gain", 0), sampleRate)
	}
	return nil
}

func brightnessSweep(buffer []float64, startHz, endHz float64, sampleRate int) {
	if len(buffer) == 0 || startHz == 0 || endHz == 0 {
		return
	}
	previous := 0.0
	logRatio := math.Log(endHz / startHz)
	for i := range buffer {
		position := 0.0
		if len(buffer) > 1 {
			position = float64(i) / float64(len(buffer)-1)
		}
		frequency := clamp(startHz*math.Exp(logRatio*position), 20, float64(sampleRate)*.49)
		rc, dt := 1/(tau*frequency), 1/float64(sampleRate)
		a := dt / (rc + dt)
		previous += a * (buffer[i] - previous)
		buffer[i] = previous
	}
}

func softClip(buffer []float64, drive float64) {
	if drive <= 0 {
		return
	}
	norm := math.Tanh(drive)
	for i := range buffer {
		buffer[i] = math.Tanh(buffer[i]*drive) / norm
	}
}

func guitarAmplifier(buffer []float64, config any, sampleRate int) error {
	p, ok := config.(map[string]any)
	if !ok {
		return errors.New("Guitar amplifier configuration must be an object.")
	}
	if enabled, ok := p["enabled"].(bool); ok && !enabled {
		return nil
	}
	character := fieldNumber(p, "character", .5)
	if character < 0 || character > 1 {
		return errors.New("Guitar amplifier character must be a number from 0 to 1.")
	}
	presence := 0.0
	if value, exists := p["presence"]; exists {
		var ok bool
		presence, ok = numberValue(value)
		if !ok || math.IsNaN(presence) || math.IsInf(presence, 0) || presence < -12 || presence > 12 {
			return errors.New("Guitar amplifier presence must be a finite number from -12 to 12 dB.")
		}
	}
	toneGain := func(key string) (float64, error) {
		value, exists := p[key]
		if !exists {
			return 0, nil
		}
		gain, ok := numberValue(value)
		if !ok || math.IsNaN(gain) || math.IsInf(gain, 0) || gain < -12 || gain > 12 {
			return 0, errors.New("Guitar amplifier tone gains must be finite numbers from -12 to 12 dB.")
		}
		return gain, nil
	}
	bass, err := toneGain("bass")
	if err != nil {
		return err
	}
	middle, err := toneGain("middle")
	if err != nil {
		return err
	}
	treble, err := toneGain("treble")
	if err != nil {
		return err
	}
	midFrequency := 850.0
	if value, exists := p["midFrequency"]; exists {
		var ok bool
		midFrequency, ok = numberValue(value)
		if !ok || math.IsNaN(midFrequency) || math.IsInf(midFrequency, 0) || midFrequency < 400 || midFrequency > 2500 {
			return errors.New("Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz.")
		}
	}
	r := (character - .5) * 2
	preamp := fieldNumber(p, "preampCutoff", 0) * math.Pow(2, r*.55)
	if preamp > 0 {
		if err := highpass(buffer, preamp, sampleRate); err != nil {
			return err
		}
	}
	drive := math.Max(.1, fieldNumber(p, "drive", 1)) * math.Pow(2, r*1.5)
	bias := fieldNumber(p, "bias", 0)
	mix := clamp(fieldNumber(p, "mix", 1)+r*.15, 0, 1)
	clip := clamp(fieldNumber(p, "clip", 0)+r*.22, 0, 1)
	biasOffset := math.Tanh(bias * drive)
	clippedBias := clamp(bias*drive, -1, 1)
	for i, dry := range buffer {
		driven := (dry + bias) * drive
		distorted := (math.Tanh(driven)-biasOffset)*(1-clip) +
			(clamp(driven, -1, 1)-clippedBias)*clip
		buffer[i] = dry*(1-mix) + distorted*mix
	}
	cabinet := fieldNumber(p, "cabinetCutoff", 0) * math.Pow(2, r*.75)
	if cabinet > 0 {
		if err := lowpass(buffer, cabinet, sampleRate); err != nil {
			return err
		}
	}
	if bass != 0 {
		peakFilter(buffer, 120, .7, bass, sampleRate)
	}
	if middle != 0 {
		peakFilter(buffer, midFrequency, .8, middle, sampleRate)
	}
	if treble != 0 {
		peakFilter(buffer, 6000, .7, treble, sampleRate)
	}
	if presence != 0 {
		peakFilter(buffer, 3500, .8, presence, sampleRate)
	}
	return nil
}

func bandpassNoise(length int, centerFrequency, q float64, sampleRate int, kind string) []float64 {
	var buffer []float64
	switch kind {
	case "pink":
		buffer = pinkNoise(length)
	case "brown":
		buffer = brownNoise(length)
	default:
		buffer = make([]float64, length)
		for i := range buffer {
			buffer[i] = randomUnit()*2 - 1
		}
	}
	centerFrequency = clamp(centerFrequency, 1, float64(sampleRate)*.49)
	w := tau * centerFrequency / float64(sampleRate)
	alpha := math.Sin(w) / (2 * math.Max(.1, valueOr(q, 1)))
	a0 := 1 + alpha
	b0, b2 := alpha/a0, -alpha/a0
	a1, a2 := -2*math.Cos(w)/a0, (1-alpha)/a0
	x1, x2, y1, y2 := 0.0, 0.0, 0.0, 0.0
	for i, x := range buffer {
		y := b0*x + b2*x2 - a1*y1 - a2*y2
		x2, x1, y2, y1 = x1, x, y1, y
		buffer[i] = y
	}
	return buffer
}

func valueOr(value, fallback float64) float64 {
	if value == 0 {
		return fallback
	}
	return value
}

func fieldNumber(value any, key string, fallback float64) float64 {
	return numberOr(get(value, key), fallback)
}

func lowRegisterLayerGain(preset Object) (float64, error) {
	value, exists := preset["lowRegisterLayer"]
	if !exists || value == nil {
		return 0, nil
	}
	gain, ok := numberValue(value)
	if !ok || math.IsNaN(gain) || math.IsInf(gain, 0) || gain < 0 || gain > 1 {
		return 0, errors.New("Low-register layer gain must be a number from 0 to 1.")
	}
	return gain, nil
}

func lowRegisterLayerWeight(frequency float64) float64 {
	if frequency <= lowRegisterLayerStart {
		return 1
	}
	if frequency >= lowRegisterLayerEnd {
		return 0
	}
	position := math.Log2(frequency / lowRegisterLayerStart)
	return 1 - smoothstep(position)
}

func lowRegisterHarmonics(preset Object, fallback []float64, weight float64) ([]float64, error) {
	value, exists := preset["lowRegisterHarmonics"]
	if !exists || value == nil {
		return fallback, nil
	}
	values, ok := value.([]any)
	if !ok || len(values) == 0 {
		return nil, errors.New("Low-register harmonics must be a non-empty array of non-negative numbers.")
	}
	harmonics := make([]float64, len(values))
	for i, value := range values {
		amplitude, ok := numberValue(value)
		if !ok || math.IsNaN(amplitude) || math.IsInf(amplitude, 0) || amplitude < 0 {
			return nil, errors.New("Low-register harmonics must be a non-empty array of non-negative numbers.")
		}
		harmonics[i] = amplitude
	}
	if weight >= 1 {
		return harmonics, nil
	}
	length := maxInt(len(fallback), len(harmonics))
	blended := make([]float64, length)
	for i := range blended {
		base, tuned := 0.0, 0.0
		if i < len(fallback) {
			base = fallback[i]
		}
		if i < len(harmonics) {
			tuned = harmonics[i]
		}
		blended[i] = base*(1-weight) + tuned*weight
	}
	return blended, nil
}

func lowRegisterDecay(preset Object, fallback, weight float64) (float64, error) {
	value, exists := preset["lowRegisterDecay"]
	if !exists || value == nil {
		return fallback, nil
	}
	decay, ok := numberValue(value)
	if !ok || math.IsNaN(decay) || math.IsInf(decay, 0) || decay < 0 {
		return 0, errors.New("Low-register decay must be a finite non-negative number.")
	}
	return fallback*(1-weight) + decay*weight, nil
}

func fieldTrue(value any, key string) bool { return boolField(value, key) }

func smoothstep(value float64) float64 {
	value = clamp(value, 0, 1)
	return value * value * (3 - 2*value)
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func pcm16(samples []float64) []byte {
	out := make([]byte, 0, len(samples)*2)
	for _, sample := range samples {
		sample = clamp(sample, -1, 1)
		integer := int16(clamp(math.Floor(sample*32768+.5), -32768, 32767))
		word := uint16(integer)
		out = append(out, byte(word), byte(word>>8))
	}
	return out
}

func appendU8(out *[]byte, value uint32) { *out = append(*out, byte(value)) }

func appendU16(out *[]byte, value uint32) {
	appendU8(out, value)
	appendU8(out, value>>8)
}

func appendU32(out *[]byte, value uint64) {
	appendU8(out, uint32(value))
	appendU8(out, uint32(value>>8))
	appendU8(out, uint32(value>>16))
	appendU8(out, uint32(value>>24))
}

func appendFixed(out *[]byte, text string, size int) {
	for i := 0; i < size; i++ {
		if i >= len(text) {
			*out = append(*out, 0)
		} else if text[i] < 0x80 {
			*out = append(*out, text[i])
		} else {
			*out = append(*out, '?')
		}
	}
}

func EncodeResult(result GenerationResult) ([]byte, error) {
	return EncodePatch(result.Patch)
}

func EncodePatch(patch GeneratedPatch) ([]byte, error) {
	if len(patch.Samples) == 0 || len(patch.Samples) > 255 {
		return nil, errors.New("A GUS patch must contain between 1 and 255 samples per layer.")
	}
	layerSize := uint64(47)
	for _, sample := range patch.Samples {
		if len(sample.PCM) == 0 {
			return nil, errors.New("Patch PCM data must not be empty.")
		}
		if uint64(len(sample.PCM)) > (uint64(1<<32-1)-96)/2 {
			return nil, errors.New("Patch sample exceeds the GUS format size limit.")
		}
		for _, item := range []struct {
			value float64
			label string
		}{
			{sample.RootFrequency, "Root frequency"},
			{sample.LowFrequency, "Low frequency"},
			{sample.HighFrequency, "High frequency"},
			{sample.SampleRate, "Sample rate"},
		} {
			if err := checkedNumber(item.value, item.label, true, false); err != nil {
				return nil, err
			}
		}
		if sample.ScaleFrequency < 0 || sample.ScaleFrequency > 127 {
			return nil, errors.New("Scale frequency must be an integer MIDI pitch from 0 to 127.")
		}
		if sample.Loop && (sample.LoopEnd <= sample.LoopStart || sample.LoopEnd > len(sample.PCM)) {
			return nil, errors.New("Loop points must be increasing sample indices within the PCM data.")
		}
		layerSize += 96 + uint64(len(sample.PCM))*2
		rateField := math.RoundToEven(1e9 / sample.SampleRate)
		if sample.SampleRateHzInHeader {
			rateField = math.RoundToEven(sample.SampleRate)
		}
		if rateField < 0 || rateField > 65535 {
			return nil, errors.New("Sample rate does not fit the 16-bit GUS header field; use sampleRateHzInHeader for low-rate PCM.")
		}
	}
	if layerSize > uint64(1<<32-1)-63 {
		return nil, errors.New("GUS patch exceeds the format size limit.")
	}
	instrumentSize := uint32(63 + layerSize)
	dataSize := instrumentSize
	out := make([]byte, 0, 129+int(dataSize))
	appendFixed(&out, "GF1PATCH110", 12)
	appendFixed(&out, "ID#000002", 10)
	appendFixed(&out, "Generated by Go ProjectPatchGenerator", 60)
	appendU8(&out, 1)
	appendU8(&out, 1)
	appendU8(&out, 1)
	appendU16(&out, uint32(len(patch.Samples)))
	appendU16(&out, 100)
	appendU32(&out, uint64(dataSize))
	out = append(out, make([]byte, 36)...)
	appendU16(&out, 0)
	appendFixed(&out, patch.Name, 16)
	appendU32(&out, uint64(instrumentSize))
	appendU8(&out, 1)
	out = append(out, make([]byte, 40)...)
	appendU8(&out, 0)
	appendU8(&out, 0)
	appendU32(&out, layerSize)
	appendU8(&out, uint32(len(patch.Samples)))
	out = append(out, make([]byte, 40)...)

	for _, sample := range patch.Samples {
		sampleName := sample.Name
		if len(sampleName) > 7 {
			sampleName = sampleName[:7]
		}
		appendFixed(&out, sampleName, 7)
		appendU8(&out, 0)
		appendU32(&out, uint64(len(sample.PCM))*2)
		loopStart, loopEnd := uint32(0), uint32(0)
		if sample.Loop {
			loopStart, loopEnd = uint32(sample.LoopStart*2), uint32(sample.LoopEnd*2)
		}
		appendU32(&out, uint64(loopStart))
		appendU32(&out, uint64(loopEnd))
		rateField := uint32(math.RoundToEven(1e9 / sample.SampleRate))
		if sample.SampleRateHzInHeader {
			rateField = uint32(math.RoundToEven(sample.SampleRate))
		}
		appendU16(&out, rateField)
		appendU32(&out, uint64(math.RoundToEven(sample.LowFrequency)))
		appendU32(&out, uint64(math.RoundToEven(sample.HighFrequency)))
		appendU32(&out, uint64(math.RoundToEven(sample.RootFrequency)))
		appendU16(&out, 0)
		appendU8(&out, 7)
		rates, offsets := sample.EnvelopeRates, sample.EnvelopeOffsets
		if !sample.Loop {
			rates = [6]uint8{}
			offsets = [6]uint8{255, 255, 255, 0, 0, 0}
		}
		for _, value := range rates {
			appendU8(&out, uint32(value))
		}
		for _, value := range offsets {
			appendU8(&out, uint32(value))
		}
		for _, value := range sample.Tremolo {
			appendU8(&out, uint32(value))
		}
		out = append(out, 0, 0, 0)
		mode := byte(0x01)
		if sample.Loop {
			mode |= 0x04 | 0x40
			if sample.SustainLoop {
				mode |= 0x20
			}
		}
		appendU8(&out, uint32(mode))
		appendU16(&out, uint32(sample.ScaleFrequency))
		appendU16(&out, 1024)
		out = append(out, make([]byte, 36)...)
		out = append(out, pcm16(sample.PCM)...)
	}
	if len(out) != 129+int(dataSize) {
		return nil, errors.New("Internal GUS patch size calculation failed.")
	}
	return out, nil
}

type toneState struct {
	config   map[string]any
	phase    float64
	modPhase float64
}

type membraneMode struct {
	fStart, fEnd, pitchDecay, amp, decay, phase float64
}

type metallicMode struct {
	frequency, phase, amp, decay float64
}

type noiseLayer struct {
	config map[string]any
	buffer []float64
}

type burstBand struct {
	buffer []float64
	amp    float64
}

func buildNoise(config map[string]any, count, sampleRate int) []float64 {
	kind := stringValue(get(config, "type"), "white")
	bandpass, _ := get(config, "bandpass").(map[string]any)
	if truthy(bandpass) {
		return bandpassNoise(count, fieldNumber(bandpass, "center", 0),
			fieldNumber(bandpass, "qualityFactor", 1), sampleRate, kind)
	}
	switch kind {
	case "pink":
		return pinkNoise(count)
	case "brown":
		return brownNoise(count)
	default:
		out := make([]float64, count)
		for i := range out {
			out[i] = randomUnit()*2 - 1
		}
		return out
	}
}

func (r RenderedSample) RenderedLength() int { return len(r.PCM) }

func RenderDrum(preset Object, sampleRate int) (RenderedSample, error) {
	if preset == nil {
		return RenderedSample{}, errors.New("Drum preset must be an object.")
	}
	if sampleRate <= 0 {
		return RenderedSample{}, errors.New("Sample rate must be positive.")
	}
	attackSeconds := 0.0
	if envelopeValue := get(preset, "envelope"); envelopeValue != nil {
		envelope, ok := envelopeValue.(Object)
		if !ok {
			return RenderedSample{}, errors.New("Drum envelope must be an object.")
		}
		if value, exists := envelope["attack"]; exists {
			attackSeconds, ok = numberValue(value)
			if !ok || math.IsNaN(attackSeconds) || math.IsInf(attackSeconds, 0) || attackSeconds < 0 {
				return RenderedSample{}, errors.New("Drum envelope attack must be a finite non-negative number.")
			}
		}
	}
	onsetDelay := 0.0
	if value, exists := preset["onsetDelay"]; exists {
		var ok bool
		onsetDelay, ok = numberValue(value)
		if !ok || math.IsNaN(onsetDelay) || math.IsInf(onsetDelay, 0) || onsetDelay < 0 {
			return RenderedSample{}, errors.New("Drum onset delay must be a finite non-negative number.")
		}
	}
	duration := fieldNumber(preset, "duration", .5)
	if duration == 0 {
		duration = .5
	}
	length, err := roundedSize(float64(sampleRate) * duration)
	if err != nil || length == 0 || length > 20_000_000 {
		return RenderedSample{}, errors.New("Rendered sample length is invalid or too large.")
	}
	onsetDelaySamples, err := roundedSize(math.Floor(float64(sampleRate)*onsetDelay + .5))
	if err != nil || onsetDelaySamples > 20_000_000-length {
		return RenderedSample{}, errors.New("Rendered sample length is invalid or too large.")
	}
	renderedLength := length + onsetDelaySamples
	output := make([]float64, length)

	tones := make([]toneState, 0)
	for _, value := range array(get(preset, "tones")) {
		tones = append(tones, toneState{config: object(value)})
	}
	var membrane []membraneMode
	membraneConfig := get(preset, "membrane")
	if truthy(membraneConfig) {
		base := fieldNumber(membraneConfig, "frequency", 200)
		pitchDecay := valueOr(fieldNumber(membraneConfig, "pitchDecay", .05), .05)
		decay := valueOr(fieldNumber(membraneConfig, "decay", .4), .4)
		ratios := [...]float64{1, 1.593, 2.136, 2.295, 2.653, 2.917, 3.156}
		amps := [...]float64{1, .55, .3, .2, .13, .08, .05}
		decays := [...]float64{1, .75, .55, .45, .35, .28, .22}
		modes := array(get(membraneConfig, "modes"))
		if len(modes) > 0 {
			for _, value := range modes {
				mode := object(value)
				startRatio := valueOr(fieldNumber(mode, "startRatio", 1.2), 1.2)
				membrane = append(membrane, membraneMode{
					fStart:     base * fieldNumber(mode, "ratio", 0) * startRatio,
					fEnd:       base * fieldNumber(mode, "ratio", 0),
					pitchDecay: pitchDecay, amp: fieldNumber(mode, "amplitude", 0),
					decay: decay * fieldNumber(mode, "decay", 1),
				})
			}
		} else {
			for i, ratio := range ratios {
				membrane = append(membrane, membraneMode{fStart: base * ratio * 1.2,
					fEnd: base * ratio, pitchDecay: pitchDecay, amp: amps[i], decay: decay * decays[i]})
			}
		}
	}

	var metallic []metallicMode
	metallicConfig := get(preset, "metallic")
	if truthy(metallicConfig) {
		base := fieldNumber(metallicConfig, "baseFreq", 400)
		decay := fieldNumber(metallicConfig, "decay", .3)
		amp := fieldNumber(metallicConfig, "amplitude", .5)
		randomPhase := fieldTrue(metallicConfig, "randomPhase")
		ratios := numericArray(get(metallicConfig, "partials"), []float64{1, 1.34, 1.71, 2.04, 2.42, 2.83, 3.17, 3.62, 4.15, 4.68})
		modes := array(get(metallicConfig, "modes"))
		if len(modes) > 0 {
			for _, value := range modes {
				mode := object(value)
				phase := 0.0
				if randomPhase {
					phase = randomUnit()
				}
				metallic = append(metallic, metallicMode{frequency: base * fieldNumber(mode, "ratio", 0),
					phase: phase, amp: fieldNumber(mode, "amplitude", 0), decay: fieldNumber(mode, "decay", 0)})
			}
		} else {
			for i, ratio := range ratios {
				phase := 0.0
				if randomPhase {
					phase = randomUnit()
				}
				metallic = append(metallic, metallicMode{frequency: base * ratio, phase: phase,
					amp: amp / (1 + float64(i)*.35), decay: decay / (1 + float64(i)*.25)})
			}
		}
	}

	var impacts []noiseLayer
	if values, ok := get(preset, "impacts").([]any); ok {
		for _, value := range values {
			config := object(value)
			impacts = append(impacts, noiseLayer{config: config, buffer: buildNoise(config, length, sampleRate)})
		}
	} else if truthy(get(preset, "impact")) {
		config := object(get(preset, "impact"))
		impacts = append(impacts, noiseLayer{config: config, buffer: buildNoise(config, length, sampleRate)})
	}
	var noise *noiseLayer
	if truthy(get(preset, "noise")) {
		config := object(get(preset, "noise"))
		noise = &noiseLayer{config: config, buffer: buildNoise(config, length, sampleRate)}
	}
	var noiseLayers []noiseLayer
	for _, value := range array(get(preset, "noiseLayers")) {
		config := object(value)
		noiseLayers = append(noiseLayers, noiseLayer{config: config, buffer: buildNoise(config, length, sampleRate)})
	}

	var bursts []float64
	burstConfig := object(get(preset, "noiseBursts"))
	if truthy(burstConfig) {
		bursts = make([]float64, length)
		bands, ok := get(burstConfig, "bands").([]any)
		if !ok {
			bands = []any{
				Object{"center": 900.0, "qualityFactor": .7, "amplitude": .31},
				Object{"center": 1800.0, "qualityFactor": .75, "amplitude": .69},
				Object{"center": 3400.0, "qualityFactor": .8, "amplitude": .60},
				Object{"center": 6500.0, "qualityFactor": .7, "amplitude": .24},
			}
		}
		banks := make([]burstBand, 0, len(bands))
		burstLength, _ := roundedSize(float64(sampleRate) * .08)
		burstLength = maxInt(256, burstLength)
		for _, value := range bands {
			band := object(value)
			buffer := bandpassNoise(burstLength, fieldNumber(band, "center", 0),
				fieldNumber(band, "qualityFactor", .7), sampleRate, "white")
			rms := 0.0
			for _, x := range buffer {
				rms += x * x
			}
			rms = math.Sqrt(rms / math.Max(1, float64(len(buffer))))
			if rms > 0 {
				for i := range buffer {
					buffer[i] /= rms
				}
			}
			banks = append(banks, burstBand{buffer: buffer, amp: fieldNumber(band, "amplitude", 0)})
		}
		var addClap func(int, float64)
		addClap = func(start int, intensity float64) {
			fd, rd := .004+randomUnit()*.009, .018+randomUnit()*.045
			size, _ := roundedSize(float64(sampleRate) * (.008 + randomUnit()*.045))
			attack, _ := roundedSize(float64(sampleRate) * (.0004 + randomUnit()*.0012))
			attack = maxInt(1, attack)
			offsets := make([]int, len(banks))
			for i, bank := range banks {
				if len(bank.buffer) > 0 {
					offsets[i] = int(randomUnit()*float64(len(bank.buffer))) % len(bank.buffer)
				}
			}
			for j := 0; j < size && start+j < length; j++ {
				t := float64(j) / float64(sampleRate)
				envelope := math.Min(1, float64(j)/float64(attack)) *
					(.72*math.Exp(-t/fd) + .28*math.Exp(-t/rd))
				mixed := 0.0
				for k, bank := range banks {
					if len(bank.buffer) > 0 {
						mixed += bank.buffer[(offsets[k]+j)%len(bank.buffer)] * bank.amp
					}
				}
				bursts[start+j] += mixed * envelope * intensity
			}
		}
		density := math.Max(1, fieldNumber(burstConfig, "density", 155))
		time := randomUnit() * .012
		for time < float64(length)/float64(sampleRate) {
			start, _ := roundedSize(time * float64(sampleRate))
			intensity := .35 + randomUnit()*.9
			addClap(start, intensity)
			if randomUnit() < .24 {
				offset, _ := roundedSize(float64(sampleRate) * (.006 + randomUnit()*.018))
				addClap(start+offset, intensity*(.18+randomUnit()*.3))
			}
			time += -math.Log(math.Max(1e-6, randomUnit())) / density
		}
		normalize(bursts, fieldNumber(burstConfig, "peak", .95))
	}

	tonesAt := func(time float64) float64 {
		total := 0.0
		for i := range tones {
			tone := &tones[i]
			delay := math.Max(0, fieldNumber(tone.config, "delay", 0))
			elapsed := time - delay
			if elapsed < 0 {
				continue
			}
			var frequency float64
			if _, isNumber := numberValue(get(tone.config, "peakFrequency")); isNumber {
				rise := math.Max(.001, fieldNumber(tone.config, "riseTime", .1))
				fall := math.Max(.001, fieldNumber(tone.config, "fallTime", .03))
				if elapsed < rise {
					progress := elapsed / rise
					eased := progress * progress * (3 - 2*progress)
					frequency = fieldNumber(tone.config, "startFrequency", 0) +
						(fieldNumber(tone.config, "peakFrequency", 0)-fieldNumber(tone.config, "startFrequency", 0))*eased
				} else {
					progress := math.Min(1, (elapsed-rise)/fall)
					frequency = fieldNumber(tone.config, "peakFrequency", 0) +
						(fieldNumber(tone.config, "endFrequency", 0)-fieldNumber(tone.config, "peakFrequency", 0))*progress*progress
				}
			} else {
				pitchDecay := valueOr(fieldNumber(tone.config, "pitchDecay", .02), .02)
				frequency = fieldNumber(tone.config, "endFrequency", 0) +
					(fieldNumber(tone.config, "startFrequency", 0)-fieldNumber(tone.config, "endFrequency", 0))*math.Exp(-elapsed/pitchDecay)
			}
			tone.phase = math.Mod(tone.phase+frequency/float64(sampleRate), 1)
			value := math.Sin(tau * tone.phase)
			fm := get(tone.config, "frequencyModulation")
			if truthy(fm) {
				tone.modPhase = math.Mod(tone.modPhase+frequency*fieldNumber(fm, "ratio", 0)/float64(sampleRate), 1)
				value = math.Sin(tau*tone.phase + math.Sin(tau*tone.modPhase)*fieldNumber(fm, "index", 0))
			}
			amp := valueOr(fieldNumber(tone.config, "amplitude", 1), 1)
			decay := valueOr(fieldNumber(tone.config, "decay", .3), .3)
			total += value * amp * math.Exp(-elapsed/decay)
		}
		return total
	}

	noiseAt := func(time float64, layer noiseLayer) float64 {
		amp := fieldNumber(layer.config, "amplitude", 0)
		if amp == 0 || len(layer.buffer) == 0 {
			return 0
		}
		index := minInt(len(layer.buffer)-1, int(math.Floor(time*float64(sampleRate))))
		attackTime := fieldNumber(layer.config, "attack", 0)
		attackProgress := 1.0
		if attackTime > 0 {
			attackProgress = math.Min(1, time/attackTime)
		}
		decay := valueOr(fieldNumber(layer.config, "decay", .1), .1)
		return layer.buffer[index] * amp * smoothstep(attackProgress) * math.Exp(-time/decay)
	}
	membraneAt := func(time float64) float64 {
		total := 0.0
		for i := range membrane {
			mode := &membrane[i]
			frequency := mode.fEnd + (mode.fStart-mode.fEnd)*math.Exp(-time/valueOr(mode.pitchDecay, .05))
			mode.phase = math.Mod(mode.phase+frequency/float64(sampleRate), 1)
			total += math.Sin(tau*mode.phase) * mode.amp * math.Exp(-time/mode.decay)
		}
		return total
	}
	metallicAt := func(time float64) float64 {
		total := 0.0
		for i := range metallic {
			mode := &metallic[i]
			mode.phase = math.Mod(mode.phase+mode.frequency/float64(sampleRate), 1)
			total += math.Sin(tau*mode.phase) * mode.amp * math.Exp(-time/mode.decay)
		}
		return total
	}
	impactAt := func(time float64, layer noiseLayer) float64 {
		elapsed := time - fieldNumber(layer.config, "delay", 0)
		duration := valueOr(fieldNumber(layer.config, "duration", .06), .06)
		if elapsed < 0 || elapsed >= duration || len(layer.buffer) == 0 {
			return 0
		}
		index := minInt(len(layer.buffer)-1, int(math.Floor(elapsed*float64(sampleRate))))
		amp := valueOr(fieldNumber(layer.config, "amplitude", 1), 1)
		decay := valueOr(fieldNumber(layer.config, "decay", .015), .015)
		return layer.buffer[index] * amp * math.Exp(-elapsed/decay)
	}
	burstTimes := array(get(preset, "bursts"))
	click := get(preset, "click")
	for i := range output {
		time := float64(i) / float64(sampleRate)
		sample := tonesAt(time)
		if len(bursts) > 0 {
			sample += bursts[i]
		}
		sample += membraneAt(time) + metallicAt(time)
		for _, impact := range impacts {
			sample += impactAt(time, impact)
		}
		if noise != nil {
			sample += noiseAt(time, *noise)
		}
		for _, layer := range noiseLayers {
			sample += noiseAt(time, layer)
		}
		if truthy(click) {
			clickDuration := fieldNumber(click, "duration", 0)
			if clickDuration > 0 && time < clickDuration {
				sample += (randomUnit()*2 - 1) * fieldNumber(click, "amplitude", 0) * (1 - time/clickDuration)
			}
		}
		for _, value := range burstTimes {
			start, ok := numberValue(value)
			if ok && start <= time && time < start+.012 {
				sample = sample*.2 + (randomUnit()*2-1)*(1-(time-start)/.012)*.95
			}
		}
		if attackSeconds > 0 && time < attackSeconds {
			sample *= 1 - math.Exp(-time/math.Max(attackSeconds/3, .001))
		}
		output[i] = sample
	}

	if cutoff := fieldNumber(preset, "highpass", 0); cutoff > 0 {
		if err := highpass(output, cutoff, sampleRate); err != nil {
			return RenderedSample{}, err
		}
	}
	if cutoff := fieldNumber(preset, "lowpass", 0); cutoff > 0 {
		if err := lowpass(output, cutoff, sampleRate); err != nil {
			return RenderedSample{}, err
		}
	}
	if value, exists := preset["graphicEqualizer"]; exists && value != nil {
		if err := applyGraphicEqualizer(output, value, sampleRate); err != nil {
			return RenderedSample{}, err
		}
	}
	fadeIn(output, minInt(64, int(math.Floor(float64(length)*.01))))
	fadeLength := minInt(96, int(math.Floor(float64(length)*.05)))
	if duration, ok := numberValue(get(preset, "fadeOut")); ok && duration > 0 {
		fadeLength, _ = roundedSize(float64(sampleRate) * duration)
	}
	fadeOut(output, minInt(length, fadeLength))
	normalize(output, .9)
	if onsetDelaySamples > 0 {
		delayed := make([]float64, renderedLength)
		copy(delayed[onsetDelaySamples:], output)
		output = delayed
	}
	return RenderedSample{PCM: output, Length: renderedLength, SampleRate: sampleRate}, nil
}

func numericArray(value any, fallback []float64) []float64 {
	items, ok := value.([]any)
	if !ok {
		return append([]float64(nil), fallback...)
	}
	out := make([]float64, 0, len(items))
	for _, item := range items {
		out = append(out, numberOr(item, 0))
	}
	return out
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func EstimateMelodicLength(preset, overrides Object) (int, error) {
	sampleRate := int(fieldNumber(overrides, "sampleRate", fieldNumber(preset, "sampleRate", 22050)))
	if sampleRate <= 0 {
		return 0, errors.New("Sample rate must be positive.")
	}
	if stringValue(get(preset, "renderMode"), "") == "drum" {
		duration := fieldNumber(overrides, "duration", fieldNumber(preset, "duration", .5))
		if duration == 0 {
			duration = .5
		}
		length, err := roundedSize(float64(sampleRate) * duration)
		if err != nil {
			return 0, err
		}
		if !fieldTrue(preset, "loop") {
			return length, nil
		}
		if length == 0 {
			return 0, errors.New("Rendered sample length is invalid or too large.")
		}
		start, _ := roundedSize(math.Max(0, fieldNumber(preset, "loopStartSeconds", 0)) * float64(sampleRate))
		start = minInt(length-1, start)
		end, _ := roundedSize(fieldNumber(preset, "loopEndSeconds", duration) * float64(sampleRate))
		end = maxInt(start+1, minInt(length, end))
		cross, _ := roundedSize(fieldNumber(preset, "loopCrossfadeSeconds", 0) * float64(sampleRate))
		cross = minInt(cross, (end-start)/4)
		if cross > 1 {
			return length - cross, nil
		}
		return length, nil
	}
	if truthy(get(preset, "loop")) && !fieldTrue(overrides, "forceNoLoop") {
		target := fieldNumber(overrides, "frequency", fieldNumber(preset, "frequency", 441))
		if target <= 0 {
			return 0, errors.New("Loop frequency must be positive.")
		}
		cycleSamples := 0
		if v, ok := numberValue(get(preset, "cycleSamples")); ok {
			cycleSamples, _ = roundedSize(v)
		} else {
			cycleSamples, _ = roundedSize(float64(sampleRate) / target)
			cycleSamples = maxInt(2, cycleSamples)
		}
		natural := float64(sampleRate) / float64(cycleSamples)
		explicit := hasKey(preset, "loopStartSeconds") || hasKey(preset, "loopEndSeconds")
		start, end := 0.0, 0.0
		if explicit {
			var startOK, endOK bool
			start, startOK = numberValue(get(preset, "loopStartSeconds"))
			end, endOK = numberValue(get(preset, "loopEndSeconds"))
			if !startOK || !endOK || start < 0 || end <= start {
				return 0, errors.New("Loop start and end times must be valid, increasing seconds values.")
			}
		}
		startCycles := 0
		if explicit {
			startCycles, _ = roundedSize(start * natural)
		} else {
			startCycles, _ = roundedSize(fieldNumber(preset, "loopSkip", 3))
		}
		cycles := 0
		if explicit {
			cycles, _ = roundedSize(end * natural)
			cycles = maxInt(startCycles+1, cycles)
		} else {
			cycles, _ = roundedSize(fieldNumber(preset, "cycles", 12))
		}
		layerGain, err := lowRegisterLayerGain(preset)
		if err != nil {
			return 0, err
		}
		if layerGain > 0 && lowRegisterLayerWeight(natural) > 0 {
			startCycles -= startCycles % 2
			cycles += cycles % 2
			cycles = maxInt(startCycles+2, cycles)
		}
		release := fieldNumber(get(preset, "envelope"), "release", .3)
		tail := 0
		if v, ok := numberValue(get(preset, "tailCycles")); ok {
			tail, _ = roundedSize(v)
		} else {
			tail, _ = roundedSize(target * valueOr(release, .3))
			tail = maxInt(4, tail)
		}
		return cycleSamples * (cycles + tail), nil
	}
	if length, ok := numberValue(get(preset, "length")); ok && length != 0 {
		return roundedSize(length * float64(sampleRate) / 22050)
	}
	duration := fieldNumber(overrides, "duration", .25)
	if duration == 0 {
		duration = .25
	}
	return roundedSize(float64(sampleRate) * duration)
}

func RenderMelodic(preset, overrides Object) (RenderedSample, error) {
	if preset == nil {
		return RenderedSample{}, errors.New("Melodic preset must be an object.")
	}
	sampleRate := int(fieldNumber(overrides, "sampleRate", fieldNumber(preset, "sampleRate", 22050)))
	if sampleRate <= 0 {
		return RenderedSample{}, errors.New("Sample rate must be positive.")
	}
	isLoop := truthy(get(preset, "loop")) && !fieldTrue(overrides, "forceNoLoop")

	if stringValue(get(preset, "renderMode"), "") == "drum" {
		reference := fieldNumber(preset, "frequency", 0)
		if reference <= 0 {
			tones := array(get(preset, "tones"))
			if len(tones) > 0 {
				reference = fieldNumber(tones[0], "endFrequency", 0)
			}
		}
		frequency := fieldNumber(overrides, "frequency", reference)
		if reference <= 0 || frequency <= 0 {
			return RenderedSample{}, errors.New("One-shot melodic presets require a positive reference frequency.")
		}
		scale := frequency / reference
		if fieldTrue(preset, "pitchInvariant") {
			scale = 1
		}
		drumPreset := cloneObject(preset)
		drumPreset["duration"] = fieldNumber(overrides, "duration", fieldNumber(preset, "duration", .5))
		tones := make([]any, 0, len(array(get(preset, "tones"))))
		for _, value := range array(get(preset, "tones")) {
			tone := cloneObject(object(value))
			tone["startFrequency"] = fieldNumber(value, "startFrequency", 0) * scale
			tone["endFrequency"] = fieldNumber(value, "endFrequency", 0) * scale
			if peak, ok := numberValue(get(value, "peakFrequency")); ok {
				tone["peakFrequency"] = peak * scale
			}
			tones = append(tones, tone)
		}
		drumPreset["tones"] = tones
		if sourceNoise, ok := get(preset, "noise").(map[string]any); ok {
			if sourceBand, ok := get(sourceNoise, "bandpass").(map[string]any); ok {
				noise := cloneObject(sourceNoise)
				band := cloneObject(sourceBand)
				band["center"] = fieldNumber(sourceBand, "center", 0) * scale
				noise["bandpass"] = band
				drumPreset["noise"] = noise
			}
		}
		for _, key := range []string{"highpass", "lowpass"} {
			if n, ok := numberValue(get(preset, key)); ok {
				drumPreset[key] = n * scale
			}
		}
		rendered, err := RenderDrum(drumPreset, sampleRate)
		if err != nil {
			return RenderedSample{}, err
		}
		loop := fieldTrue(preset, "loop")
		pcm := rendered.PCM
		loopStart, loopEnd := 0, rendered.Length
		if loop {
			loopStart, _ = roundedSize(math.Max(0, fieldNumber(preset, "loopStartSeconds", 0)) * float64(sampleRate))
			loopStart = minInt(rendered.Length-1, loopStart)
			loopEnd, _ = roundedSize(fieldNumber(preset, "loopEndSeconds",
				fieldNumber(preset, "duration", .5)) * float64(sampleRate))
			loopEnd = maxInt(loopStart+1, minInt(rendered.Length, loopEnd))
			cross, _ := roundedSize(fieldNumber(preset, "loopCrossfadeSeconds", 0) * float64(sampleRate))
			cross = minInt(cross, (loopEnd-loopStart)/4)
			if cross > 1 {
				loopPCM := make([]float64, loopEnd-loopStart-cross)
				for i := 0; i < cross; i++ {
					mix := float64(i) / float64(cross-1)
					tail := rendered.PCM[loopEnd-cross+i]
					head := rendered.PCM[loopStart+i]
					loopPCM[i] = tail*(1-mix) + head*mix
				}
				for i := loopStart + cross; i < loopEnd-cross; i++ {
					loopPCM[i-loopStart] = rendered.PCM[i]
				}
				joined := make([]float64, 0, loopStart+len(loopPCM)+rendered.Length-loopEnd)
				joined = append(joined, rendered.PCM[:loopStart]...)
				joined = append(joined, loopPCM...)
				joined = append(joined, rendered.PCM[loopEnd:]...)
				pcm = joined
				loopEnd = loopStart + len(loopPCM)
			}
		}
		return RenderedSample{PCM: pcm, Length: len(pcm), Loop: loop, LoopStart: loopStart,
			LoopEnd: loopEnd, SampleRate: sampleRate, NaturalFrequency: frequency}, nil
	}

	env := get(preset, "envelope")
	if !hasKey(preset, "envelope") {
		env = Object{"attack": .005, "decay": .5, "sustain": 0.0, "release": .3}
	}
	base, natural := 0.0, 0.0
	cycleSamples, loopStart, loopEnd, length := 50, 0, 0, 0
	if isLoop {
		target := fieldNumber(overrides, "frequency", fieldNumber(preset, "frequency", 441))
		if target == 0 {
			target = 441
		}
		if value, ok := numberValue(get(preset, "cycleSamples")); ok {
			cycleSamples, _ = roundedSize(value)
		} else {
			cycleSamples, _ = roundedSize(float64(sampleRate) / target)
			cycleSamples = maxInt(2, cycleSamples)
		}
		natural = float64(sampleRate) / float64(cycleSamples)
		explicitTiming := hasKey(preset, "loopStartSeconds") || hasKey(preset, "loopEndSeconds")
		if explicitTiming && (!isNumber(get(preset, "loopStartSeconds")) ||
			!isNumber(get(preset, "loopEndSeconds")) ||
			fieldNumber(preset, "loopStartSeconds", 0) < 0 ||
			fieldNumber(preset, "loopEndSeconds", 0) <= fieldNumber(preset, "loopStartSeconds", 0)) {
			return RenderedSample{}, errors.New("Loop start and end times must be valid, increasing seconds values.")
		}
		startCycles := 0
		cycles := 0
		if explicitTiming {
			startCycles, _ = roundedSize(fieldNumber(preset, "loopStartSeconds", 0) * natural)
			cycles, _ = roundedSize(fieldNumber(preset, "loopEndSeconds", 0) * natural)
			cycles = maxInt(startCycles+1, cycles)
		} else {
			startCycles, _ = roundedSize(fieldNumber(preset, "loopSkip", 3))
			cycles, _ = roundedSize(fieldNumber(preset, "cycles", 12))
		}
		layerGain, err := lowRegisterLayerGain(preset)
		if err != nil {
			return RenderedSample{}, err
		}
		if layerGain > 0 && lowRegisterLayerWeight(natural) > 0 {
			startCycles -= startCycles % 2
			cycles += cycles % 2
			cycles = maxInt(startCycles+2, cycles)
		}
		release := fieldNumber(env, "release", .3)
		tailCycles := 0
		if value, ok := numberValue(get(preset, "tailCycles")); ok {
			tailCycles, _ = roundedSize(value)
		} else {
			tailCycles, _ = roundedSize(target * valueOr(release, .3))
			tailCycles = maxInt(4, tailCycles)
		}
		loopStart, loopEnd = startCycles*cycleSamples, cycles*cycleSamples
		length = loopEnd + tailCycles*cycleSamples
		base = natural
	} else {
		if value, ok := numberValue(get(preset, "length")); ok && value != 0 {
			length, _ = roundedSize(value * float64(sampleRate) / 22050)
		} else {
			duration := fieldNumber(overrides, "duration", .25)
			if duration == 0 {
				duration = .25
			}
			length, _ = roundedSize(float64(sampleRate) * duration)
		}
		base = fieldNumber(overrides, "frequency", fieldNumber(preset, "frequency", 441))
		if base == 0 {
			base = 441
		}
		natural = base
	}
	if length == 0 || length > 20_000_000 {
		return RenderedSample{}, errors.New("Rendered sample length is invalid or too large.")
	}

	vibrato := get(preset, "vibrato")
	if isLoop {
		vibrato = nil
	}
	detunes := []float64{0}
	if !isLoop {
		detunes = numericArray(get(preset, "detune"), []float64{0})
	}
	if len(detunes) == 0 {
		return RenderedSample{}, errors.New("Detune must define at least one voice.")
	}
	noiseAmount := fieldNumber(preset, "noise", 0)
	fm := get(preset, "frequencyModulation")
	useFM := truthy(fm)
	if useFM && isLoop {
		ratio, ok := numberValue(get(fm, "ratio"))
		useFM = ok && math.Trunc(ratio) == ratio
	}
	lowLayerGain, layerErr := lowRegisterLayerGain(preset)
	if layerErr != nil {
		return RenderedSample{}, layerErr
	}
	layerWeight := lowRegisterLayerWeight(natural)
	envelopeDecay, decayErr := lowRegisterDecay(preset, fieldNumber(env, "decay", .5), layerWeight)
	if decayErr != nil {
		return RenderedSample{}, decayErr
	}
	lowLayerGain *= layerWeight
	lowLayerActive := lowLayerGain > 0
	baseHarmonics := numericArray(get(preset, "harmonics"), []float64{1})
	harmonics := baseHarmonics
	if layerWeight > 0 {
		harmonics, layerErr = lowRegisterHarmonics(preset, baseHarmonics, layerWeight)
		if layerErr != nil {
			return RenderedSample{}, layerErr
		}
	}
	inharmonicity := fieldNumber(preset, "inharmonicity", 0)
	if isLoop {
		inharmonicity = 0
	}
	detuneRatios := make([]float64, len(detunes))
	for i, cents := range detunes {
		detuneRatios[i] = math.Pow(2, cents/1200)
	}
	phases := make([]float64, len(harmonics))
	if !isLoop {
		if values, ok := get(preset, "phases").([]any); ok {
			for i := 0; i < minInt(len(phases), len(values)); i++ {
				phases[i] = math.Mod(numberOr(values[i], 0), 1)
			}
		}
	}
	voicePhases := make([][]float64, len(detuneRatios))
	layerPhases := make([][]float64, len(detuneRatios))
	modPhases := make([]float64, len(detuneRatios))
	for i := range voicePhases {
		voicePhases[i] = append([]float64(nil), phases...)
		if lowLayerActive {
			layerPhases[i] = make([]float64, len(harmonics))
		}
	}
	output := make([]float64, length)

	noiseLoopLength := cycleSamples
	if isLoop && fieldTrue(preset, "loopNoise") {
		noiseLoopLength = maxInt(2, loopEnd-loopStart)
	}
	var noiseBuffer []float64
	if isLoop && noiseAmount != 0 && !fieldTrue(preset, "noiseOnly") {
		noiseBuffer = pinkNoise(noiseLoopLength)
		normalize(noiseBuffer, 1)
	}
	lowNoiseAmount := 0.0
	if isLoop && fieldTrue(preset, "noiseOnly") {
		lowNoiseAmount = fieldNumber(preset, "lowNoise", 0)
	}
	var lowNoiseBuffer []float64
	if lowNoiseAmount > 0 {
		lowNoiseBuffer = brownNoise(cycleSamples)
		normalize(lowNoiseBuffer, 1)
	}
	loopFadeInEnabled := true
	if value, ok := get(preset, "loopFadeIn").(bool); ok && !value {
		loopFadeInEnabled = false
	}
	fade := 0
	if isLoop && loopFadeInEnabled {
		fade = cycleSamples
	}
	loopAttack := 0
	attackSeconds := fieldNumber(preset, "loopAttack", 0)
	if isLoop && loopFadeInEnabled && attackSeconds > 0 {
		loopAttack, _ = roundedSize(float64(sampleRate) * attackSeconds)
		loopAttack = minInt(loopStart, maxInt(1, loopAttack))
	}
	pluckPosition := 0.0
	hasPluckPosition := false
	if value, ok := numberValue(get(preset, "pluckPosition")); ok {
		pluckPosition, hasPluckPosition = clamp(value, .01, .49), true
	}

	for i := 0; i < length; i++ {
		time := float64(i) / float64(sampleRate)
		pitchScoop := get(preset, "pitchScoop")
		if isLoop {
			pitchScoop = nil
		}
		scoopTime := fieldNumber(pitchScoop, "time", .03)
		scoopDepth := fieldNumber(pitchScoop, "depth", .05)
		scoop := 0.0
		if !isLoop && truthy(pitchScoop) && time < scoopTime*4 {
			scoop = scoopDepth * math.Exp(-time/scoopTime)
		}
		vibratoOnset := fieldNumber(preset, "vibratoOnset", .12)
		vibratoValue := 0.0
		if !isLoop && truthy(vibrato) {
			vibratoValue = fieldNumber(vibrato, "depth", 0) *
				math.Min(1, time/math.Max(.001, vibratoOnset)) *
				math.Sin(tau*fieldNumber(vibrato, "rate", 0)*time)
		}
		sample := 0.0
		for voice := range detuneRatios {
			frequency := base * detuneRatios[voice] * (1 + vibratoValue) * (1 + scoop)
			if useFM {
				modPhases[voice] = math.Mod(modPhases[voice]+frequency*fieldNumber(fm, "ratio", 0)/float64(sampleRate), 1)
				voicePhases[voice][0] = math.Mod(voicePhases[voice][0]+frequency/float64(sampleRate), 1)
				sample += math.Sin(tau*voicePhases[voice][0] +
					math.Sin(tau*modPhases[voice])*fieldNumber(fm, "index", 0))
			} else {
				for k, harmonic := range harmonics {
					if harmonic == 0 {
						continue
					}
					order := float64(k + 1)
					stretch := order
					if inharmonicity > 0 {
						stretch = order * math.Sqrt(1+inharmonicity*order*order)
					}
					partialFrequency := frequency * stretch
					voicePhases[voice][k] = math.Mod(
						voicePhases[voice][k]+partialFrequency/float64(sampleRate), 1)
					if fieldTrue(preset, "antiAlias") && partialFrequency >= float64(sampleRate)*.49 {
						continue
					}
					amplitude := harmonic
					if hasPluckPosition {
						amplitude *= math.Abs(math.Sin(math.Pi*order*pluckPosition)) /
							math.Max(.01, math.Abs(math.Sin(math.Pi*pluckPosition)))
					}
					if decays := array(get(preset, "partialDecay")); k < len(decays) {
						decay := numberOr(decays[k], 1)
						if decay == 0 {
							decay = 1
						}
						amplitude *= math.Exp(-time / decay)
					}
					sample += amplitude * math.Sin(tau*voicePhases[voice][k])
					if lowLayerActive {
						layerFrequency := frequency * .5 * float64(k+1)
						layerPhases[voice][k] = math.Mod(
							layerPhases[voice][k]+layerFrequency/float64(sampleRate), 1)
						if !fieldTrue(preset, "antiAlias") || layerFrequency < float64(sampleRate)*.49 {
							sample += lowLayerGain * harmonic * math.Sin(tau*layerPhases[voice][k])
						}
					}
				}
			}
		}
		sample /= float64(len(detuneRatios))
		if noiseAmount != 0 {
			noise := randomUnit()*2 - 1
			if len(noiseBuffer) > 0 {
				noise = noiseBuffer[i%noiseLoopLength]
			}
			sample = sample*(1-noiseAmount) + noise*noiseAmount
		}
		if len(lowNoiseBuffer) > 0 {
			noise := lowNoiseBuffer[i%cycleSamples]
			sample = sample*(1-lowNoiseAmount) + noise*lowNoiseAmount
		}
		tremolo := get(preset, "tremolo")
		if isLoop && truthy(tremolo) {
			rate := valueOr(fieldNumber(tremolo, "rate", 12), 12)
			depth := valueOr(fieldNumber(tremolo, "depth", .75), .75)
			rate, depth = clamp(rate, .1, 25), clamp(depth, 0, 1)
			sample *= 1 - depth + depth*(.5+.5*math.Sin(tau*rate*time))
		}
		envelope := 1.0
		if isLoop {
			if loopAttack > 0 && i < loopAttack {
				envelope = .5 * (1 - math.Cos(math.Pi*float64(i)/float64(loopAttack)))
			} else if loopAttack == 0 && i < fade {
				envelope = float64(i) / float64(fade)
			}
		} else {
			attack := fieldNumber(env, "attack", .005)
			decay := envelopeDecay
			sustain := fieldNumber(env, "sustain", 0)
			release := fieldNumber(env, "release", .3)
			if time < attack {
				envelope = 1 - math.Exp(-time/math.Max(attack/3, .001))
			} else if time < attack+decay {
				envelope = sustain + (1-sustain)*math.Exp(-(time-attack)/math.Max(decay/3, .001))
			} else {
				envelope = sustain
			}
			if release > 0 {
				releaseTime := float64(length)/float64(sampleRate) - release
				if time > releaseTime {
					envelope *= math.Exp(-3 * ((time - releaseTime) / release))
				}
			}
		}
		output[i] = sample * envelope
	}

	attackConfig := get(preset, "attackNoise")
	if isLoop {
		attackConfig = get(preset, "loopAttackNoise")
	}
	if truthy(attackConfig) {
		duration := fieldNumber(attackConfig, "duration", .015)
		count, _ := roundedSize(float64(sampleRate) * duration)
		count = minInt(length, count)
		if isLoop {
			count = minInt(count, loopStart)
		}
		burst := pinkNoise(count)
		for i := range burst {
			output[i] += burst[i] * fieldNumber(attackConfig, "amplitude", .1) *
				math.Exp(-float64(i)/(float64(sampleRate)*duration*.3))
		}
	}
	pluck := get(preset, "pluckTransient")
	if !isLoop && truthy(pluck) {
		duration := fieldNumber(pluck, "duration", .012)
		count, _ := roundedSize(float64(sampleRate) * duration)
		count = minInt(length, maxInt(1, count))
		duration = float64(count) / float64(sampleRate)
		burst := bandpassNoise(count, fieldNumber(pluck, "frequency", 2500),
			fieldNumber(pluck, "qualityFactor", 1), sampleRate, stringValue(get(pluck, "type"), "pink"))
		decay := fieldNumber(pluck, "decay", duration*.45)
		if decay == 0 {
			decay = duration * .45
		}
		for i := 0; i < count; i++ {
			output[i] += burst[i] * fieldNumber(pluck, "amplitude", .03) *
				math.Exp(-(float64(i)/float64(sampleRate))/decay)
		}
	}
	attackBoost := get(preset, "attackBoost")
	if !isLoop && truthy(attackBoost) {
		duration := clamp(fieldNumber(attackBoost, "duration", .05), .001, .5)
		gain := math.Max(1, fieldNumber(attackBoost, "gain", 1))
		count, _ := roundedSize(float64(sampleRate) * duration)
		count = minInt(length, count)
		for i := 0; i < count; i++ {
			time := float64(i) / float64(sampleRate)
			env := math.Exp(-time / math.Max(duration/3, .001))
			output[i] *= 1 + (gain-1)*env
		}
	}
	if isLoop && length > loopEnd {
		tail := length - loopEnd
		for i := 0; i < tail; i++ {
			output[loopEnd+i] *= .5 * (1 + math.Cos(math.Pi*float64(i+1)/float64(tail)))
		}
	}
	brightness := get(preset, "brightness")
	if truthy(brightness) {
		if cutoff := fieldNumber(brightness, "loopCutoff", 0); isLoop && cutoff > 0 {
			if err := lowpass(output, cutoff, sampleRate); err != nil {
				return RenderedSample{}, err
			}
		} else if !isLoop {
			brightnessSweep(output, fieldNumber(brightness, "start", 8000),
				fieldNumber(brightness, "end", 1200), sampleRate)
		}
	}
	if amp := get(preset, "guitarAmplifier"); truthy(amp) {
		if err := guitarAmplifier(output, amp, sampleRate); err != nil {
			return RenderedSample{}, err
		}
	}
	if formants := get(preset, "formants"); truthy(formants) {
		if err := applyFormants(output, formants, sampleRate); err != nil {
			return RenderedSample{}, err
		}
	}
	if drive := fieldNumber(preset, "drive", 0); drive != 0 {
		softClip(output, drive)
	}
	if value, exists := preset["graphicEqualizer"]; exists && value != nil {
		if err := applyGraphicEqualizer(output, value, sampleRate); err != nil {
			return RenderedSample{}, err
		}
	}
	if !isLoop {
		count, _ := roundedSize(float64(sampleRate) * .002)
		count = minInt(length, count)
		for i := 0; i < count; i++ {
			output[i] *= float64(i) / float64(count)
		}
	}
	if cutoff := fieldNumber(preset, "highpass", 0); cutoff > 0 {
		if err := highpass(output, cutoff, sampleRate); err != nil {
			return RenderedSample{}, err
		}
	}
	normalize(output, .9)
	return RenderedSample{PCM: output, Length: length, Loop: isLoop,
		LoopStart: loopStart, LoopEnd: loopEnd, SampleRate: sampleRate, NaturalFrequency: natural}, nil
}

func hasKey(value any, key string) bool {
	_, ok := object(value)[key]
	return ok
}

func isNumber(value any) bool {
	_, ok := numberValue(value)
	return ok
}

func (g *ProjectPatchGenerator) Generate(options GenerateOptions) (GenerationResult, error) {
	if options.Program < 0 || options.Program > 127 {
		if options.IsDrum {
			return GenerationResult{}, fmt.Errorf("Unknown drum instrument: %d.", options.Program)
		}
		return GenerationResult{}, fmt.Errorf("Unknown melodic instrument: %d.", options.Program)
	}
	if options.RootFrequency != nil {
		if err := checkedNumber(*options.RootFrequency, "Root frequency", true, false); err != nil {
			return GenerationResult{}, err
		}
	}
	if !options.PitchRangeSet && options.PitchFrom == 0 && options.PitchTo == 0 {
		options.PitchTo = 127
	}
	rangeValue, err := NormalizePitchRange(options.PitchFrom, options.PitchTo)
	if err != nil {
		return GenerationResult{}, err
	}
	set, idKey := g.melodic, "program"
	if options.IsDrum {
		set, idKey = g.drum, "note"
	}
	instruments := array(get(set, "instruments"))
	var instrument map[string]any
	for _, value := range instruments {
		item := object(value)
		id := fieldNumber(item, idKey, -1)
		if id == float64(options.Program) {
			instrument = item
			break
		}
	}
	if instrument == nil {
		if options.IsDrum {
			return GenerationResult{}, fmt.Errorf("Unknown drum instrument: %d.", options.Program)
		}
		return GenerationResult{}, fmt.Errorf("Unknown melodic instrument: %d.", options.Program)
	}
	preset := cloneObject(object(get(instrument, "preset")))
	renderRate := g.options.SampleRate
	rootFrequency, naturalFrequency := 0.0, 0.0
	patchName := stringValue(get(instrument, "name"), "")
	shortName := stringValue(get(instrument, "shortName"), "")
	description := stringValue(get(instrument, "description"), "")
	waveformName, hasWaveform := "", false
	var rendered RenderedSample

	if options.IsDrum {
		if rate, ok := numberValue(get(preset, "sampleRate")); ok {
			if rate <= 0 || math.Trunc(rate) != rate {
				return GenerationResult{}, fmt.Errorf("Invalid sample rate for drum instrument: %s.", patchName)
			}
			renderRate = maxInt(renderRate, int(rate))
		}
		rendered, err = RenderDrum(preset, renderRate)
		if err != nil {
			return GenerationResult{}, err
		}
		if options.RootFrequency != nil {
			rootFrequency = *options.RootFrequency
		} else {
			rootFrequency = math.RoundToEven(440 * math.Pow(2, float64(options.Program-69)/12))
		}
		naturalFrequency = rootFrequency
	} else {
		selected := options.Waveform
		usePresetWaveform := selected == nil
		if name, ok := selected.(string); ok && name == "preset" {
			usePresetWaveform = true
		}
		if usePresetWaveform {
			selected = get(preset, "defaultWaveform")
		}
		if selected != nil {
			var harmonics []float64
			switch value := selected.(type) {
			case []float64:
				harmonics = append([]float64(nil), value...)
				waveformName, hasWaveform = "custom", true
			case []any:
				harmonics = make([]float64, 0, len(value))
				for _, item := range value {
					n, ok := numberValue(item)
					if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
						return GenerationResult{}, errors.New("Custom waveform must contain finite numbers.")
					}
					harmonics = append(harmonics, n)
				}
				waveformName, hasWaveform = "custom", true
			case string:
				count := len(array(get(preset, "harmonics")))
				if count == 0 {
					count = 1
				}
				var ok bool
				harmonics, ok = WaveformHarmonics(value, count)
				if !ok {
					return GenerationResult{}, fmt.Errorf("Unknown waveform: %s. Use a supported waveform name or harmonic array.", value)
				}
				waveformName, hasWaveform = value, true
			default:
				return GenerationResult{}, errors.New("Waveform must be a supported name or harmonic array.")
			}
			values := make([]any, len(harmonics))
			for i, value := range harmonics {
				values[i] = value
			}
			preset["harmonics"] = values
			delete(preset, "renderMode")
			patchName += " (" + waveformName + ")"
		}
		fullRange := rangeValue.From == 0 && rangeValue.To == 127
		if options.RootFrequency != nil {
			rootFrequency = *options.RootFrequency
		} else if fullRange {
			rootFrequency = fieldNumber(preset, "frequency", 441)
		} else {
			rootFrequency, err = MIDIPitchToFrequency(math.RoundToEven(float64(rangeValue.From+rangeValue.To) / 2))
			if err != nil {
				return GenerationResult{}, err
			}
		}
		if rootFrequency <= 0 {
			return GenerationResult{}, errors.New("Root frequency must be positive.")
		}
		if truthy(get(preset, "loop")) && rootFrequency > float64(renderRate)/5 {
			renderRate = int(math.Ceil(rootFrequency * 5))
		}
		renderRate, err = GetSampleRateForFundamental(float64(renderRate), rootFrequency)
		if err != nil {
			return GenerationResult{}, err
		}
		usePresetDuration := stringValue(get(preset, "renderMode"), "") == "drum" &&
			g.options.UsePresetDuration
		renderDuration := g.options.Duration
		if usePresetDuration {
			renderDuration = fieldNumber(preset, "duration", .5)
		}
		overrides := Object{"sampleRate": renderRate, "frequency": rootFrequency, "duration": renderDuration}
		rendered, err = RenderMelodic(preset, overrides)
		if err != nil {
			return GenerationResult{}, err
		}
		naturalFrequency = rootFrequency
		if rendered.NaturalFrequency > 0 {
			naturalFrequency = rendered.NaturalFrequency
		}
	}

	presetGain := fieldNumber(preset, "gain", 1)
	if err := checkedNumber(presetGain, "Instrument gain", false, true); err != nil {
		return GenerationResult{}, err
	}
	gain := 0.0
	if !fieldTrue(preset, "mute") {
		gain = fieldNumber(set, "gain", 0) * presetGain
	}
	name := slugify(patchName)
	if len(name) > 7 {
		name = name[:7]
	}
	if name == "" {
		name = "PATCH"
	}
	tuningOffsetCents := 0.0
	if !options.IsDrum {
		if value, exists := preset["tuningOffsetCents"]; exists {
			var ok bool
			tuningOffsetCents, ok = numberValue(value)
			if !ok || math.IsNaN(tuningOffsetCents) || math.IsInf(tuningOffsetCents, 0) || math.Abs(tuningOffsetCents) > 100 {
				return GenerationResult{}, errors.New("Tuning offset must be a finite value between -100 and 100 cents.")
			}
		}
	}
	tuningRatio := math.Pow(2, tuningOffsetCents/1200)
	sample := PatchSample{
		Name: name, PCM: make([]float64, len(rendered.PCM)),
		Loop: rendered.Loop, SustainLoop: true,
		LoopStart: rendered.LoopStart, LoopEnd: rendered.LoopEnd,
		SampleRate:      float64(renderRate),
		RootFrequency:   math.RoundToEven(naturalFrequency * 1000 / tuningRatio),
		EnvelopeRates:   [6]uint8{9, 0, 0, 69, 0, 0},
		EnvelopeOffsets: [6]uint8{255, 255, 255, 0, 0, 0},
	}
	for i, value := range rendered.PCM {
		sample.PCM[i] = value * gain
	}
	if value, exists := preset["sustainLoop"]; exists {
		if enabled, ok := value.(bool); ok {
			sample.SustainLoop = enabled
		}
	}
	if !rendered.Loop {
		sample.LoopStart, sample.LoopEnd = 0, 0
	}
	fullRange := !options.IsDrum && rangeValue.From == 0 && rangeValue.To == 127
	if options.IsDrum || fullRange {
		sample.LowFrequency, sample.HighFrequency = 8176, 12543854
	} else {
		low, _ := MIDIPitchToFrequency(float64(rangeValue.From))
		high, _ := MIDIPitchToFrequency(float64(rangeValue.To))
		sample.LowFrequency = math.Floor(low * 1000)
		sample.HighFrequency = math.Ceil(high * 1000)
	}
	if options.IsDrum {
		sample.ScaleFrequency = options.Program
	} else if fullRange {
		if pitch, ok := FrequencyToMIDIPitch(sample.RootFrequency); ok {
			sample.ScaleFrequency = pitch
		} else {
			sample.ScaleFrequency = 60
		}
	} else {
		sample.ScaleFrequency = rounded(float64(rangeValue.From+rangeValue.To) / 2)
	}
	sample.SampleRateHzInHeader = math.RoundToEven(1e9/float64(renderRate)) > 65535

	if rendered.Loop || !options.IsDrum {
		if envelope, ok := get(preset, "patchEnvelope").(map[string]any); ok {
			if rates := array(get(envelope, "rates")); rates != nil {
				if len(rates) != 6 {
					return GenerationResult{}, errors.New("Patch envelopes must contain six rates and offsets.")
				}
				for i, value := range rates {
					n, _ := roundedSize(numberOr(value, 0))
					sample.EnvelopeRates[i] = uint8(n)
				}
			}
			if offsets := array(get(envelope, "offsets")); offsets != nil {
				if len(offsets) != 6 {
					return GenerationResult{}, errors.New("Patch envelopes must contain six rates and offsets.")
				}
				for i, value := range offsets {
					n, _ := roundedSize(numberOr(value, 0))
					sample.EnvelopeOffsets[i] = uint8(n)
				}
			}
		}
	} else {
		sample.EnvelopeRates = [6]uint8{}
	}
	if tremolo := get(preset, "tremolo"); tremolo != nil {
		settings, ok := tremolo.(map[string]any)
		if !ok {
			return GenerationResult{}, fmt.Errorf("Invalid tremolo settings for instrument: %s.", patchName)
		}
		rate := clamp(fieldNumber(settings, "rate", 0), 0, 25)
		depth := clamp(fieldNumber(settings, "depth", 0), 0, 1)
		sweep := clamp(fieldNumber(settings, "sweep", 0), 0, 255)
		sample.Tremolo = [3]uint8{uint8(rounded(sweep)), uint8(rounded(rate * 255 / 25)), uint8(rounded(depth * 255))}
	}
	if vibrato, ok := get(preset, "vibrato").(map[string]any); rendered.Loop && ok &&
		fieldNumber(vibrato, "rate", 0) > 0 {
		rate := clamp(fieldNumber(vibrato, "rate", 0), 0, 25)
		depth := clamp(fieldNumber(vibrato, "depth", .005), 0, .02)
		sweep := clamp(fieldNumber(vibrato, "sweep", 0), 0, 255)
		sample.Vibrato = [3]uint8{uint8(rounded(sweep)), uint8(rounded(rate * 255 / 25)), uint8(rounded(depth * 500))}
	}
	patch := GeneratedPatch{Name: shortName, Description: description, Samples: []PatchSample{sample}}
	return GenerationResult{Patch: patch, Name: patchName, Program: options.Program, IsDrum: options.IsDrum,
		Waveform: waveformName, HasWaveform: hasWaveform, PitchRange: rangeValue}, nil
}
