# Planetbiru Instrument Generator — Dokumentasi Teknis Pembentukan Berkas GUS Patch (PAT)

| Metadata | Nilai |
| --- | --- |
| Nama aplikasi/perangkat lunak | Planetbiru Instrument Generator |
| Versi dokumen | 1.4 |
| Tanggal | 31 Desember 2026 |

## 1. Pendahuluan, Tujuan, dan Ruang Lingkup

Dokumen ini disusun sebagai uraian teknis pendukung permohonan pencatatan Hak
Cipta atas perangkat lunak yang diajukan kepada Direktorat Jenderal Kekayaan
Intelektual (DJKI).
Uraian berfokus pada modul yang membentuk berkas instrumen Gravis Ultrasound
Patch (`.pat`) berdasarkan data preset melodi dan drum yang disediakan aplikasi.
Penjelasan mencakup struktur komponen, parameter yang diproses, tahapan render,
serta pengodean keluaran.

Ruang lingkup teknis dokumen ini meliputi komponen berikut:

- `JSGUS/ProjectPatchGenerator.js`, `JSGUS/python/ProjectPatchGenerator.py`,
  `JSGUS/php/ProjectPatchGenerator.php`, `JSGUS/cpp/ProjectPatchGenerator.cpp`,
  `JSGUS/cpp/ProjectPatchGenerator.hpp`, `JSGUS/go/ProjectPatchGenerator.go`,
  `JSGUS/rust/src/lib.rs`, dan `JSGUS/kotlin`, sebagai implementasi generator
  dalam JavaScript, Python, PHP, C++17, Go, Rust, dan Kotlin/JVM; serta
  `JSGUS/cwasm`, sebagai implementasi C99 yang dikompilasi ke WebAssembly dan
  dijalankan melalui API JavaScript;
- `JSGUS/presets/preset.json` dan file data JSON yang dirujuknya, sebagai
  katalog serta sumber preset bersama bagi implementasi generator; dan
- `JSGUS/melodic-presets.js` serta `JSGUS/drum-presets.js`, sebagai sumber
  kompatibilitas untuk halaman pembuat instrumen lama dan contoh mandiri.

Implementasi generator menggunakan struktur data preset yang sama.
Katalog `preset.json` merujuk file JSON melodi dan drum; masing-masing file
memuat koleksi preset, bank, dan data instrumen dengan susunan properti yang
dijelaskan pada bagian 4. Dengan demikian, preset yang sama dapat digunakan
oleh generator JavaScript, Python, PHP, C++, Go, Rust, maupun Kotlin.
Target C/WASM juga menggunakan data preset JSON dengan struktur yang sama.

Dokumen ini menguraikan implementasi teknis sebagaimana terdapat pada sumber
perangkat lunak yang dirujuk. Dokumen ini bukan spesifikasi resmi format GUS
dan tidak dimaksudkan sebagai penetapan status hukum atau kepemilikan atas
format maupun pustaka pihak ketiga. Nama format dan pustaka digunakan sebagai
rujukan teknis untuk menjelaskan interoperabilitas.

Modul menghasilkan satu berkas PAT untuk satu instrumen atau satu identitas
drum. Contoh HTML pada bagian 6 mengemas berkas PAT yang dihasilkan ke dalam
ZIP tanpa kompresi; pengemasan ZIP merupakan langkah distribusi contoh dan
bukan bagian dari sintesis atau pengodean sampel.

### Format GUS Patch dan Pertimbangan Pemilihan

GUS Patch (`.pat`) merupakan format patch instrumen yang digunakan oleh
perangkat lunak dan perangkat yang kompatibel dengan Gravis Ultrasound.
Berkas keluaran generator menggunakan header `GF1PATCH110` dan memuat metadata
instrumen beserta sampel PCM bertanda 16-bit little-endian. Metadata sampel
dapat mencakup rentang nada, frekuensi dasar, titik loop, envelope, dan
parameter pemutaran lainnya.

Satu berkas PAT mewakili satu instrumen dan dapat memuat satu atau beberapa
sampel/zona nada dari instrumen tersebut. Struktur ini memungkinkan penggantian
atau pembaruan satu instrumen secara parsial tanpa membangun ulang bank yang
memuat instrumen lain. Contoh HTML pada dokumen ini menghasilkan satu sampel
per PAT; proses ekspor instrumen multi-zona dapat menempatkan beberapa sampel
dari instrumen yang sama ke dalam satu PAT.

### Konversi ke Format Lain

Sampel dan pemetaan instrumen dalam PAT dapat diekstrak atau dikonversi dengan
perangkat lunak yang sesuai ke format sampler lain, seperti SF2, SF3, atau
SFZ. Sampel PCM juga dapat disimpan sebagai berkas audio, misalnya WAV;
berkas audio sampel tidak mencakup keseluruhan metadata dan pemetaan instrumen.

- **SF2 (SoundFont 2):** format bank SoundFont yang dapat mengemas banyak
  instrumen/preset beserta sampel dan pemetaannya dalam satu berkas bank.
- **SF3:** varian SoundFont yang menyimpan sampel menggunakan kompresi Ogg
  Vorbis untuk mengurangi ukuran; pemutaran memerlukan aplikasi yang
  mendukung SF3.
- **SFZ:** format definisi instrumen berbasis teks. Berkas `.sfz` memetakan
  sampel ke rentang nada dan zona, biasanya dengan merujuk berkas audio
  terpisah seperti WAV. Untuk distribusi instrumen, berkas SFZ perlu disertai
  seluruh sampel yang dirujuknya.

Konversi antarformat dapat mengubah karakter suara atau tidak mempertahankan
seluruh metadata. Dukungan terhadap loop, rentang/zona nada, envelope, dan
parameter khusus bergantung pada format tujuan dan perangkat lunak konverter.
Karena itu, hasil konversi perlu diperiksa secara teknis dan dievaluasi kembali
dengan pemutaran audio.

Instrument Creator dan Instrument Generator menyediakan ekspor SoundFont SF2
dan SF3 serta paket SFZ ZIP. Ekspor SFZ ZIP berisi berkas definisi `.sfz` dan
sampel WAV yang dirujuknya; ekstrak arsip dengan struktur folder tetap utuh
sebelum membuka instrumen di pemutar SFZ.

## 2. Komponen Perangkat Lunak

| Berkas | Fungsi |
| --- | --- |
| `JSGUS/presets/preset.json` | Mendaftarkan setiap set melalui `presetId`, nama, dan path file JSON melodi/drum; katalog ini dimuat oleh generator proyek. |
| File JSON yang dirujuk katalog | Menyediakan master gain dan daftar bank berisi instrumen untuk preset melodi atau drum. |
| `JSGUS/app.js` | Memuat dan memvalidasi katalog, menyimpan `presetSetId` pada proyek, memilih library aktif, serta menampilkan `gmName` pada form preset. |
| `JSGUS/ProjectPatchGenerator.js` | Memvalidasi dan merender data preset menjadi sampel, menyusun metadata patch, serta menyediakan `GusPatchEncoder` untuk menghasilkan berkas PAT. `InstrumentLibrary` menerima data preset eksplisit dan tetap mendukung sumber global lama. |
| `JSGUS/python/ProjectPatchGenerator.py` | Implementasi generator Python yang membaca katalog dan data preset JSON yang sama, merender sampel, serta menyediakan pengodean PAT. |
| `JSGUS/php/ProjectPatchGenerator.php` | Implementasi generator PHP yang membaca katalog dan data preset JSON yang sama, merender sampel, serta menyediakan pengodean PAT. |
| `JSGUS/cpp/ProjectPatchGenerator.hpp` dan `JSGUS/cpp/ProjectPatchGenerator.cpp` | Library C++17 tanpa dependensi eksternal untuk membaca preset JSON, merender melodi/drum, dan mengodekan PAT. |
| `JSGUS/go/ProjectPatchGenerator.go` dan `JSGUS/go/go.mod` | Package Go tanpa dependensi eksternal untuk membaca preset JSON, merender melodi/drum, dan mengodekan PAT. |
| `JSGUS/rust/Cargo.toml` dan `JSGUS/rust/src/lib.rs` | Library Rust yang membaca preset JSON bersama, merender melodi/drum, serta mengodekan PAT. |
| `JSGUS/kotlin/ProjectPatchGenerator.kt`, `ProjectPresetLoader.kt`, `AudioRenderers.kt`, `GusPatchEncoder.kt`, dan `ExportPresetCollection.kt` | Implementasi Kotlin/JVM dengan parser JSON, loader bank, renderer melodi/drum, encoder PAT, API library `jsgus`, dan eksportir koleksi multi-bank. |
| `JSGUS/cwasm/gus_patch_generator.c` dan `JSGUS/cwasm/build.bat` | Generator C99 dan skrip Emscripten untuk membangun modul WebAssembly (`dist/gus_patch_generator.mjs` dan `dist/gus_patch_generator.wasm`). |
| `JSGUS/cwasm/wasm-patch-generator.js` | API JavaScript untuk memuat preset, meneruskan permintaan ke modul WebAssembly, dan menggabungkan hasil zona menjadi patch instrumen multi-zona. |
| `JSGUS/cwasm/index.html` dan `JSGUS/cwasm/app.js` | Aplikasi browser statis untuk membuat PAT, mengekspor satu set genre, serta memuat, memainkan, dan merender MIDI menggunakan generator dan TiMidityPlayer. |
| `JSGUS/melodic-presets.js`, `JSGUS/drum-presets.js` | Menyediakan `GUS_MELODIC_PRESETS` dan `GUS_DRUM_PRESETS` untuk halaman lama serta contoh mandiri. |
| `jszip/jszip.min.js` | Digunakan oleh versi JavaScript pada contoh HTML untuk mengemas berkas PAT ke dalam ZIP tanpa kompresi; tidak digunakan dalam proses sintesis suara. |

Implementasi JavaScript, Python, PHP, C++, Go, Rust, dan Kotlin, serta target
C/WASM, menggunakan susunan koleksi, bank, serta properti instrumen yang sama
pada file preset JSON. Uraian struktur tersebut pada bagian 4 berlaku untuk
implementasi tersebut; perbedaan bahasa dan target eksekusi tidak mengharuskan
preset disalin ke format terpisah.

### Library C++17

File `.hpp` mendefinisikan API publik di namespace `jsgus`; file `.cpp`
mengimplementasikan pembacaan JSON, renderer, dan pengode PAT. Library ini
menggunakan pustaka standar C++17 saja. Dari root repositori, kompilasikan
bersama program pemanggil, misalnya dengan MSVC:

```bat
cl /nologo /std:c++17 /EHsc /I JSGUS\cpp ProgramSaya.cpp JSGUS\cpp\ProjectPatchGenerator.cpp
```

Atur `GeneratorOptions::presetRoot` ke direktori `JSGUS/presets`, buat objek
`ProjectPatchGenerator`, lalu panggil `generate()`. Untuk drum, set
`GenerateOptions::isDrum` dan isi `program` dengan nomor note MIDI. Hasilnya
dapat dikodekan menjadi byte PAT dengan `GusPatchEncoder::encode()` dan
ditulis sebagai berkas biner. Satu pemanggilan `generate()` menghasilkan satu
zona sampel; beberapa zona dapat digabungkan ke `GeneratedPatch::samples`
sebelum pengodean. Library ini tidak menyertakan executable CLI atau fungsi
penulisan berkas.

### Package Go

Package Go berada di `JSGUS/go/ProjectPatchGenerator.go` dengan module
`github.com/Planetbiru/GUS/JSGUS`. Package memakai pustaka standar saja. Dari
folder `JSGUS/go`, jalankan pengujian dengan `go test ./...`. Pemanggil membuat
opsi melalui `DefaultGeneratorOptions()`, menginisialisasi generator dengan
`NewProjectPatchGenerator()`, lalu memanggil `Generate()` dan
`EncodeResult()`. Byte yang dikembalikan dapat ditulis sebagai berkas biner.
Set `PresetRoot` jika folder preset tidak tersedia di samping package. Untuk
menonaktifkan durasi preset, atur `UsePresetDuration` ke `false` dan
`UsePresetDurationSet` ke `true`.

Pemanggilan generator untuk program melodi 121 secara ringkas:

```go
options := jsgus.DefaultGeneratorOptions()
generator, err := jsgus.NewProjectPatchGenerator(options)
if err != nil {
    return err
}
result, err := generator.Generate(jsgus.GenerateOptions{Program: 121})
if err != nil {
    return err
}
pat, err := jsgus.EncodeResult(result)
if err != nil {
    return err
}
return os.WriteFile("Breath-Noise.pat", pat, 0644)
```

### Library Rust

Crate Rust berada di `JSGUS/rust` dengan nama package
`jsgus-patch-generator`. Library memakai `serde_json` untuk membaca data
preset JSON yang sama dengan implementasi lain. Dari folder tersebut, jalankan
`cargo test` untuk menguji generator. Pemanggil membuat
`ProjectPatchGenerator` dari `GeneratorOptions::default()`, memanggil
`generate()`, lalu mengodekan hasil menggunakan `encode_result()`. Byte yang
dikembalikan dapat ditulis sebagai berkas PAT. Secara default, crate mencari
data preset di `JSGUS/presets`; isi `GeneratorOptions::preset_root` untuk
menentukan direktori lain. Satu pemanggilan `generate()` menghasilkan satu
zona sampel; gabungkan beberapa sampel pada `GeneratedPatch::samples` sebelum
memanggil `encode_patch()` jika instrumen memerlukan beberapa zona.

Contoh pembuatan PAT untuk program melodi 121:

```rust
use jsgus_patch_generator::{
    encode_result, GenerateOptions, GeneratorOptions, ProjectPatchGenerator,
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let generator = ProjectPatchGenerator::new(GeneratorOptions::default())?;
    let result = generator.generate(GenerateOptions {
        program: 121,
        ..GenerateOptions::default()
    })?;
    let pat = encode_result(&result)?;
    std::fs::write("Breath-Noise.pat", pat)?;
    Ok(())
}
```

### Generator C99 dan target WebAssembly

`JSGUS/cwasm/gus_patch_generator.c` mengimplementasikan renderer dan pengode
PAT dalam C99. Skrip `JSGUS/cwasm/build.bat` memakai Emscripten untuk
mengompilasi kode tersebut menjadi modul WebAssembly dan modul pemuat
JavaScript di `JSGUS/cwasm/dist`. API pada
`JSGUS/cwasm/wasm-patch-generator.js` memuat preset JSON, memvalidasi parameter,
meneruskan permintaan ke fungsi C, lalu menggabungkan keluaran zona menjadi
patch multi-zona.

`JSGUS/cwasm/index.html` dan `JSGUS/cwasm/app.js` menyediakan aplikasi browser
statis di atas API tersebut. Selain pembuatan PAT, aplikasi dapat mengekspor
paket instrumen genre beserta `timidity.cfg`, memuat dan memainkan MIDI, serta
merender MIDI ke WAV melalui TiMidityPlayer. Aplikasi tidak memerlukan skrip
server-side, tetapi harus disajikan melalui HTTP agar browser dapat memuat file
JSON dan modul WebAssembly menggunakan `fetch()`.

Untuk membangun modul, jalankan `build.bat` dari folder `JSGUS/cwasm` dengan
Emscripten SDK tersedia pada path yang ditetapkan di skrip. Dokumentasi API dan
langkah menjalankan aplikasi dijelaskan lebih lanjut dalam
`JSGUS/cwasm/README.md`.

Untuk menambah set genre pada generator proyek, tambahkan entri dengan
`presetId` unik, `name`, serta path relatif `melodic` dan `drum` pada array
`presets` di `preset.json`. File melodi harus memiliki `type: "melodic"` dan
file drum harus memiliki `type: "drum"`; keduanya mengikuti struktur koleksi
yang dijelaskan pada bagian 4. Jika `defaultPresetId` tidak dicantumkan,
entri pertama menjadi referensi default. Proyek baru memulai dengan referensi
proyek yang dipilih, proyek lama tanpa `presetSetId` dimigrasikan ke referensi
default, dan referensi proyek dapat diubah melalui dialog edit. Tombol
`Factory Preset` menghapus override instrumen dan mengambil preset
dari set yang sedang menjadi referensi proyek.

General MIDI menjadi dasar bagi penyusunan set genre tersebut karena
identitas nomor program dan nomor nada sudah menentukan instrumen yang
dipesankan oleh data MIDI. Set genre baru tidak perlu membentuk ulang seluruh
pemetaan; struktur GM dapat dipertahankan, sementara preset karakter suara
pada instrumen yang khas genre dapat ditulis ulang. Contohnya, genre Dangdut
mempertahankan pemetaan umum melodi dan drum, tetapi menyesuaikan kendang,
ketipung, gong, atau perkusi lain agar sesuai karakter ritmis dan timbral
genre itu. Preset Lagu Anak-anak juga mempertahankan pemetaan GM, dengan
karakter piano, instrumen mallet, flute, dan perkusi yang dibuat lebih lembut
dan jelas untuk aransemen lagu anak usia 3–12 tahun. Preset ini mengubah
karakter bunyi instrumen, bukan isi atau struktur lagu. Instrumen yang tidak
perlu dimodifikasi dapat meneruskan preset GM sebagai nilai fallback.

Preset `lagu-anak` merupakan satu genre yang mencakup lagu anak dan aransemen
pop anak yang ringan. Karena itu, tuning-nya mencakup electric piano, gitar
clean, overdriven dan distortion yang dilembutkan, bass, strings, choir,
electric snare, serta crash cymbal.

Instrument Creator dapat membuat proyek dari proyek yang tersimpan di
Instrument Generator, baik melalui dialog proyek baru maupun tombol `Create
Demo`. Pemilihan sumber memakai `presetSetId` dan override preset proyek
tersebut untuk membuat patch melodis dan drum, yang kemudian dapat diekspor
sebagai PAT atau SoundFont. Jika belum ada proyek di Instrument Generator,
sumber General MIDI digunakan sebagai fallback.

## 3. Identitas Instrumen

- **Instrumen melodi:** identifikasi menggunakan nomor program MIDI `0–127`
  pada properti `program`. Data preset menyediakan satu entri untuk setiap
  nomor program.
- **Instrumen drum:** identifikasi menggunakan nomor nada MIDI pada properti
  `note`. Daftar nada drum bersifat tidak berurutan dan hanya mencakup nada
  yang tersedia pada koleksi drum dari referensi proyek aktif.
- **Data preset:** parameter bunyi setiap instrumen disimpan pada properti
  `preset`. Master gain ditetapkan pada properti `gain` di tingkat koleksi;
  setiap koleksi mengelompokkan instrumennya di dalam `banks`.

Preset drum dapat terdiri atas komponen nada, membran, logam, noise, impact,
click, dan burst. Preset melodi dapat dirender sebagai sampel periodik (loop)
atau one-shot. Nilai parameter yang tidak sesuai dengan tipe data atau rentang
yang diharapkan dapat menyebabkan proses gagal atau menghasilkan keluaran yang
berbeda dari karakter suara yang dimaksud.

### 3.1 Kestabilan Preset dan Pembentukan PCM

Walaupun semua parameter preset instrumen tidak berubah, beberapa instrumen
dapat menghasilkan sampel PCM yang berbeda pada setiap proses pembentukan.
Ini terutama terjadi pada instrumen yang memakai lapisan noise, fase acak,
transien acak, noise burst, clap, click, atau komponen drum yang memakai
`randomPhase`. Implementasi JavaScript memakai `Math.random()`, implementasi
Python memakai generator acak modul `random`, dan implementasi PHP memakai
`mt_rand()` atau fungsi pembungkusnya. Generator tersebut menghasilkan
urutan angka acak baru selama sintesis, sehingga urutan, fase, offset,
waktu burst, dan bentuk noise untuk satu render dapat berbeda dari render
sebelumnya meskipun objek preset JSON identik.

Setelah nilai acak dibentuk, PCM dipengaruhi pula oleh pembacaan parameter,
filter, envelope, normalisasi, pembulatan floating-point, dan konversi akhir
ke signed 16-bit. Akibatnya, satu atau beberapa byte PCM dapat berbeda antara
dua berkas PAT meskipun telinga manusia mungkin sulit membedakan karakternya
karena perbedaan itu hanya bersifat detail tak periodik atau sangat kecil.
Kemungkinan perbedaan lintas implementasi bahasa, urutan pemrosesan, atau
kode floating-point juga tidak menjadi dasar untuk menganggap preset telah
berubah.

Untuk itu, mekanisme cache dan hashing **tidak didasarkan pada hash berkas
PAT maupun hash sampel PCM**. Proses cache harus didasarkan pada preset
instrumen yang menjadi masukan sintesis. Untuk setiap bank dan identitas
instrumen, objek preset yang relevan diurutkan berdasarkan nama key secara
alfabet rekursif, direpresentasikan sebagai JSON dengan spasi dan pemisah
berlebih diminimalkan, lalu dibentuk hash yang stabil. Satu record cache
disimpan untuk setiap pasangan bank serta tipe/nomor instrumen. Hanya jika
hash preset tersebut belum ada atau nilainya berubah, instrumen itu dirender
ulang menjadi PAT. Jika preset tidak berubah dan berkas PAT masih tersedia,
berkas lama dipertahankan meskipun hasil PCM acak dari render baru pasti
berbeda dari berkas lama.

Komponen gain juga merupakan masukan pembentukan PCM dan harus ikut dalam
proses hashing preset. Gain master pada koleksi melodi atau drum dikalikan
dengan gain preset pada instrumen sebelum normalisasi serta konversi PCM
16-bit. Karena itu, hash setiap instrumen harus memuat gain master koleksi
dan gain instrumen efektif. Jika gain master berubah, hash seluruh instrumen
di bawah koleksi tersebut berubah dan seluruh PAT koleksi tersebut perlu
dirender ulang. Jika hanya gain satu instrumen berubah, hanya record bank,
tipe, dan nomor instrumen tersebut yang berubah; instrumen lain tidak perlu
dirender ulang. Instrumen tanpa properti gain harus memakai gain efektif
bawaan `1.0` sebagai nilai komponen hash.

Properti `pan` instrumen tidak termasuk dalam komponen hash untuk menentukan
apakah PAT perlu dirender ulang, karena pan tidak mengubah data sampel PAT
yang dihasilkan oleh proses ini. Namun, nilai pan digunakan sebagai metadata
pada `timidity.cfg`. Jika pan berubah pada preset, buat ulang seluruh
`timidity.cfg` dari preset terbaru agar semua pemetaan pan di dalamnya
mutakhir. Pada ekspor berbasis hash, file konfigurasi ini dibuat ulang secara
penuh setiap kali proses ekspor dijalankan, terlepas dari apakah PAT berubah.

## 4. Struktur dan Komponen Preset

### 4.1 Struktur Umum

Koleksi preset melodi dan drum memuat metadata `name`, `type`, `version`,
`lastModified`, master `gain`, dan array `banks`. Setiap bank memiliki bentuk
`{ bank, name, description, instruments }`; nomor `bank` harus unik di dalam
file. Gain memiliki dua tingkat: master `gain` pada koleksi genre dan
`preset.gain` pada instrumen. Gain keluaran instrumen merupakan hasil kali
keduanya. Keduanya adalah pengali level, bukan nilai yang dibatasi maksimum
`1`: `preset.gain` di atas `1` sah dan menaikkan level instrumen. Pastikan
hasil kali gain koleksi dan gain instrumen, bersama level sinyalnya, tidak
menyebabkan clipping atau distorsi. Apabila gain instrumen tidak ditentukan,
generator menggunakan nilai bawaan `1`.

Objek bank tidak memiliki properti `gain`. Bank `0` menyediakan instrumen dasar
secara lengkap, sedangkan bank lain berisi variasi opsional untuk sebagian
instrumen dalam genre yang serumpun. Jika instrumen tidak tersedia pada bank
variasi yang dipilih, preset instrumen dari bank `0` menjadi fallback. Gain
tingkat bank akan menambah kompleksitas tanpa manfaat yang signifikan karena
bank variasi tidak selalu memuat semua instrumen dan level suara sudah dapat
diatur pada tingkat instrumen.

File preset melodi memiliki bentuk koleksi
`{ type: "melodic", gain, banks }`, sedangkan file preset drum memiliki bentuk
`{ type: "drum", gain, banks }`. Proyek memilih set genre melalui `presetId`
pada katalog. Setiap entri preset melodi memiliki bentuk
`{ program, family, name, shortName, gmName, description, preset }`. Nomor `program`
harus unik dan mencakup program General MIDI `0–127`; nomor program ditentukan
dari nilai `program`, bukan posisi entri di array.

Setiap entri preset drum memiliki bentuk
`{ note, name, shortName, gmName, description, preset }`. Saat ini tersedia 63 entri
dengan nomor nada MIDI `25–87` yang tidak berurutan; tidak seluruh nomor pada
rentang tersebut tersedia. Nilai `note` wajib unik dan berada pada rentang
MIDI `0–127`.

Pada kedua jenis instrumen, `name` menyimpan nama lengkap untuk tampilan.
`shortName` menyimpan nama instrumen pada header patch dengan panjang maksimum
16 karakter. `description` merupakan ringkasan suara berbahasa Inggris yang
wajib diisi dan dibatasi maksimum 60 karakter karena ditulis ke header patch.
`gmName` menyimpan nama General MIDI yang dicocokkan dari `program` atau `note`;
properti ini bersifat informatif, ditampilkan pada form preset, dan tidak
mengubah suara. Player dan daftar instrumen tetap menampilkan `name`.
Generator proyek membaca koleksi preset dari JSON melalui `PresetCatalog`;
halaman lama dan contoh mandiri tetap dapat memakai sumber JavaScript global.

### 4.2 Properti Preset Melodi

| Properti | Penjelasan |
| --- | --- |
| `mute` | Membisukan instrumen selama editing tanpa menghapusnya, misalnya untuk mengisolasi suara yang dicurigai bermasalah atau membandingkan hasil saat aktif dan nonaktif. Jika `true`, gain keluaran patch diatur ke nol. |
| `gain` | Pengali level linear instrumen yang dikalikan dengan master gain koleksi genre. Nilai di atas `1` sah dan tidak dibatasi oleh angka `1`; gunakan selama level gabungan tidak menyebabkan clipping atau distorsi. Tidak ada gain di tingkat bank. |
| `zones` | Override opsional berupa array lebar zona dalam nada MIDI. Zona dibentuk berurutan dari nada MIDI `0` hingga `127`; generator berhenti saat total mencapai `128` dan memotong zona yang melewati batas. Jika total kurang, sisanya ditambahkan ke zona terakhir yang digunakan. Jika tidak ada, generator memakai profil zona bawaan program. |
| `defaultWaveform` | Bentuk harmonik bawaan: salah satu profil waveform di bawah atau array amplitudo harmonik. Waveform yang dipilih selain preset menggantikan nilai `harmonics`. |
| `frequency` | Frekuensi dasar/referensi dalam hertz. Saat generator membuat zona nada, frekuensi dasar dapat ditentukan oleh zona tersebut. |
| `tuningOffsetCents` | Fine-tuning opsional untuk semua nada preset, dari `-100` hingga `+100` cents (default `0`). Nilai positif menaikkan pitch pemutaran; nilai negatif menurunkannya. |
| `sampleRate` | Pada preset melodi tidak dibaca. Sample rate ditentukan oleh opsi `sampleRate` pada `ProjectPatchGenerator`. |
| `length` | Panjang sampel one-shot dalam jumlah sampel pada acuan 22.050 Hz; disesuaikan untuk sample rate lain. Diabaikan untuk loop. |
| `duration` | Durasi dalam detik untuk one-shot dengan `renderMode: "drum"`. One-shot melodi biasa menggunakan `length` atau durasi generator. |
| `harmonics` | Array amplitudo relatif parsial/harmonik; indeks `0` adalah fundamental. Lihat bagian [Cara kerja dan pembuatan `harmonics`](#cara-kerja-dan-pembuatan-harmonics). |
| `lowRegisterLayer` | Gain linear opsional `0`–`1` untuk lapisan harmonik satu oktaf di bawah nada utama. Efek penuh hingga C3 (`130,81 Hz`), lalu memudar halus dan menjadi nol di C4 (`261,63 Hz`). Tidak diisi atau `0` berarti nonaktif. Lihat bagian [Cara kerja dan pembuatan `lowRegisterLayer`](#cara-kerja-dan-pembuatan-lowregisterlayer). |
| `lowRegisterHarmonics` | Array amplitudo parsial alternatif untuk register rendah, tidak bergantung pada aktif atau tidaknya `lowRegisterLayer`; profil ini bercampur halus kembali ke `harmonics` antara C3 dan C4. Jika tidak diisi, renderer memakai `harmonics`; setiap nilai harus berupa angka finite dan tidak negatif. |
| `lowRegisterDecay` | Waktu decay finite non-negatif dalam detik untuk render one-shot melodi biasa, bukan `renderMode: "drum"`. Nilai ini bercampur halus dengan `envelope.decay` dari C3 hingga C4; di bawah C3 nilai ini dipakai penuh, sedangkan di atas C4 `envelope.decay` tetap berlaku. Diabaikan pada loop. |
| `phases` | Fase awal opsional tiap harmonik dalam satuan siklus. Elemen yang tidak diisi menggunakan fase nol. |
| `phaseScale` | Terdapat pada sebagian data preset, tetapi belum dibaca renderer sehingga tidak berpengaruh. Pengaturan fase harmonik dilakukan melalui `phases`. |
| `antiAlias` | Jika `true`, harmonik pada atau di atas 49% sample rate render tidak disertakan. |
| `envelope` | Envelope amplitudo untuk membentuk PCM preset one-shot: `attack`, `decay`, dan `release` dalam detik; `sustain` adalah level sustain `0–1`. `lowRegisterDecay` dapat mengganti `decay` secara halus pada register rendah tanpa mengubah register tinggi. Pada preset loop, field `attack`, `decay`, dan `sustain` tidak membentuk envelope playback; gunakan `patchEnvelope`. Lihat [Cara Kerja dan Pembuatan `envelope`](#cara-kerja-dan-pembuatan-envelope). |
| `loop` | Jika bernilai truthy, sampel dirender sebagai suara periodik/loop. |
| `cycleSamples` | Jumlah sampel eksplisit per siklus loop. Jika tidak ada, nilainya dihitung dari frekuensi dasar dan sample rate. |
| `cycles` | Banyaknya siklus sampai akhir bagian loop; nilai bawaan `12`. |
| `loopSkip` | Banyaknya siklus sebelum titik mulai loop; nilai bawaan `3`. |
| `tailCycles` | Banyaknya siklus tambahan untuk ekor/release loop. Jika tidak diatur, panjangnya diturunkan dari frekuensi dan `envelope.release`, dengan minimum 4 siklus. |
| `loopAttack` | Lama fade-in dalam detik sebelum wilayah loop. |
| `loopAttackNoise` | Transien pink-noise `{ amplitude, duration }` yang ditambahkan pada awal PCM loop, sebelum `loopStart`, dan tidak ikut berulang di bagian sustain. Lihat bagian [Cara kerja dan pembuatan `loopAttackNoise`](#cara-kerja-dan-pembuatan-loopattacknoise). |
| `loopFadeIn` | Jika `false`, menonaktifkan fade-in awal pada loop dan penggunaan `loopAttack`. |
| `sustainLoop` | Nilai `false` menghilangkan penanda sustain-loop GUS tanpa menghapus loop sampel. |
| `patchEnvelope` | Envelope volume GUS opsional untuk sampel loop. Berisi enam byte mentah `rates` dan enam byte `offsets` yang ditulis ke header PAT; tidak berlaku sebagai pengganti `envelope` pada sampel one-shot. Lihat bagian [Cara kerja dan pembuatan `patchEnvelope`](#cara-kerja-dan-pembuatan-patchenvelope). |
| `noise` | Pada melodi biasa, angka blend noise: one-shot memakai white noise dan loop memakai siklus pink-noise berulang. Dalam `renderMode: "drum"`, properti ini berupa objek noise seperti pada preset drum. |
| `frequencyModulation` | Modulasi frekuensi: `ratio` adalah rasio frekuensi modulator terhadap carrier, `index` adalah kedalaman modulasi. Untuk loop, FM hanya digunakan jika `ratio` bilangan bulat. |
| `detune` | Array nilai detuning suara dalam sen. Diabaikan pada loop. |
| `tremolo` | Opsional `{ rate, sweep, depth }`: `rate` dalam hertz `0–25` (dipetakan ke byte GUS `0–255`), `sweep` byte GUS `0–255`, dan `depth` fraksi amplitudo `0–1` (dipetakan ke byte `0–255`). Nilai dikodekan ke header sampel PAT, bukan diterapkan ke PCM. Properti yang tidak ada menghasilkan nilai nol; belum ada preset melodi bawaan yang mengaktifkannya. |
| `vibrato` | Objek `{ rate, sweep, depth }`: `rate` dalam hertz, `sweep` byte GUS `0–255` untuk onset, dan `depth` sebagai fraksi pitch (hingga `0,02` saat dipetakan ke GUS). Vibrato dapat diterapkan pada PCM one-shot; nilai loop saat ini tidak ditulis oleh encoder PAT. |
| `vibratoOnset` | Waktu dalam detik yang diperlukan vibrato one-shot untuk mencapai kedalaman penuh. |
| `inharmonicity` | Koefisien peregangan frekuensi parsial agar harmonik tidak sepenuhnya harmonis. Diabaikan pada loop. |
| `attackNoise` | Transient pink-noise pada awal one-shot, dengan `amplitude` dan `duration` dalam detik. |
| `attackBoost` | Penguat separuh tahap untuk menguatkan seluruh bagian awal PCM one-shot secara eksponensial. Diatur oleh `{ duration, gain }`; digunakan untuk memperbesar rasio serangan terhadap sustain. Diabaikan pada loop. |
| `pluckTransient` | Transient noise band-pass pada awal one-shot untuk meniru bunyi petikan. Properti opsionalnya: frekuensi pusat `frequency` (Hz), lebar filter `qualityFactor`, amplitudo linear `amplitude`, durasi dan konstanta waktu peluruhan (`duration` dan `decay`, dalam detik), serta warna noise `type` (`white`, `pink`, atau `brown`). Diabaikan pada loop. |
| `pluckPosition` | Posisi petikan string sebagai fraksi `0,01–0,49`; mengubah amplitudo relatif harmonik. |
| `pitchScoop` | Tekukan pitch pada awal one-shot, dengan `time` dalam detik dan `depth` berupa fraksi. |
| `partialDecay` | Array waktu decay dalam detik untuk masing-masing harmonik. Diabaikan pada loop. |
| `brightness` | Untuk one-shot, sweep low-pass dari cutoff `start` ke `end` dalam hertz. Untuk loop, `loopCutoff` menerapkan low-pass statis. |
| `formants` | Array filter peaking/EQ `{ frequency, qualityFactor, gain }` yang diterapkan berurutan pada PCM. `frequency` adalah frekuensi pusat dalam hertz, `qualityFactor` menentukan lebar filter, dan `gain` adalah boost/cut dalam desibel. Lihat bagian [Cara kerja dan pembuatan `formants`](#cara-kerja-dan-pembuatan-formants). |
| `drive` | Besaran soft-saturation yang diterapkan setelah formant. |
| `guitarAmplifier` | Emulasi preamp/distorsi/filter kabinet pada PCM melodi. Parameternya mencakup cutoff high-pass/low-pass serta `drive`, `bias`, `mix`, dan campuran soft/hard clipping. Properti opsional `character` menyediakan satu kontrol gabungan untuk karakter amplifier. Lihat bagian [Cara kerja dan pembuatan `guitarAmplifier`](#cara-kerja-dan-pembuatan-guitaramplifier). |
| `renderMode` | Nilai `"drum"` merender preset melodi sebagai one-shot dengan pitch scaling menggunakan komponen renderer drum. |
| `tones` | Digunakan dalam `renderMode: "drum"`; struktur elemennya sama dengan properti `tones` pada preset drum. |
| `membrane`, `metallic`, `noiseLayers`, `impact`, `impacts`, `click`, `bursts` | Komponen renderer drum tambahan yang dapat dipakai oleh preset melodi ber-`renderMode: "drum"`; struktur dan arti nilainya sama dengan komponen drum. |
| `highpass` | Cutoff high-pass dalam hertz, diterapkan pada sampel hasil render. |
| `graphicEqualizer` | Array opsional berisi tepat 10 gain desibel dalam urutan band `[31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]` Hz. Setiap nilai harus berada pada rentang `-12` hingga `+12` dB; UI mengubahnya dengan langkah `0.1` dB dan preset bawaan menggunakan sepuluh nilai nol. Renderer menerapkan filter peaking berurutan dengan `Q=1.4` langsung pada PCM sebelum normalisasi. Efeknya menjadi bagian dari sampel PAT/SF2, bukan metadata header; band yang frekuensinya mencapai `49%` sample rate render atau lebih akan dilewati. |
| `lowpass` | Cutoff low-pass dalam hertz untuk `renderMode: "drum"`. Untuk loop melodi biasa, low-pass menggunakan `brightness.loopCutoff`. |
| `fadeOut` | Lama fade-out dalam detik untuk one-shot `renderMode: "drum"`. |
| `pitchInvariant` | Jika `true` pada preset `renderMode: "drum"`, frekuensi tone dan noise tidak diskalakan oleh nada MIDI; suara tetap pada karakter pitch yang ditentukan. |
| `noiseOnly` | Pada loop melodi biasa, `true` membuat preset memakai noise sebagai suara utama dan mengabaikan lapisan pink-noise normal. |
| `lowNoise` | Besar brown-noise pelengkap untuk loop ber-`noiseOnly`; digunakan bersama `noise` sebagai parameter lapisan utama. |
| `loopStartSeconds`, `loopEndSeconds` | Titik mulai dan akhir wilayah loop dalam detik. Pada loop melodi biasa, keduanya harus diisi sebagai pasangan valid; pada loop `renderMode: "drum"`, awal default `0` dan akhir default `duration`. |
| `loopCrossfadeSeconds` | Panjang crossfade overlap pada seam loop untuk preset `renderMode: "drum"`, dibatasi seperempat panjang wilayah loop. |
| `noiseBursts` | Burst noise acak untuk melodi `renderMode: "drum"`; mendukung `density`, `peak`, dan array band `{ center, qualityFactor, amplitude }`. |

#### Cara Kerja dan Pembuatan `harmonics`

`harmonics` menentukan warna dasar suara dengan mengatur kuat-lemahnya setiap
komponen sinus yang dijumlahkan renderer. Nilainya adalah **rasio amplitudo**,
bukan frekuensi, desibel, atau volume instrumen. Urutan elemen dimulai dari
parsial pertama:

| Indeks array | Urutan parsial | Frekuensi jika `inharmonicity` nol |
| --- | ---: | ---: |
| `0` | 1 — fundamental | `f0` |
| `1` | 2 | `2 × f0` |
| `2` | 3 | `3 × f0` |
| `3` | 4 | `4 × f0` |

`f0` adalah frekuensi dasar untuk nada/zona yang sedang dirender. Contohnya,
jika `f0` adalah `440 Hz`, empat komponen pertama berada pada `440`, `880`,
`1320`, dan `1760 Hz`. Untuk instrumen yang dimainkan pada nada lain, frekuensi
dasar mengikuti nada/zona tersebut.

Secara sederhana, renderer membentuk sinyal seperti ini:

```text
sample(t) = Σ harmonics[k] × sin(2π × f[k] × t + 2π × phase[k])
```

Jika `inharmonicity` tidak digunakan, `f[k] = (k + 1) × f0`. Jika nilainya
lebih besar dari nol, frekuensi parsial diregangkan mengikuti rumus renderer:
`f[k] = f0 × (k + 1) × sqrt(1 + inharmonicity × (k + 1)^2)`. Jadi,
`inharmonicity` mengubah letak frekuensi parsial, sedangkan `harmonics` mengubah
kuatnya masing-masing parsial. Fase awal default adalah nol; fase dapat diatur
terpisah dengan `phases`.

Contoh spektrum dengan fundamental kuat dan parsial atas yang makin lemah:

```json
{
  "frequency": 440,
  "harmonics": [1, 0.35, 0.18, 0.08, 0.04],
  "antiAlias": true
}
```

Pada frekuensi dasar `440 Hz`, artinya:

- indeks `0`: `440 Hz` dengan amplitudo relatif `1`;
- indeks `1`: `880 Hz` dengan amplitudo relatif `0.35`;
- indeks `2`: `1320 Hz` dengan amplitudo relatif `0.18`;
- indeks `3`: `1760 Hz` dengan amplitudo relatif `0.08`;
- indeks `4`: `2200 Hz` dengan amplitudo relatif `0.04`.

Nilai `0` meniadakan parsial pada indeks tersebut. Contoh berikut hanya
mempertahankan fundamental dan harmonik ganjil, mendekati bentuk spektrum
`square`:

```json
{
  "harmonics": [1, 0, 0.333, 0, 0.2, 0, 0.143]
}
```

Panduan saat menyusun nilai:

1. Mulai dengan `[1]` untuk nada sinus murni. Tambahkan elemen hanya jika ingin
   menambah warna atau ketajaman suara.
2. Gunakan angka positif yang relatif terhadap fundamental. Sebagai titik awal,
   pertahankan nilai fundamental di `1` dan coba nilai parsial lain antara `0`
   sampai `1`. Ini panduan praktis, bukan batas teknis mutlak.
3. Naikkan amplitudo parsial bawah untuk menambah isi/karakter suara. Naikkan
   parsial yang lebih tinggi untuk menambah kesan terang atau tajam. Banyaknya
   harmonik saja tidak menjamin suara menjadi lebih keras.
4. Ubah sedikit nilai setiap kali, lalu gunakan **Test** untuk mendengarkan
   perbedaannya. Pastikan hasilnya tidak kasar atau terlalu tajam.
5. Semua elemen harus berupa angka JSON. Urutan dan posisi penting: untuk
   menghilangkan harmonik tertentu, isi indeksnya dengan `0` daripada
   menggeser elemen berikutnya. Panjang array menentukan jumlah parsial yang
   dirender.

Renderer menjumlahkan amplitudo parsial, kemudian memproses hasilnya dan
menormalisasi puncak PCM ke `0.9`. Karena itu, mengalikan seluruh elemen
`harmonics` dengan faktor yang sama biasanya tidak mengatur volume akhir; gunakan
`gain` preset atau master gain untuk level instrumen. Untuk one-shot,
`partialDecay[k]` opsional mengatur seberapa cepat parsial pada indeks yang
sama melemah seiring waktu. Nilainya adalah konstanta waktu dalam detik;
semakin kecil nilainya, semakin cepat parsial itu memudar. Jika nilai untuk
suatu indeks tidak ada atau `0`, renderer menggunakan konstanta waktu `1`
detik. Properti ini diabaikan untuk loop.

Jika `antiAlias` bernilai `true`, renderer melewati parsial yang frekuensinya
mencapai `49%` sample rate render atau lebih. Jika tidak diaktifkan, frekuensi
parsial yang terlalu tinggi dapat menimbulkan aliasing. Perhatikan juga
`defaultWaveform`: jika diatur ke nama profil seperti `"saw"` atau `"sine"`,
profil tersebut membangkitkan ulang nilai `harmonics` dan menggantikan amplitudo
yang ditulis manual (panjang `harmonics` menentukan jumlah parsial profil). Untuk
menggunakan spektrum buatan sendiri, hilangkan `defaultWaveform` atau atur ke
`null`/pilihan “Not Specified” di form.

#### Cara Kerja dan Pembuatan `formants`

`formants` adalah array **filter peaking** (filter berbentuk puncak atau
lembah), bukan daftar nada atau harmonik. Setiap elemen mengatur satu filter:

```json
{
  "formants": [
    { "frequency": 700, "qualityFactor": 1.0, "gain": 1.5 },
    { "frequency": 2200, "qualityFactor": 1.4, "gain": -2.0 }
  ]
}
```

| Properti | Arti | Cara memilih |
| --- | --- | --- |
| `frequency` | Frekuensi pusat filter dalam hertz. | Pilih frekuensi positif yang ingin ditekankan atau dikurangi. Nilai `0` dan nilai pada/di atas `49%` sample rate render dilewati. |
| `qualityFactor` | Faktor kualitas yang mengatur lebar filter. | Nilai lebih tinggi membuat puncak/lembah lebih sempit dan terfokus; nilai lebih rendah membuat pengaruhnya lebih lebar. Gunakan nilai positif; renderer membatasi Q efektif minimum ke `0.1`. |
| `gain` | Besar perubahan level di sekitar `frequency`, dalam desibel. | Nilai positif menaikkan area tersebut, nilai negatif menurunkannya, dan `0` tidak mengubahnya. Sebaiknya isi secara eksplisit; jika tidak diisi, renderer menggunakan `+6 dB`. |

Aplikasi menjalankan satu filter peaking RBJ untuk setiap elemen, sesuai urutan
array, langsung pada buffer PCM. Filter-filter itu diterapkan **setelah**
`guitarAmplifier`, **sebelum** `drive` dan `graphicEqualizer`, lalu hasil akhirnya
dinormalisasi. Efek `formants` dengan demikian ikut tercetak ke sampel PAT/SF2;
parameter formant tidak disimpan sebagai kontrol terpisah di header patch.

Berbeda dari `harmonics`, frekuensi `formants[].frequency` adalah frekuensi absolut dan
tidak otomatis mengikuti pitch MIDI. `harmonics` membentuk parsial yang umumnya
berada pada kelipatan frekuensi nada; `formants` kemudian mengubah level di
sekitar frekuensi tetap tersebut. Akibatnya, filter yang sama dapat mengenai
parsial berbeda ketika nada yang dimainkan berubah. Nama `formants` di sini
berarti pewarnaan resonansi umum—bukan model vokal yang menghitung formant
berdasarkan huruf vokal atau pitch.

Cara menyusunnya:

1. Hilangkan properti `formants` atau gunakan array kosong `[]` untuk mulai
   tanpa filter tambahan.
2. Tentukan satu frekuensi yang ingin dibentuk, lalu tambahkan satu elemen
   dengan `frequency`, `qualityFactor`, dan `gain` yang eksplisit.
3. Mulai dengan perubahan kecil, misalnya `gain` sekitar `+1` sampai `+3 dB`
   untuk boost atau `-1` sampai `-3 dB` untuk cut, dan `qualityFactor` sekitar `0.7`–`2`.
   Ini titik awal untuk mendengar efeknya, bukan nilai wajib.
4. Dengarkan hasil dan ubah satu parameter setiap kali. Jika karakter terlalu
   tajam atau seperti resonansi, kurangi besar `gain` atau turunkan `qualityFactor` agar
   pengaruhnya lebih lebar dan tidak terlalu terkonsentrasi.
5. Tambahkan filter berikutnya hanya bila dibutuhkan. Filter diproses serial,
   jadi banyak boost/cut dapat saling memengaruhi.

`frequency` harus berada di bawah `49%` sample rate efektif yang digunakan saat
render; nilai `0` atau frekuensi yang mencapai/melewati batas itu tidak
diterapkan. Pastikan seluruh elemen berisi angka yang valid dan gunakan `gain`
yang moderat. Boost yang terlalu besar dapat menonjolkan resonansi yang tidak
diinginkan; karena `drive` diproses sesudah `formants`, boost besar juga dapat
mendorong tahap saturasi lebih keras.

#### Cara Kerja dan Pembuatan `pluckTransient`

`pluckTransient` menambahkan bunyi pendek pada awal sampel one-shot untuk
meniru sentuhan pick atau kuku pada senar. Komponen ini berupa noise yang
difilter band-pass, bukan nada tambahan atau harmonik tetap. Renderer
mencampurnya ke PCM bersama suara utama; setelah itu transient ikut diproses
oleh tahap berikutnya seperti `brightness`, `guitarAmplifier`, `formants`,
`graphicEqualizer`, dan `highpass`. Pada sampel loop, `pluckTransient`
diabaikan agar bunyi petikan tidak berulang di setiap putaran.

Contoh konfigurasi:

```json
{
  "pluckTransient": {
    "frequency": 5200,
    "qualityFactor": 1,
    "amplitude": 0.06,
    "duration": 0.012,
    "decay": 0.005,
    "type": "pink"
  }
}
```

| Properti | Arti dan pengaruh |
| --- | --- |
| `frequency` | Frekuensi pusat band-pass dalam hertz. Nilai lebih tinggi membuat transient lebih berdesis/cerah; nilai lebih rendah terdengar lebih tebal. Default renderer `2500`. |
| `qualityFactor` | Faktor kualitas filter. Nilai lebih tinggi mempersempit rentang noise di sekitar `frequency`; nilai lebih rendah membuatnya lebih lebar. Default `1`; nilai efektif dibatasi minimum `0.1`. |
| `amplitude` | Amplitudo linear yang ditambahkan ke suara utama, bukan desibel. Default `0.03`. Naikkan perlahan; nilai berlebihan bisa terdengar seperti klik atau desis. |
| `duration` | Lama noise dibuat, dalam detik. Default `0.012`; jumlah sampel dibatasi agar tidak melewati panjang sampel one-shot. |
| `decay` | Konstanta waktu envelope eksponensial, dalam detik. Nilai lebih kecil membuat transient cepat hilang. Default-nya `45%` dari `duration`. |
| `type` | Warna noise: `"white"`, `"pink"`, atau `"brown"`. Default untuk `pluckTransient` adalah `"pink"`. |

Cara menyusunnya:

1. Tambahkan objek `pluckTransient` pada preset melodi one-shot; hapus
   propertinya jika tidak memerlukan bunyi petikan tambahan.
2. Mulai dengan `frequency` sekitar `3000–6000` Hz, `qualityFactor` sekitar `0.7–1.5`,
   `amplitude` sekitar `0.02–0.08`, `duration` sekitar `0.006–0.02` detik, dan
   `decay` yang lebih pendek atau mendekati durasi. Rentang ini hanya titik
   awal untuk eksperimen.
3. Naikkan `frequency` untuk petikan yang lebih terang, atau turunkan untuk bunyi
   petikan yang lebih bulat. Naikkan `qualityFactor` jika noise terlalu menyebar; turunkan
   `qualityFactor` jika transient terlalu tipis atau terlalu terfokus.
4. Atur `amplitude` untuk level transient dan `decay` untuk kecepatan hilangnya
   bunyi. `duration` membatasi panjang noise yang dibuat, sedangkan `decay`
   membentuk envelope-nya; keduanya bukan parameter yang sama.
5. Dengarkan pada beberapa nada. Jika terdengar seperti klik, desis, atau
   terlalu kasar, kurangi `amplitude`, pendekkan `duration`/`decay`, atau ubah
   `frequency` dan `qualityFactor`.

Default kode adalah `frequency: 2500`, `qualityFactor: 1`, `amplitude: 0.03`,
`duration: 0.012` detik, dan `type: "pink"`. Jika suatu nilai numerik tidak
ada atau bernilai `0`, renderer memakai default tersebut (untuk `decay`,
default-nya dihitung dari `duration`). Dengan demikian, untuk menonaktifkan
transient, hilangkan seluruh properti `pluckTransient`, bukan hanya mengatur
`amplitude` ke `0`.

#### Cara Kerja dan Pembuatan `attackBoost`

`attackBoost` menguatkan seluruh isi PCM pada bagian awal sampel one-shot,
bukan hanya lapisan noise dari `attackNoise` atau `pluckTransient`. Efek ini
diterapkan setelah transient dan suara harmonik utama dirender, tetapi sebelum
filter brightness, formant, equalizer, dan normalisasi akhir. Tujuannya adalah
memperbesar rasio serangan terhadap sustain atau ekor, misalnya pada piano
perkusi yang tombolnya harus terdengar tegas.

Formatnya:

```json
{
  "loop": false,
  "attackBoost": {
    "duration": 0.09,
    "gain": 4
  }
}
```

| Properti | Arti dan batas |
| --- | --- |
| `duration` | Lama jendela penguatan di awal sampel, dalam detik. Nilai efektif dibatasi `0.001`–`0.5` detik; default `0.05` detik. |
| `gain` | Faktor pengali awal suara. Nilai efektif dibatasi minimum `1`, sehingga pengaturan ini hanya menguatkan awal dan tidak melemahkannya; default `1` (tidak ada penguatan). |

Pada setiap sampel dalam jendela `duration`, renderer memakai envelope
peluruhan eksponensial: pengali dimulai mendekati `gain` dan turun menuju `1`
menjelang akhir jendela. `gain: 4` misalnya berarti suara pada bagian paling
awal dibuat sekitar empat kali lebih besar sebelum normalisasi akhir, lalu
pengaruhnya berkurang secara bertahap. Nilai ini bukan desibel dan bukan level
sustain. Nilai aktual setelah normalisasi dipengaruhi pula oleh `gain`,
`harmonics`, `envelope`, dan seluruh stage pemrosesan PCM.

Properti ini hanya berlaku pada preset one-shot. Jika `loop: true`,
`attackBoost` dilewati agar penguatan awal tidak mengubah setiap siklus loop.
Untuk loop, gunakan `loopAttack`, `loopAttackNoise`, atau `envelope` sesuai karakter
yang ingin dibentuk.

Cara menyusunnya:

1. Mulai dari `duration: 0.05`–`0.08` detik dan `gain: 2`–`4`.
2. Gunakan jendela pendek untuk serangan perkusi yang tajam. Gunakan jendela
   lebih panjang untuk membuat frase awal lembut atau instrumen padat lebih
   menonjol pada onset.
3. Jika onset terlalu keras tetapi panjang sustain tidak berubah, perpendek
   `duration` atau turunkan `gain`. Jika attack masih terlalu pelan, perpanjang
   jendela sedikit dan naikkan `gain` bertahap.
4. Hilangkan properti `attackBoost` untuk mengembalikan level awal ke perilaku
   preset biasa. Untuk piano Bright Piano bawaan, nilai `duration: 0.09`,
   `gain: 4` digunakan untuk mempertahankan serangan hammer yang dominan
   sambil membiarkan decay dan release jatuh lebih cepat.

Contoh Bright Piano:

```json
{
  "loop": false,
  "envelope": {
    "attack": 0.001,
    "decay": 0.42,
    "sustain": 0,
    "release": 0.12
  },
  "attackBoost": {
    "duration": 0.09,
    "gain": 4
  }
}
```

#### Cara Kerja dan Pembuatan `envelope`

`envelope` mengatur perubahan amplitudo dari awal sampai akhir sampel **one-shot**
seperti piano atau bunyi petik. Renderer mengalikan bentuk gelombang dengan
kurva envelope ini saat membuat PCM. Karena kurva menjadi bagian dari sampel
hasil render, envelope one-shot berjalan mengikuti waktu sampel dan tidak
menunggu MIDI note-off.

Contoh struktur lengkap:

```json
{
  "loop": false,
  "length": 22050,
  "envelope": {
    "attack": 0.01,
    "decay": 0.5,
    "sustain": 0.2,
    "release": 0.15
  }
}
```

`length` pada contoh berarti satu detik pada sample rate acuan `22050 Hz`.
Sesuaikan `length` atau durasi render agar cukup panjang untuk bagian decay
dan release yang diinginkan.

| Nilai | Satuan | Fungsi |
| --- | --- | --- |
| `attack` | Detik | Waktu fase attack di awal sampel. Amplitudo naik secara eksponensial dari hampir nol menuju puncak. Nilai lebih kecil membuat onset lebih cepat; ini tidak mengatur volume puncak. |
| `decay` | Detik | Lama fase decay setelah attack. Amplitudo turun secara eksponensial dari puncak menuju level sustain. Nilai lebih kecil membuat penurunan lebih cepat. |
| `sustain` | Rasio amplitudo `0–1` | Level yang dituju dan dipertahankan setelah fase decay. `0` berarti hening setelah decay; `0.5` berarti setengah amplitudo linear, bukan setengah daya. |
| `release` | Detik | Lama pelepasan pada ujung sampel one-shot. Renderer mulai menerapkannya `release` detik sebelum sampel berakhir, lalu mengurangi amplitudo secara eksponensial. |

#### Urutan kerja envelope one-shot

1. **Attack (`attack`)** — sejak waktu `t = 0`, amplitudo naik mengikuti kurva
   eksponensial. Ketika fase ini selesai, renderer memulai decay dari puncak.
   Jadi, `attack` mengubah kecepatan onset, bukan menambahkan gain ke puncak.
2. **Decay (`decay`)** — setelah attack, level bergerak dari puncak menuju `sustain`.
   Di akhir fase, renderer menetapkan level tepat ke `sustain`. Karena kurva
   eksponensial sudah sangat dekat tetapi belum selalu tepat di `sustain`, transisi
   di batas fase dapat memiliki perubahan kecil.
3. **Sustain (`sustain`)** — level ini dipertahankan sampai bagian release dimulai.
   Pada sampel yang pendek, release dapat dimulai sebelum decay selesai;
   bagian sustain mungkin tidak sempat tercapai.
4. **Release (`release`)** — dihitung dari durasi total sampel, bukan dari saat
   pengguna melepas tombol. Selama fase ini envelope release mengalikan
   envelope yang sedang berjalan. Di akhir jendela release, amplitudo tinggal
   sekitar `5%` dari level saat release dimulai, lalu sampel berakhir.

Nilai `attack`, `decay`, dan `release` adalah waktu dalam detik, tetapi fase decay bukan
penurunan linear yang mencapai sustain hanya berdasarkan interpolasi waktu.
Renderer menggunakan konstanta waktu eksponensial sekitar sepertiga durasi fase
(`a / 3` atau `d / 3`), dengan batas minimum `0.001` detik. Karena batas ini,
`attack` yang lebih pendek dari kira-kira `0.003` detik dapat menghasilkan onset
yang sangat tajam dan tidak mengikuti kurva sampai puncak secara mulus.

#### Membuat dan menyesuaikan `envelope`

Pastikan objek memiliki keempat nilai agar kontur mudah dipahami:

```json
"envelope": {
  "attack": 0.008,
  "decay": 0.35,
  "sustain": 0.18,
  "release": 0.12
}
```

Cara mengatur:

1. Mulai dengan attack pendek (`attack` sekitar `0.005–0.03` detik) untuk bunyi
   berawal tegas, atau perpanjang untuk onset yang lebih lembut. Perubahan
   `attack` mengubah durasi/karakter onset; jangan mengubahnya jika hanya ingin
   mengatur perbandingan level attack dan sustain.
2. Atur `decay` untuk menentukan seberapa cepat suara turun setelah puncak.
   `decay` yang panjang tidak otomatis membuat sustain lebih keras; level akhirnya
   ditentukan oleh `sustain`.
3. Turunkan `sustain` untuk membuat bagian sustain lebih pelan relatif terhadap
   puncak; naikkan `sustain` untuk suara yang lebih rata dan bertahan. `sustain` tidak
   mengubah frekuensi atau harmonik, tetapi perubahan level sepanjang waktu
   dapat mengubah kesan suara.
4. Atur `release` untuk panjang ekor pada ujung sampel. Pastikan sampel cukup panjang
   agar release tidak mulai terlalu dini. Untuk one-shot, memperpanjang `release`
   tidak menunggu MIDI note-off.
5. Dengarkan hasil setelah dirender. `gain` preset mengubah level keseluruhan,
   sedangkan `envelope.sustain` mengubah level sustain relatif terhadap puncak. Untuk
   menambah penekanan attack tanpa mengubah kurva `attack`, gunakan `attackBoost`
   secara hati-hati; parameter itu memodifikasi PCM awal secara terpisah dari
   `envelope`.

**Perbedaan dengan preset loop:** renderer tidak memakai `envelope.attack`, `envelope.decay`, atau
`envelope.sustain` sebagai kurva playback loop. Untuk mengatur envelope volume GUS pada
loop, gunakan `patchEnvelope`. Nilai `envelope.release` masih dapat dipakai untuk
memperkirakan panjang ekor loop bila `tailCycles` tidak ditentukan. Lihat
[Cara Kerja dan Pembuatan `patchEnvelope`](#cara-kerja-dan-pembuatan-patchenvelope).

#### Cara Kerja dan Pembuatan `patchEnvelope`

`patchEnvelope` mengisi data **envelope volume playback GUS** pada header sampel
PAT. Properti ini berbeda dari `envelope`: `envelope` berisi parameter dalam detik/rasio
yang digunakan renderer saat membentuk PCM one-shot, sedangkan
`patchEnvelope.rates` dan `patchEnvelope.offsets` adalah nilai byte mentah yang
diteruskan ke player untuk envelope sampel loop.

Strukturnya harus memiliki dua array berpasangan, masing-masing berisi tepat
enam bilangan bulat `0–255`:

```json
{
  "loop": true,
  "patchEnvelope": {
    "rates":   [63, 195, 63, 71, 63, 63],
    "offsets": [246, 234, 234, 0, 0, 0]
  }
}
```

Setiap indeks `0–5` adalah satu titik/segmen envelope: `offsets[i]` menentukan
level target pada titik itu, sedangkan `rates[i]` menentukan laju perpindahan
GUS menuju level tersebut. Offset `0` adalah level terendah dan `255` level
tertinggi. `rates` bukan durasi dalam detik: nilainya merupakan kode byte
envelope GUS, sehingga jangan mengubah nilai detik dari `envelope` secara langsung
menjadi `rates`. Perilaku dan kurva waktu akhirnya mengikuti interpretasi
player GUS.

Pada generator ini, jika sampel dirender sebagai loop, `ProjectPatchGenerator`
menyalin kedua array ke data sampel dan `GusPatchEncoder` menulis enam byte
`rates` lalu enam byte `offsets` ke header PAT. Flag loop/envelope juga ditulis
agar player memakai envelope tersebut saat memainkan sampel. Jika
`patchEnvelope` tidak diisi, generator memakai default loop:
`rates: [9, 0, 0, 69, 0, 0]` dan
`offsets: [255, 255, 255, 0, 0, 0]`.

**Batasan penting:** custom `patchEnvelope` hanya ditulis untuk sampel yang
benar-benar ber-loop. Untuk sampel one-shot, encoder saat ini menulis nilai
envelope tetap pada header dan mengabaikan array `patchEnvelope`; bentuk
amplitudo one-shot dibuat dari `envelope` ketika PCM dirender. Jadi, untuk
memperpendek decay/release one-shot, ubah `envelope` (atau properti pembentuk PCM
lainnya), bukan `patchEnvelope`.

Cara membuat atau mengubahnya:

1. Pastikan sampel memang loop dan `loop` aktif. Tanpa loop, custom array tidak
   akan digunakan encoder.
2. Mulai dari `patchEnvelope` preset loop yang sudah terdengar baik pada player
   sasaran. Struktur byte ini bergantung pada format dan implementasi GUS;
   contoh di atas menunjukkan bentuk array yang valid, bukan kurva universal
   untuk semua instrumen.
3. Pertahankan enam nilai di masing-masing array, dalam urutan yang sama.
   Gunakan integer `0–255`; jangan memakai detik, desibel, pecahan, atau nilai
   di luar rentang byte.
4. Ubah satu nilai `rates` atau `offsets` setiap kali, lalu uji dengan menahan
   nada dan melepasnya. Offset mengubah level tujuan, sedangkan rate mengubah
   laju gerak menuju tujuan. Dengarkan hasil di player yang akan digunakan,
   karena dukungan dan interpretasi envelope dapat berbeda antar-player.
5. Untuk sampel one-shot, bentuk amplitudo saat render dengan `envelope`. Untuk
   loop, `loopAttack`/`loopAttackNoise` membentuk bagian awal PCM dan
   `tailCycles` mengatur panjang ekor render; `envelope.release` dapat menjadi sumber
   panjang tail default. Properti-properti itu tidak menggantikan envelope
   playback GUS dari `patchEnvelope`.

#### Cara Kerja dan Pembuatan `loopAttackNoise`

`loopAttackNoise` menambahkan bunyi pink-noise pendek sebagai transien awal
pada sampel loop. Renderer membangkitkan noise, memberi peluruhan eksponensial,
lalu menambahkannya ke PCM setelah nada utama dirender. Transien berada di
bagian awal sampel sebelum `loopStart`; saat player mengulang bagian sustain,
transien ini tidak ikut berulang. Properti ini hanya dipakai jika sampel
benar-benar loop (`loop: true`). Untuk sampel one-shot, gunakan `attackNoise`.

Formatnya:

```json
{
  "loop": true,
  "loopStartSeconds": 0.04,
  "loopEndSeconds": 0.5,
  "loopAttackNoise": {
    "amplitude": 0.08,
    "duration": 0.012
  }
}
```

- `amplitude` adalah amplitudo linear relatif yang ditambahkan ke PCM, bukan dB.
  Nilai lebih besar menghasilkan transien lebih kuat; mulai rendah agar noise
  tidak menutupi nada.
- `duration` adalah panjang noise dalam detik. Nilai lebih lama menghasilkan
  transien yang lebih panjang. Jika tidak diberikan atau bernilai `0`, renderer
  memakai default `0.015` detik.
- Noise selalu pink-noise; properti ini tidak menyediakan pilihan `type`,
  frekuensi pusat, atau band-pass.

Panjang aktual transien dibatasi oleh panjang sampel dan jarak dari awal sampel
ke `loopStart`. Jika `loopStart` terlalu dekat dengan awal, burst akan dipotong
meskipun `duration` lebih panjang. Beri ruang sebelum loop setidaknya sepanjang
transien yang diinginkan. Nilai contoh `loopStartSeconds: 0.04` menyediakan
sekitar 40 ms sebelum loop dimulai, cukup untuk burst 12 ms.

Cara menyetelnya:

1. Pastikan `loop: true` dan wilayah loop valid. Jika tidak ada jarak sebelum
   `loopStart`, `loopAttackNoise` tidak akan terdengar atau akan terpotong.
2. Mulai dengan `duration` sekitar `0.008–0.020` detik dan `amplitude` kecil, misalnya
   `0.03–0.10`. Ini hanya kisaran awal untuk dicoba, bukan batas renderer.
3. Naikkan `amplitude` sedikit demi sedikit sampai serangan terasa jelas, lalu atur
   `duration` agar transien cukup pendek dan tidak terdengar seperti desis
   panjang. Dengarkan dengan tombol **Test**.
4. `loopAttackNoise` berbeda dari `loopAttack`: `loopAttack` membuat fade-in
   nada sintetis, sedangkan `loopAttackNoise` menambahkan noise acak. Keduanya
   dapat digunakan bersama. `loopFadeIn: false` menonaktifkan fade-in dan
   `loopAttack`, tetapi tidak menonaktifkan `loopAttackNoise`.
5. Untuk mematikan lapisan ini, hapus properti `loopAttackNoise`. Jangan
   mengandalkan `"amplitude": 0`: implementasi memakai nilai default `0.1` ketika
   `amplitude` nol atau tidak diisi.

#### Cara Kerja dan Pembuatan `guitarAmplifier`

`guitarAmplifier` memberi warna preamp, distorsi, dan filter kabinet pada PCM hasil
sintesis melodi. Efek ini dirender sebelum sampel ditulis ke berkas PAT, jadi
suara yang sudah diproses tersimpan sebagai data audio sampel. Urutannya:

1. `preampCutoff` menerapkan high-pass sebelum distorsi.
2. Sinyal dikalikan `drive` dan digeser oleh `bias`, lalu diproses oleh
   saturasi soft-clipping (`tanh`) dan hard-clipping sesuai nilai `clip`.
3. `mix` mencampur sinyal asli dengan hasil distorsi.
4. `cabinetCutoff` menerapkan low-pass pada hasilnya.
5. `bass`, `middle`, dan `treble` membentuk tone stack setelah filter kabinet.
   `midFrequency` memilih titik pusat band `middle`.
6. `presence` menerapkan peaking EQ setelah tone stack, terpusat di `3500` Hz
   dengan Q `0,8`.

Properti ini digunakan pada jalur sintesis melodi biasa. Cabang
`renderMode: "drum"` kembali lebih awal dan tidak menjalankan tahap
`guitarAmplifier`. Pada jalur melodi, setelah `guitarAmplifier` renderer menerapkan
`formants`, lalu `drive` (soft clipping), sehingga kedua efek distorsi itu
dapat saling menambah.

| Parameter | Cara kerja |
| --- | --- |
| `enabled` | Boolean untuk mengaktifkan atau menonaktifkan seluruh stage `guitarAmplifier`. Jika `false`, tahap preamp, distorsi, dan filter kabinet dilewati; nilai bawaan adalah aktif ketika objek `guitarAmplifier` ada. |
| `character` | Kontrol gabungan opsional dengan rentang `0`–`1`. Nilai `0,5` mempertahankan setelan amplifier lain pada preset; nilai lebih rendah menghasilkan karakter lebih hangat/halus dan nilai lebih tinggi lebih terang/agresif. Kontrol ini menyesuaikan drive, campuran efek, clipping, dan cutoff preamp/kabinet secara bersamaan. Jika tidak diisi, perilakunya sama dengan `0,5`. |
| `preampCutoff` | Frekuensi cutoff high-pass dalam hertz sebelum distorsi. Nilai positif mengurangi frekuensi rendah; `0` atau tidak diisi menonaktifkannya. |
| `drive` | Pengali sinyal sebelum distorsi; nilai lebih besar menghasilkan saturasi dan harmonik lebih kuat. Default `1`, rentang editor `0,1`–`10`, dan minimum efektif renderer `0,1`. Ini bukan kontrol volume akhir. |
| `bias` | Menggeser sinyal sebelum saturasi. Pergeseran dasar dikoreksi setelahnya; nilai selain nol membuat bentuk distorsi lebih asimetris. Default `0`, rentang editor `-1`–`1`. |
| `clip` | Campuran soft-clipping dan hard-clipping, dibatasi `0`–`1`: `0` hanya soft-clipping, `1` hanya hard-clipping. |
| `mix` | Campuran sinyal asli dan hasil distorsi, dibatasi `0`–`1`: `0` asli, `1` seluruhnya hasil efek. Default `1`. |
| `cabinetCutoff` | Frekuensi cutoff low-pass dalam hertz setelah distorsi. Nilai positif meredam frekuensi tinggi; `0` atau tidak diisi menonaktifkannya. Rentang editor `100`–`20000` Hz. |
| `bass` | Gain peaking EQ di `120` Hz (Q `0,7`) setelah filter kabinet. Rentang `-12`–`12` dB; default `0` melewati band. |
| `middle` | Gain peaking EQ di frekuensi `midFrequency` (Q `0,8`). Rentang `-12`–`12` dB; default `0` melewati band. |
| `midFrequency` | Titik pusat band `middle`, rentang `400`–`2500` Hz; default `850` Hz. |
| `treble` | Gain peaking EQ di `6000` Hz (Q `0,7`) setelah filter kabinet. Rentang `-12`–`12` dB; default `0` melewati band. |
| `presence` | Gain peaking EQ di `3500` Hz (Q `0,8`) setelah tone stack. Nilai positif menambah bite/kejernihan upper-mid, nilai negatif menguranginya. Rentang editor `-12`–`12` dB; default renderer `0` dB, yang melewati filter. |

Contoh:

```json
{
  "guitarAmplifier": {
   "enabled": true,
   "preampCutoff": 80,
   "drive": 1.8,
   "bias": 0,
   "clip": 0.1,
   "mix": 0.35,
   "cabinetCutoff": 6500,
   "bass": 0,
   "middle": 0,
   "midFrequency": 850,
   "treble": 0,
   "presence": 1
  }
}
```

Preset amplifier bawaan menyediakan tone stack dan `presence` di semua genre
(54 konfigurasi pada 10 set preset melodi). Nilai tone stack awal untuk
Overdriven Guitar (program 29) adalah `bass: 1,5`, `middle: 2,5`,
`midFrequency: 850`, dan `treble: 1`; untuk Distortion Guitar (program 30)
adalah `bass: -1,5`, `middle: 1,5`, `midFrequency: 1200`, dan `treble: 2`.
Profil lain mulai dari gain `0` dB. `presence` mulai dari `1` dB untuk gitar
clean/profil lain, `1,5` dB untuk program 29, dan `3` dB untuk program 30.
Nilai-nilai ini titik awal eksperimen, bukan target yang telah divalidasi
secara audio. Jika kontrol gain dihilangkan dari preset kustom, renderer
menggunakan `0` dB; `midFrequency` memakai default `850` Hz. Nilai di luar
rentang yang tercantum ditolak.
Tone stack ini diproses saat sampel PAT dibuat dan tidak bergantung pada
velocity MIDI.

Untuk menyetel efek, mulai dari `bias: 0`, `clip: 0`, dan `mix` rendah
(misalnya `0.2`–`0.4`), lalu naikkan `drive` sedikit demi sedikit. Naikkan
`clip` jika menginginkan karakter hard-clipping yang lebih jelas. Gunakan
`preampCutoff` hanya jika frekuensi rendah membuat distorsi terlalu tebal;
turunkan `cabinetCutoff` jika suara terlalu tajam. Dengarkan hasil di player
yang dituju, sebab nilai yang sama dapat terasa berbeda pada waveform dan
pitch yang berbeda.

Preset melodi bawaan pada katalog GM dan Dangdut yang memakai `guitarAmplifier`:

| Program GM (indeks mulai 0) | Instrumen |
| --- | --- |
| `27` | Electric Clean Guitar |
| `29` | Overdriven Gtr |
| `30` | Distortion Gtr |

Ketiga preset memiliki stage `guitarAmplifier` yang dapat dikendalikan penuh dari
objek preset. Electric Clean memakai distorsi ringan dengan `mix: 0,15`,
Overdriven memakai gain rendah dan campuran dry/wet yang tipis, sedangkan
Distortion memakai `drive: 3`, `mix: 0,85`, dan campuran hard-clipping kecil.
Contoh konfigurasi preset GM saat ini:

```json
// Electric Clean Guitar, program 27
"guitarAmplifier": {
  "enabled": true,
  "drive": 1,
  "bias": 0,
  "mix": 0.15,
  "clip": 0,
  "preampCutoff": 75,
  "cabinetCutoff": 15000,
  "bass": 0,
  "middle": 0,
  "midFrequency": 850,
  "treble": 0,
  "presence": 1
}

// Overdriven Guitar, program 29
"guitarAmplifier": {
  "enabled": true,
  "character": 0.5,
  "drive": 1.05,
  "bias": 0,
  "mix": 0.12,
  "clip": 0,
  "preampCutoff": 35,
  "cabinetCutoff": 6200,
  "bass": 1.5,
  "middle": 2.5,
  "midFrequency": 850,
  "treble": 1,
  "presence": 1.5
}

// Distortion Guitar, program 30
"guitarAmplifier": {
  "enabled": true,
  "character": 0.5,
  "drive": 3,
  "bias": 0,
  "mix": 0.85,
  "clip": 0.15,
  "preampCutoff": 100,
  "cabinetCutoff": 7500,
  "bass": -1.5,
  "middle": 1.5,
  "midFrequency": 1200,
  "treble": 2,
  "presence": 3
}
```

Pada preset program 29 (Overdriven Guitar) dan 30 (Distortion Guitar), preset
GM dan Dangdut menyediakan `character` agar karakter amplifier dapat diubah
dengan satu kontrol. Jika properti ini tersedia, Form menampilkan slider
**Character** (0–100%) bersama parameter `guitarAmplifier` lainnya, seperti
`enabled`, `drive`, `bias`, `clip`, `mix`, dan cutoff preamp/kabinet. Slider
mengubah karakter secara gabungan; kontrol teknis tetap bisa disesuaikan
terpisah dari Form atau mode JSON. Posisi 50% mempertahankan setelan amplifier
masing-masing preset, sedangkan ujung slider mengarah ke karakter hangat/halus
atau terang/agresif. Nilai `character` di JSON tetap berupa rentang `0`–`1`.

Untuk konfigurasi `guitarAmplifier` tanpa `character`, Form tetap menampilkan
parameter numerik dan Boolean, tetapi slider karakter tidak tersedia sampai
properti tersebut ditambahkan di JSON. `enabled: false` dapat digunakan untuk
membandingkan sumber gitar asli dengan versi yang melewati amplifier,
sedangkan `mix: 0` dapat digunakan untuk mengubah stage menjadi bypass tanpa
menghapus konfigurasi lainnya.

Katalog kedua mode tersebut memakai daftar instrumen yang sama untuk efek ini.
Beberapa berkas profil pada `JSGUS/distortion/` juga menyertakan konfigurasi
`guitarAmplifier`; berkas-berkas itu adalah preset efek distorsi, bukan instrumen
tambahan dalam daftar di atas.

#### Cara Kerja dan Pembuatan `lowRegisterLayer`

Jika `lowRegisterLayer` lebih besar dari nol, renderer menambahkan salinan
harmonik dengan frekuensi setengah nada utama (satu oktaf lebih rendah) ke PCM.
Efek penuh diterapkan pada frekuensi dasar sampai C3 (`130,81278265 Hz`), lalu
gain dikurangi secara halus hingga nol pada C4 (`261,6255653 Hz`). Kurva
smoothstep satu oktaf ini menghindari perpindahan mendadak dan menjaga agar
lapisan tidak mengubah karakter register tinggi. Gain adalah pengali amplitudo
linear `0`–`1`; jika properti tidak ada atau bernilai `0`, lapisan nonaktif.

Secara opsional, `lowRegisterHarmonics` menentukan amplitudo parsial pada
register rendah secara independen dari `lowRegisterLayer`. Profil ini digunakan
penuh sampai C3 dan bercampur kembali ke `harmonics` dengan kurva smoothstep hingga
C4. Bobot transisi memiliki kemiringan nol pada kedua ujungnya, sehingga tidak
ada perpindahan mendadak saat melewati cutoff. Properti ini hanya mengubah
spektrum nada utama; lapisan oktaf bawah hanya ditambahkan jika
`lowRegisterLayer` bernilai lebih dari nol. Tanpa `lowRegisterHarmonics`,
renderer memakai `harmonics` yang sudah ada.

Contoh:

```json
{
  "harmonics": [1, 0.3, 0.1],
  "lowRegisterLayer": 0.18,
  "lowRegisterHarmonics": [0.2, 0.5, 0.25]
}
```

Pada sampel loop, renderer menyesuaikan jumlah siklus agar lapisan oktaf bawah
tetap berulang dengan fase yang konsisten. Kontrol harmonik register rendah ini
tersedia pada generator JavaScript, Python, PHP, C++, Go, Rust, Kotlin, dan
C/WASM. `lowRegisterDecay` tersedia pada generator JavaScript, Python, PHP,
C++, Go, Rust, dan C/WASM; renderer Kotlin saat ini belum menerapkannya.

#### Cara Kerja dan Pembuatan `lowRegisterDecay`

`lowRegisterDecay` mengatur durasi fase decay envelope pada render one-shot
melodi biasa; properti ini tidak berlaku untuk `renderMode: "drum"`. Nilainya
berupa angka finite non-negatif dalam detik. Renderer
menginterpolasikannya dengan `envelope.decay` memakai kurva smoothstep yang sama
dengan profil harmonik register rendah: nilai penuh berlaku pada atau di bawah
C3 (`130,81 Hz`), lalu beralih halus hingga `envelope.decay` berlaku penuh pada
atau di atas C4 (`261,63 Hz`).

Contoh:

```json
{
  "envelope": {
    "attack": 0.005,
    "decay": 0.4,
    "sustain": 0,
    "release": 0.2
  },
  "lowRegisterDecay": 0.7
}
```

Contoh tersebut mempertahankan decay `0,4` detik pada nada C4 ke atas dan
menggunakan decay `0,7` detik pada nada C3 ke bawah; nada di antaranya memakai
nilai interpolasi. Properti ini hanya mengubah lama/kurva decay, bukan nilai
`envelope.sustain`, attack, atau release. Jika `lowRegisterDecay` tidak ada,
perilaku preset tetap mengikuti `envelope.decay`. Untuk preset loop, decay
envelope one-shot tidak digunakan sehingga properti ini diabaikan; gunakan
`patchEnvelope` untuk envelope playback GUS.

#### Fungsi Penangan Properti Melodi

Fungsi berikut berada di `JSGUS/ProjectPatchGenerator.js`. Nama fungsi
menunjukkan titik kode yang membaca atau meneruskan properti; beberapa
properti diproses oleh lebih dari satu fungsi.

| Properti | Fungsi yang menangani |
| --- | --- |
| `gain` (koleksi melodi) | `InstrumentLibrary._buildMelodic()` memvalidasi dan menyimpan master gain; `ProjectPatchGenerator.generate()` mengalikannya dengan `preset.gain`. |
| `program` | `InstrumentLibrary._buildMelodic()` memvalidasi dan menyusun indeks program; `InstrumentLibrary.findMelodic()` mencari instrumen; `ProjectPatchGenerator.generate()` memilih program yang dirender. |
| `family` | `InstrumentLibrary._buildMelodic()` memvalidasi teks kategori. Properti ini tidak mengubah sintesis audio. |
| `name`, `shortName`, `description` | `InstrumentLibrary._buildMelodic()` memvalidasi metadata; `ProjectPatchGenerator.generate()` menyalurkannya ke hasil dan objek patch. `GusPatchEncoder.encode()` menulis nama yang diberikan pemanggil, tetapi tidak menerima `description` dan menggunakan teks header tetap `Generated by Planetbiru Instrument Creator`. |
| `gmName` | `PresetCatalog.load()` memastikan nilai tersedia; `GusPatchApp.updatePresetEditor()` menampilkannya sebagai informasi General MIDI. Properti ini tidak diteruskan ke renderer. |
| `preset` | `InstrumentLibrary._buildMelodic()` memvalidasi objeknya; `ProjectPatchGenerator.generate()` memilih dan meneruskannya ke `MelodicRenderer.render()`. |
| `zones` | `ProjectPatchGenerator.getPitchRanges()` memproses zona sampai mencakup MIDI 0–127, memotong zona yang melewati batas, atau memperlebar zona terakhir jika jumlahnya kurang. Jika override tidak tersedia, fungsi memakai profil berdasarkan program. |
| `mute`, `gain` | `ProjectPatchGenerator.generate()` menghitung gain keluaran sebelum PCM dikonversi ke signed 16-bit. |
| `defaultWaveform` | `ProjectPatchGenerator.generate()` memilih profil waveform; `ProjectPatchGenerator.waveformHarmonics()` membentuk amplitudo harmoniknya. |
| `frequency` | `ProjectPatchGenerator.generate()` memilih frekuensi root; `MelodicRenderer.render()` menggunakannya sebagai frekuensi dasar atau frekuensi referensi. |
| `tuningOffsetCents` | Generator menyesuaikan frekuensi root sampel PAT agar semua nada preset dimainkan dengan offset tuning yang diminta. |
| `lowRegisterLayer`, `lowRegisterHarmonics`, `lowRegisterDecay` | `MelodicRenderer.render()` memvalidasi properti register rendah, mencampur profil harmonik dan decay dari C3 ke C4, serta menyesuaikan jumlah siklus loop saat lapisan oktaf aktif untuk kesinambungan fase. |
| `sampleRate` | Properti ini tidak dipakai dari preset melodi oleh jalur `generate()`. Opsi generator ditetapkan oleh `ProjectPatchGenerator.constructor()` dan diteruskan ke `MelodicRenderer.constructor()`. |
| `length`, `duration` | `MelodicRenderer.render()` menentukan panjang one-shot melodi; `ProjectPatchGenerator.generate()` meneruskan durasi efektif. Untuk `renderMode: "drum"`, `DrumRenderer.constructor()` menghitung panjang dasar dari `duration`; `DrumRenderer.render()` dapat memperpanjang PCM dengan `onsetDelay`. |
| `harmonics`, `phases`, `antiAlias`, `inharmonicity`, `partialDecay`, `pluckPosition` | `MelodicRenderer.render()` membentuk parsial, fase awal, penyaringan alias, peregangan parsial, peluruhan harmonik, dan spektrum posisi petikan. |
| `phaseScale` | Tidak dibaca oleh renderer. Fase tiap harmonik diatur melalui `phases`. |
| `envelope` | `MelodicRenderer.render()` memberikan envelope ke `MelodicRenderer._envelope()` untuk one-shot; pada loop, `envelope.release` juga dapat menentukan panjang tail default. |
| `loop`, `cycleSamples`, `cycles`, `loopSkip`, `tailCycles`, `loopStartSeconds`, `loopEndSeconds` | `MelodicRenderer.constructor()` menetapkan mode loop; `MelodicRenderer.render()` menentukan periode, panjang, dan batas loop. Waktu mulai/akhir dapat mengatur loop reguler maupun loop `renderMode: "drum"`. |
| `loopCrossfadeSeconds` | Cabang `renderMode: "drum"` pada `MelodicRenderer.render()` membatasi panjang crossfade dan menyambung ulang wilayah loop. |
| `loopAttack`, `loopAttackNoise`, `attackNoise`, `loopFadeIn` | `MelodicRenderer.render()` menentukan fade/transient awal; `loopAttackNoise` memakai pink-noise sebelum `loopStart`, sedangkan `attackNoise` untuk one-shot. `loopFadeIn` meniadakan fade loop dan `loopAttack`, tetapi tidak meniadakan noise transien. |
| `attackBoost` | Untuk sampel one-shot, `MelodicRenderer.render()` memperbesar sampel pada jendela awal menurut `duration` dan `gain`, dengan envelope eksponensial yang turun mendekati pengali `1`; pengaturan ini dilewati untuk loop. Implementasi JS, PHP, dan Python menggunakan batas serta bentuk penguat yang sama. |
| `sustainLoop`, `patchEnvelope` | `ProjectPatchGenerator.generate()` menyalin envelope ke metadata sampel loop; `GusPatchEncoder.encode()` menulis enam `rates` dan enam `offsets` hanya untuk sampel loop. Untuk one-shot, encoder memakai nilai header tetap dan kontur amplitudo berasal dari `envelope` yang dirender ke PCM. |
| `noise`, `noiseOnly`, `lowNoise` | `MelodicRenderer.render()` mencampur noise dengan suara; `MelodicRenderer._buildLoopNoise()` membuat siklus pink-noise atau brown-noise untuk loop. Dalam `renderMode: "drum"`, noise diteruskan ke `DrumRenderer`. |
| `frequencyModulation`, `detune`, `vibrato`, `vibratoOnset`, `pitchScoop` | `MelodicRenderer.render()` menerapkan modulasi, detuning, vibrato, dan tekukan pitch pada PCM sesuai mode loop/one-shot. Vibrato loop juga dipetakan menjadi metadata oleh `ProjectPatchGenerator.generate()`. |
| `tremolo` | `MelodicRenderer.render()` menerapkan tremolo loop pada PCM; `ProjectPatchGenerator.generate()` memetakan parameternya ke rentang byte GUS; `GusPatchEncoder.encode()` menulis nilai tersebut ke header sampel. |
| `pluckTransient` | Untuk one-shot, `MelodicRenderer.render()` membuat noise band-pass dengan `GUSPatchGenerator.bandpassNoise()`, menambahkan envelope peluruhan eksponensial, lalu mencampurnya ke PCM sebelum pemrosesan filter berikutnya. Tidak digunakan pada loop. |
| `brightness` | `MelodicRenderer.render()` memilih `GUSPatchGenerator.brightnessSweep()` untuk one-shot atau `GUSPatchGenerator.lowpass()` untuk loop. |
| `guitarAmplifier`, `formants`, `drive` | Untuk sintesis melodi biasa, `MelodicRenderer.render()` memproses PCM dengan urutan `guitarAmplifier` → `formants` → `drive` (soft clipping). Cabang `renderMode: "drum"` tidak menjalankan tahap `guitarAmplifier` ini. |
| `renderMode`, `pitchInvariant`, `tones`, `membrane`, `metallic`, `noiseLayers`, `impact`, `impacts`, `noiseBursts`, `click`, `bursts` | `MelodicRenderer.render()` menangani `renderMode: "drum"`, penskalaan pitch, dan loop khusus; komponen bunyi diteruskan ke `DrumRenderer.render()` dan fungsi komponennya (`_tones()`, `_setupMembrane()`/`_membrane()`, `_setupMetallic()`/`_metallic()`, `_buildNoiseBursts()`, `_buildNoise()`/`_noise()`, `_impact()`, `_click()`, `_bursts()`). |
| `highpass`, `lowpass`, `graphicEqualizer` | `MelodicRenderer.render()` menerapkan `GUSPatchGenerator.highpass()`, `GUSPatchGenerator.lowpass()` untuk mode drum, dan `GUSPatchGenerator.applyGraphicEqualizer()`. Equalizer default ditambahkan oleh `InstrumentLibrary.withDefaultGraphicEqualizer()`. |
| `fadeOut` | Untuk `renderMode: "drum"`, `DrumRenderer.render()` menentukan jumlah sampel fade-out dan memanggil `GUSPatchGenerator.fadeOut()`. |

Karakter profil pada `defaultWaveform`:

- `sine`: nada sinus murni tanpa harmonik atas.
- `triangle`: lembut dengan harmonik ganjil yang cepat melemah.
- `square`: karakter hollow dengan harmonik ganjil kuat.
- `saw`: cerah dan kaya deret harmonik.
- `pulse`: nasal dan terfokus.
- `organ`: kaya dan stabil seperti drawbar organ.
- `flute`: halus dan airy dengan sedikit harmonik tinggi.
- `clarinet`: berkarakter kayu dengan dominasi harmonik ganjil.
- `reed`: cerah dan reedy dengan harmonik atas kuat.
- `string`: penuh dan sustain dengan harmonik yang berangsur melemah.
- `bell`: metalik dengan kekuatan parsial yang tidak merata.
- `pluck`: attack membulat dengan harmonik yang menurun seperti senar dipetik.
- `hammer`: attack tajam dan spektrum yang cepat melunak.
- `bow`: padat dan sustain seperti string yang digesek.
- `breath`: fundamental dominan dengan sedikit karakter napas.

Ketika `loop` aktif, panjang sampel berasal dari periode loop, `cycles`, dan
`tailCycles`; `length` tidak digunakan. Fitur one-shot yang berubah terhadap
waktu, seperti `pitchScoop`, `detune`, `inharmonicity`, dan `partialDecay`,
dinonaktifkan agar siklus stabil. Attack, decay, dan sustain dari `envelope` tidak
diterapkan ke sampel loop. Nilai `envelope.release` dapat menentukan panjang ekor default,
sedangkan perilaku release playback berasal dari envelope patch GUS.
`loopAttackNoise` ditempatkan sebelum wilayah loop. `tremolo` loop diterapkan
pada PCM oleh `MelodicRenderer.render()` dan parameternya juga disimpan pada
header sampel GUS. `vibrato` one-shot diterapkan pada PCM, sedangkan vibrato
loop diteruskan sebagai metadata header GUS. Efek metadata bergantung pada
player PAT yang digunakan.

Untuk `renderMode: "drum"`, `frequency` menjadi pitch referensi. Pitch MIDI yang
diminta menskalakan frekuensi nada dan cutoff filter. Setiap elemen `tones`
mendukung `startFrequency` dan `endFrequency` dalam hertz. `peakFrequency`, `riseTime`, dan `fallTime`
opsional membentuk kenaikan/penurunan pitch; tanpa `peakFrequency`, `pitchDecay`
mengatur pitch slide eksponensial. `decay` mengatur ekor amplitudo, `amplitude`
mengatur level, dan `frequencyModulation: { ratio, index }` menambahkan modulasi frekuensi.

Sample rate melodi dikendalikan oleh opsi `sampleRate` pada
`ProjectPatchGenerator`; properti `sampleRate` di preset melodi tidak dibaca.

### 4.3 Properti Preset Drum

Setiap `preset` drum dirender sebagai gabungan satu atau lebih komponen berikut.

| Properti | Penjelasan |
| --- | --- |
| `mute` | Membisukan instrumen selama editing tanpa menghapusnya, misalnya untuk mengisolasi suara yang dicurigai bermasalah atau membandingkan hasil saat aktif dan nonaktif. Jika `true`, gain keluaran patch diatur ke nol. |
| `gain` | Pengali level linear instrumen yang dikalikan dengan master gain koleksi drum. Nilai di atas `1` sah dan tidak dibatasi oleh angka `1`; gunakan selama level gabungan tidak menyebabkan clipping atau distorsi. Tidak ada gain di tingkat bank. |
| `duration` | Lama render dalam detik. |
| `onsetDelay` | Jeda onset opsional dalam detik, berupa bilangan finite non-negatif. Renderer menambahkan sampel hening di awal PCM dan memperpanjang panjang keluaran agar ekor suara tetap utuh; jeda ini tidak menggeser event MIDI atau mengubah nilai attack. |
| `envelope.attack` | Waktu attack opsional dalam detik untuk keseluruhan sinyal drum, memakai kurva eksponensial yang sama seperti envelope attack preset melodi. Jika tidak diatur atau `0`, suara mulai langsung. |
| `sampleRate` | Sample rate minimum opsional dalam hertz, berupa bilangan bulat positif. Sample rate efektif sekurang-kurangnya sebesar sample rate yang diminta generator. |
| `tones` | Array nada sinus yang meluruh. Setiap nada mendukung `startFrequency`/`endFrequency` dalam hertz, `pitchDecay` untuk pitch slide eksponensial, `decay` dalam detik, `amplitude`, dan `frequencyModulation: { ratio, index }` opsional. |
| `tones[].peakFrequency`, `riseTime`, `fallTime` | Opsional; membentuk perubahan pitch terarah dari frekuensi awal ke puncak lalu ke frekuensi akhir. |
| `membrane` | Suara membran dengan frekuensi dasar `frequency`, `pitchDecay`, `decay`, serta `modes` opsional. |
| `membrane.modes[]` | Tiap mode memiliki `ratio` frekuensi, `amplitude` relatif, `startRatio` opsional (bawaan `1,2`), dan pengali `decay`. |
| `metallic` | Dengung inharmonis dengan `baseFreq`. Gunakan `partials` bersama `amplitude` dan `decay` untuk mode dengan level/peluruhan otomatis, atau `modes[]` untuk menentukan tiap mode (`ratio`, `amplitude`, `decay`) secara terpisah. `randomPhase: true` mengacak fase awal mode. |
| `noise` | Satu lapisan noise dengan `amplitude`, `decay` dalam detik, `type` (`white`, `pink`, atau `brown`), dan `bandpass: { center, qualityFactor }` opsional. Tanpa `bandpass`, noise tidak difilter. |
| `noiseLayers` | Array lapisan noise independen yang dicampur dengan `noise`; tiap elemen mendukung properti yang sama. Lapisan terpisah dapat membentuk onset napas yang gradual dan hiss sustain dengan filter/envelope masing-masing. Preset GM Breath Noise (program 121) memakainya untuk menghindari serangan tajam dan menjaga tekstur sustain. |
| `noise.attack` | Lama attack noise dalam detik pada lapisan `noise` atau `noiseLayers`; jika tidak ada, attack langsung penuh. |
| `noiseBursts` | Burst noise acak berlapis; mendukung `density` untuk jumlah event per detik, `peak` normalisasi, serta `bands[]: { center, qualityFactor, amplitude }`. |
| `impact` | Satu impact noise dengan `amplitude`, `duration`, `decay`, `delay` opsional, `type`, dan `bandpass` opsional. |
| `impacts` | Array impact dengan struktur yang sama seperti `impact`, untuk menggabungkan beberapa benturan. |
| `click` | Klik attack pendek dari noise acak, dengan `duration` dalam detik dan `amplitude`. |
| `bursts` | Array waktu mulai burst noise dalam detik. Setiap burst berlangsung sekitar 12 ms. |
| `highpass`, `lowpass` | Cutoff high-pass dan low-pass opsional dalam hertz. |
| `graphicEqualizer` | Array opsional berisi tepat 10 gain desibel dalam urutan band `[31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]` Hz. Setiap nilai harus berada pada rentang `-12` hingga `+12` dB; UI mengubahnya dengan langkah `0.1` dB dan preset bawaan menggunakan sepuluh nilai nol. Renderer menerapkan filter peaking berurutan dengan `Q=1.4` pada PCM sebelum normalisasi. Efeknya dibakar ke sampel PAT/SF2, bukan disimpan sebagai metadata header; band pada atau di atas `49%` sample rate render dilewati. |
| `fadeOut` | Panjang fade-out dalam detik. Jika tidak diatur, fade dibatasi hingga 96 sampel atau 5% panjang sampel, mana yang lebih pendek. |
| `tremolo` | Opsional `{ rate, sweep, depth }` dengan `rate` `0–25` Hz (dipetakan ke byte GUS `0–255`), `sweep` byte GUS `0–255`, dan `depth` fraksi amplitudo `0–1` (dipetakan ke byte `0–255`). Nilai ditulis ke header PAT; tidak mengubah PCM dan tidak diaktifkan pada preset drum bawaan. |

#### Cara Kerja dan Pembuatan `noiseBursts`

`noiseBursts` membentuk lapisan tekstur noise acak yang muncul sebagai
rentetan ledakan, clap, hiss, atau chatter. Lapisan ini diproses khusus oleh
`DrumRenderer._buildNoiseBursts()` dan ditambahkan ke gabungan PCM dalam
`DrumRenderer.render()`.

Struktur dasarnya adalah:

```json
"noiseBursts": {
  "density": 20,
  "peak": 0.35,
  "bands": [
    {
      "center": 550,
      "qualityFactor": 0.5,
      "amplitude": 0.3
    },
    {
      "center": 1050,
      "qualityFactor": 0.55,
      "amplitude": 0.42
    },
    {
      "center": 1950,
      "qualityFactor": 0.6,
      "amplitude": 0.18
    }
  ]
}
```

Arti setiap properti:

| Properti | Nilai yang diterima | Pengaruh |
| --- | --- | --- |
| `density` | Bilangan positif; idealnya event per detik | Menentukan frekuensi kemunculan burst. Nilai lebih tinggi menghasilkan rentetan lebih rapat. Nilai minimum efektif adalah `1`, sedangkan bawaan adalah `155`. |
| `peak` | Biasanya `0–1` | Menjadi target amplitudo puncak akhir seluruh lapisan noise. Jika tidak disediakan, digunakan `0.95`. |
| `bands` | Array `{ center, qualityFactor, amplitude }` | Membentuk karakter spektrum setiap burst dengan beberapa filter band-pass. |
| `bands[].center` | Frekuensi dalam Hz | Menentukan pusat frekuensi noise pada band tersebut. |
| `bands[].qualityFactor` | Faktor kualitas filter | Nilai lebih kecil menghasilkan respons band yang lebih lebar; nilai lebih besar menghasilkan area frekuensi yang lebih sempit. |
| `bands[].amplitude` | Rasio amplitudo | Mengatur kekuatan relatif masing-masing band. |

Jika `bands` tidak disediakan, renderer menggunakan empat band bawaan:

```json
"bands": [
  { "center": 900, "qualityFactor": 0.7, "amplitude": 0.31 },
  { "center": 1800, "qualityFactor": 0.75, "amplitude": 0.69 },
  { "center": 3400, "qualityFactor": 0.8, "amplitude": 0.60 },
  { "center": 6500, "qualityFactor": 0.7, "amplitude": 0.24 }
]
```

##### Proses pembentukan burst

Saat `_buildNoiseBursts()` dijalankan, renderer lebih dahulu membuat bank
noise berwarna putih sepanjang sekitar 80 ms untuk setiap band pada
`bands`. Bank tersebut difilter oleh `GUSPatchGenerator.bandpassNoise()` pada
frekuensi `center`, nilai `qualityFactor`, dan sample rate yang sedang digunakan. Energi
RMS tiap bank dinormalisasi agar perbandingan level antarband lebih
terkendali.

Renderer lalu menempatkan burst secara acak sepanjang durasi sampel. Waktu
antarburst dipilih dengan distribusi acak eksponensial:

```text
interval burst = -ln(random()) / density
```

Kebalikan `density` merupakan perkiraan jarak rata-rata antarburst dalam
detik. Sebagai contoh, `density: 20` menghasilkan sekitar 20 event baru per
detik secara statistik, sedangkan `density: 155` menghasilkan rentetan yang
jauh lebih rapat.

Setiap burst utama memiliki karakter acak berikut:

- Mulai dengan waktu acak sekitar `0–12 ms` pada siklus penempatan awal.
- Durasi acak sekitar `8–53 ms`.
- Attack acak sekitar `0,4–1,6 ms`.
- Dua decay dipadukan, masing-masing acak sekitar `4–13 ms` dan `18–63 ms`.
- Intensitas acak sekitar `35–125%` terhadap nilai burst.
- Ada peluang sekitar 24% untuk menambahkan burst sekunder 6–24 ms setelah
  burst utama. Level burst sekunder acak sekitar `18–48%` dari intensitas
  utama.

Posisi awal acak dalam setiap bank noise dipakai oleh setiap band. Saat
burst dijalankan, sampel band dijumlahkan, dikali envelope, dan ditambahkan
ke buffer keluaran:

```text
attack(t) = min(1, j / panjangAttack)

envelope(t) =
    attack(t) × (
        0.72 × exp(-t / fastDecay)
        + 0.28 × exp(-t / roomDecay)
    )

noiseBurst(t) =
    Σ bankBand(t) × ampBand × envelope(t) × intensity
```

Setelah seluruh burst ditambahkan, `GUSPatchGenerator.normalize()` menyesuaikan
amplitudo buffer sehingga nilai absolut terbesarnya mendekati `peak`. Lapisan
yang dihasilkan ditambahkan pada jalur render sebelum membrane, metallic,
impact, dan lapisan noise lainnya.

Karena posisi, panjang, noise, decay, intensitas, dan kemunculan burst
dihasilkan oleh `Math.random()`, hasil `noiseBursts` bersifat acak dan dapat
berbeda pada setiap render. Untuk karakter yang konsisten, nilai
`density`, `peak`, dan `bands` dapat disimpan sebagai preset; seed acak tidak
disimpan oleh renderer saat ini.

##### Contoh penggunaan

Untuk tekstur clap atau snare yang tipis:

```json
"noiseBursts": {
  "density": 35,
  "peak": 0.45,
  "bands": [
    { "center": 900, "qualityFactor": 0.55, "amplitude": 0.35 },
    { "center": 1800, "qualityFactor": 0.65, "amplitude": 0.60 },
    { "center": 4200, "qualityFactor": 0.75, "amplitude": 0.35 }
  ]
}
```

Untuk hiss atau chatter bernada tinggi:

```json
"noiseBursts": {
  "density": 120,
  "peak": 0.65,
  "bands": [
    { "center": 3000, "qualityFactor": 0.5, "amplitude": 0.35 },
    { "center": 6200, "qualityFactor": 0.7, "amplitude": 0.75 },
    { "center": 9000, "qualityFactor": 0.8, "amplitude": 0.30 }
  ]
}
```

Untuk tekstur rotor atau broadband noise yang padat:

```json
"noiseBursts": {
  "density": 155,
  "peak": 0.95
}
```

Untuk hasil yang lebih berat, gunakan lebih banyak band pada rentang bawah
serta berikan `amplitude` lebih besar pada center 500–1500 Hz. Untuk hasil yang
lebih tajam atau bersifat hiss, pindahkan bobot ke 3000–9000 Hz. Jangan
menggunakan angka `peak` yang jauh lebih tinggi dari layer drum lain tanpa
pengujian, karena normalisasi lapisan burst hanya mengatur lapisan itu
sendiri sebelum seluruh lapisan drum akhirnya dikonversi ke PCM 16-bit.

#### Cara Kerja dan Pembuatan `impact` dan `impacts`

`impact` membentuk satu benturan noise yang dimulai pada waktu tertentu,
berlangsung selama interval singkat, lalu meluruh secara eksponensial.
`impacts` adalah versi array yang dapat menggabungkan beberapa benturan
berbeda. Benturan ini dipakai untuk menambah transien pukulan, replikasi
perkusi, atau bunyi benturan berlapis pada preset `renderMode: "drum"`.

Struktur satu impact:

```json
"impact": {
  "type": "white",
  "amplitude": 0.42,
  "duration": 0.035,
  "decay": 0.008,
  "delay": 0,
  "bandpass": {
    "center": 1100,
    "qualityFactor": 0.5
  }
}
```

Untuk menggabungkan beberapa impact, gunakan array:

```json
"impacts": [
  {
    "delay": 0,
    "duration": 0.012,
    "decay": 0.0025,
    "amplitude": 0.92,
    "type": "white",
    "bandpass": {
      "center": 950,
      "qualityFactor": 1
    }
  },
  {
    "delay": 0.003,
    "duration": 0.018,
    "decay": 0.004,
    "amplitude": 0.36,
    "type": "pink",
    "bandpass": {
      "center": 3900,
      "qualityFactor": 0.72
    }
  }
]
```

Arti setiap properti:

| Properti | Nilai yang diterima | Pengaruh |
| --- | --- | --- |
| `delay` | Detik, bawaan `0` | Memindahkan awal impact dari detik 0 sampel. |
| `duration` | Detik, bawaan `0.06` | Membatasi lamanya impact tetap aktif. |
| `decay` | Detik, bawaan `0.015` | Mengatur laju peluruhan eksponensial noise. Nilai lebih kecil menghasilkan suara lebih cepat padam. |
| `amplitude` | Rasio amplitudo, bawaan `1` | Mengatur level impact relatif terhadap noise yang dibangkitkan. |
| `type` | `white`, `pink`, atau `brown` | Memilih warna noise sebelum filtering. |
| `bandpass` | `{ center, qualityFactor }` opsional | Memfilter noise pada frekuensi pusat tertentu dengan faktor kualitas `qualityFactor`. |

Tanpa `bandpass`, noise tidak difilter. `qualityFactor` yang tidak disediakan pada
`bandpass` menggunakan nilai bawaan `1`. Jika `bandpass` aktif, `GUSPatchGenerator.bandpassNoise()`
menggunakan nilai `type` untuk memilih white, pink, atau brown noise, lalu
menggunakan filter band-pass pada seluruh panjang sampel.

##### Perbedaan `impact` dan `impacts`

Dalam `DrumRenderer.render()`, keduanya dinormalisasi menjadi satu array:

```text
impacts =
    jika p.impacts berupa array -> p.impacts
    jika p.impact tersedia      -> [p.impact]
    selainnya                   -> []
```

Jadi `impact` berguna untuk satu benturan tunggal. `impacts` digunakan untuk
benturan berlapis, misalnya:

- white noise tajam untuk attack;
- pink noise sedang untuk badan pukulan;
- brown noise rendah untuk berat resonansi;
- beberapa impact berurutan untuk guiro atau rattling.

Jika `impact` dan `impacts` sama-sama ada, renderer menggunakan `impacts`
karena cabang array diperiksa lebih dahulu.

##### Proses rendering

Untuk setiap impact, `_buildNoise()` membangkitkan buffer noise sepanjang
sampel:

- `white`: nilai acak seragam pada rentang `-1` sampai `1`;
- `pink`: noise dengan distribusi spektrum bernada lebih rendah;
- `brown`: noise berintegrasi yang lebih dominan pada frekuensi rendah;
- apabila `bandpass` ada: white/pink/brown noise difilter pada
  `center` dan `qualityFactor`.

Pada setiap posisi waktu `t`, `_impact()` menghitung waktu yang telah
berlalu sejak delay:

```text
elapsed = t - delay
```

Jika `elapsed` negatif atau sudah melewati `duration`, impact mengembalikan
sampel nol:

```text
impact(t) = 0, jika elapsed < 0 atau elapsed >= duration
```

Pada rentang aktif, renderer membaca satu sampel noise pada posisi
`elapsed × sampleRate`, lalu menerapkan amplitudo dan decay eksponensial:

```text
idx = min(noise.length - 1, floor(elapsed × sampleRate))

impact(t) =
    noise[idx]
    × amplitude
    × exp(-elapsed / decay)
```

Rumus tersebut menghasilkan transien:

- mulai setelah `delay`;
- mencapai atau mendekati batas awal sesuai sampel noise;
- meluruh secara eksponensial menggunakan `decay`;
- berhenti tepat setelah `duration`, meskipun hasil decay belum benar-benar nol.

Setiap impact dalam array dipanggil pada setiap sampel dan dijumlahkan ke
gabungan drum. Jadi beberapa impact dapat berbagi waktu maupun bertumpang
tindih. Urutan impact tidak menentukan prioritas; seluruh nilai dijumlahkan
sebelum equalizer, fade, dan normalisasi akhir dijalankan.

##### Contoh: attack kepala drum

Contoh berikut menggabungkan noise putih tajam dengan brown noise rendah:

```json
"impacts": [
  {
    "delay": 0,
    "duration": 0.035,
    "decay": 0.008,
    "amplitude": 0.9,
    "type": "white",
    "bandpass": {
      "center": 3200,
      "qualityFactor": 0.7
    }
  },
  {
    "delay": 0.004,
    "duration": 0.16,
    "decay": 0.055,
    "amplitude": 0.65,
    "type": "brown",
    "bandpass": {
      "center": 650,
      "qualityFactor": 0.7
    }
  }
]
```

##### Contoh: guiro atau rattling

Impact berulang dapat dibuat dengan delay bertahap dan noise band-pass
berfrekuensi menengah:

```json
"impacts": [
  {
    "delay": 0,
    "duration": 0.045,
    "decay": 0.03,
    "amplitude": 0.04,
    "type": "white",
    "bandpass": {
      "center": 2900,
      "qualityFactor": 0.8
    }
  },
  {
    "delay": 0.022,
    "duration": 0.045,
    "decay": 0.03,
    "amplitude": 0.06,
    "type": "white",
    "bandpass": {
      "center": 3700,
      "qualityFactor": 0.8
    }
  }
]
```

Untuk impact yang tajam dan pendek, gunakan `duration` kecil,
`decay` kecil, serta band-pass pada 2500–5000 Hz. Untuk body drum atau
benturan berat, gunakan brown noise pada 500–1200 Hz dengan `duration`
lebih panjang. Jika hasil terlalu keras, turunkan `amplitude` lapisan impact
dan bandingkan kembali sebelum menaikkan `gain` preset atau gain koleksi.

#### Cara Kerja dan Pembuatan `tones`

`tones` adalah array lapisan sinus yang membentuk bagian nada atau
resonansi pada preset drum. Setiap elemen menghasilkan satu gelombang
sinus dengan frekuensi yang dapat berubah terhadap waktu, decay amplitudo,
amplitudo relatif, dan modulasi frekuensi FM opsional.

Contoh dasar:

```json
"tones": [
  {
    "startFrequency": 210,
    "endFrequency": 150,
    "pitchDecay": 0.014,
    "decay": 0.09,
    "amplitude": 0.38
  },
  {
    "startFrequency": 650,
    "endFrequency": 360,
    "pitchDecay": 0.007,
    "decay": 0.042,
    "amplitude": 0.28
  }
]
```

Elemen pertama dapat mewakili body rendah; elemen berikutnya dapat
mewakili resonansi tengah atau atas.

##### Properti pada setiap tone

| Properti | Nilai | Pengaruh |
| --- | --- | --- |
| `startFrequency` | Frekuensi awal dalam Hz | Frekuensi sinus pada awal atau sangat dekat awal tone. |
| `endFrequency` | Frekuensi akhir dalam Hz | Frekuensi tujuan untuk perubahan pitch eksponensial. |
| `pitchDecay` | Konstanta waktu dalam detik | Mengatur seberapa cepat frekuensi bergerak dari `startFrequency` menuju `endFrequency`. |
| `decay` | Konstanta decay amplitudo dalam detik | Mengatur peluruhan volume sinus. |
| `amplitude` | Rasio amplitudo, bawaan `1` | Mengatur level relatif tone. |
| `peakFrequency` | Frekuensi puncak dalam Hz, opsional | Mengaktifkan bentuk pitch tiga tahap: naik dari `startFrequency`, menuju `peakFrequency`, lalu turun menuju `endFrequency`. |
| `riseTime` | Detik, bawaan `0.1` | Lama naik pitch menuju `peakFrequency`; nilai minimum efektif `0.001`. |
| `fallTime` | Detik, bawaan `0.03` | Lama turun pitch dari `peakFrequency` menuju `endFrequency`; nilai minimum efektif `0.001`. |
| `frequencyModulation` | `{ ratio, index }`, opsional | Menambahkan modulasi frekuensi pada sinus. |
| `frequencyModulation.ratio` | Rasio terhadap frekuensi carrier | Menentukan frekuensi osilator modulator. |
| `frequencyModulation.index` | Kedalaman modulasi | Nilai lebih besar menghasilkan spektrum dan vibrasi FM yang lebih kuat. |

Pada preset drum biasa, semua `startFrequency`, `peakFrequency`, dan `endFrequency` ditulis dalam
Hz absolut. Pada cabang preset melodi yang memakai `"renderMode": "drum"`,
frekuensi tones diskalakan menurut perbandingan pitch MIDI yang dimainkan
jika `pitchInvariant` tidak aktif. Jika `pitchInvariant: true`, frekuensi
tetap pada nilai preset.

##### Perubahan pitch eksponensial

Jika `peakFrequency` tidak disediakan, `_tones()` menghitung frekuensi dengan
pendekatan exponential pitch slide:

```text
f(t) = endFrequency + (startFrequency - endFrequency) × exp(-t / pitchDecay)
```

Nilai `pitchDecay` bawaan adalah `0.02` detik. Frekuensi akan mendekati
`endFrequency` dengan cepat apabila `pitchDecay` sangat kecil.

Contoh untuk nada yang turun cepat:

```json
{
  "startFrequency": 1750,
  "endFrequency": 410,
  "pitchDecay": 0.11,
  "decay": 0.19,
  "amplitude": 0.3
}
```

Pada nilai ini, tone dimulai pada 1750 Hz dan mengendap menuju 410 Hz
dalam kurva eksponensial. Pada saat sama, amplitudo meluruh dengan
konstanta `0.19` detik.

Untuk frekuensi yang tetap, gunakan nilai yang sama:

```json
{
  "startFrequency": 1050,
  "endFrequency": 1050,
  "decay": 0.035,
  "amplitude": 0.48
}
```

##### Pitch naik lalu turun dengan `peakFrequency`

Jika `peakFrequency` ada, pitch menggunakan dua tahap. Pada tahap naik, frekuensi
bergerak dari `startFrequency` ke `peakFrequency` menggunakan smoothstep:

```text
progress = t / riseTime
eased = progress × progress × (3 - 2 × progress)
f(t) = startFrequency + (peakFrequency - startFrequency) × eased
```

Setelah `riseTime` habis, pitch turun menuju `endFrequency`:

```text
progress = min(1, (t - riseTime) / fallTime)
f(t) = peakFrequency + (endFrequency - peakFrequency) × progress × progress
```

Contoh scratch atau sweep:

```json
"tones": [
  {
    "startFrequency": 560,
    "peakFrequency": 2350,
    "endFrequency": 760,
    "riseTime": 0.009,
    "fallTime": 0.12,
    "decay": 0.13,
    "amplitude": 0.28,
    "frequencyModulation": {
      "ratio": 2.15,
      "index": 1.05
    }
  }
]
```

Pada contoh ini, frekuensi naik tajam dari 560 Hz ke 2350 Hz dalam
sekitar 9 ms, lalu turun menuju 760 Hz selama sekitar 120 ms. FM
menambahkan modulasi pada perubahan pitch tersebut.

##### Modulasi frekuensi FM

Untuk tone yang memiliki `frequencyModulation`, renderer menghitung frekuensi modulator:

```text
modulatorFrequency = toneFrequency × frequencyModulation.ratio

modulation =
    sin(2π × modulatorPhase) × frequencyModulation.index

toneValue =
    sin(2π × tonePhase + modulation)
```

Nilai `frequencyModulation.ratio` mengatur rasio frekuensi modulator terhadap frekuensi
carrier. Nilai `frequencyModulation.index` mengatur kedalaman modulasi:

- `0.3–0.8`: vibrasi ringan atau karakter metal lembut;
- `1.0–1.5`: nada FM lebih jelas dan spektrum lebih kasar;
- nilai lebih tinggi: karakter dapat menjadi sangat inharmonik atau
  noisy.

Contoh tone FM:

```json
{
  "startFrequency": 400,
  "endFrequency": 700,
  "pitchDecay": 0.15,
  "decay": 0.18,
  "amplitude": 1,
  "frequencyModulation": {
    "ratio": 2.3,
    "index": 1
  }
}
```

Contoh tersebut menghasilkan suara naik secara perlahan dari 400 Hz ke
700 Hz dengan spektrum bergeser dari gerak pitch FM.

##### Pembentukan phase dan amplitude

Setiap tone menyimpan `phase` dan `modPhase` internal yang mulai pada nol.
Pada setiap sampel, renderer menambahkan frekuensi saat ini dibagi sample
rate ke phase sinus:

```text
tone.phase = tone.phase + f(t) / sampleRate
```

Ketika phase melampaui satu siklus, nilai dibuang agar tetap berada pada
rentang kontinu `0–1`. Dengan demikian, tone tidak memakai osilator
diskret yang harus dimulai ulang pada setiap sampel.

Amplitudo tiap tone dihitung sebagai:

```text
toneAmplitude =
    sin(2π × tone.phase + modulation)
    × amplitude
    × exp(-t / decay)
```

Sampel semua tone dijumlahkan:

```text
tonesOutput = Σ seluruhTone
```

Nilai `decay` bawaan adalah `0.3` detik apabila tidak disediakan.
Semua tone ditambahkan ke lapisan suara lain seperti `noiseBursts`,
`membrane`, `metallic`, `impacts`, `noise`, dan `click` sebelum high-pass,
low-pass, equalizer, fade, serta normalisasi akhir.

##### Contoh kombinasi tones

Untuk snap yang tajam dan resonan:

```json
"tones": [
  {
    "startFrequency": 4200,
    "endFrequency": 3300,
    "pitchDecay": 0.002,
    "decay": 0.004,
    "amplitude": 0.12
  },
  {
    "startFrequency": 5200,
    "endFrequency": 3900,
    "pitchDecay": 0.001,
    "decay": 0.0028,
    "amplitude": 0.038
  }
]
```

Untuk nada berdengung yang stabil:

```json
"tones": [
  {
    "startFrequency": 800,
    "endFrequency": 800,
    "decay": 0.35,
    "amplitude": 0.55
  },
  {
    "startFrequency": 540,
    "endFrequency": 540,
    "decay": 0.35,
    "amplitude": 0.5
  }
]
```

Untuk pencarian suara menggunakan `tones`, mulai dengan satu atau dua
lapisan. Gunakan `startFrequency` dan `endFrequency` untuk menentukan arah pitch, turunkan
`pitchDecay` untuk slide lebih cepat, dan turunkan `decay` untuk transien
pendek. Tambahkan FM hanya jika resonansi sinus biasa tidak cukup karena
FM dapat memperluas spektrum secara drastis. Jika keseluruhan preset terlalu
keras, turunkan `amplitude` pada setiap tone atau gabungkan amplitudo tone;
normalisasi akhir belum tentu memperbaiki keseimbangan relatif antarlapisan.

### 4.4 Keuntungan Generasi Sampel Suara (Sintesis Parametrik) Dibandingkan Perekaman Instrumen Akustik

Pendekatan modul `ProjectPatchGenerator` yang menghasilkan sampel secara matematis (sintesis parametrik) dari data preset memiliki beberapa keunggulan teknis dan operasional yang signifikan dibandingkan metode konvensional yang merekam instrumen akustik (sampling). Keuntungan tersebut meliputi:

#### 1. Efisiensi Ukuran Sumber Daya dan Distribusi
*   **Perekaman Konvensional:** Membutuhkan penyimpanan file audio (WAV) berukuran sangat besar (bisa mencapai puluhan gigabita) untuk menangkap setiap *velocity layer* dan rentang nada (zona). Distribusi file sebesar ini sangat membebani *bandwidth*.
*   **Sintesis Parametrik:** Sumber daya yang disimpan hanyalah data teks (JavaScript/JSON) berukuran sangat kecil (kilobita). File sampel `.pat` (PCM) dihasilkan secara *on-the-fly* saat pengguna menekan tombol *generate*. Ini membuat distribusi perangkat lunak menjadi sangat ringan dan portabel.

#### 2. Fleksibilitas dan Kustomisasi Tingkat Lanjut
*   **Perekaman Konvensional:** Jika ingin mengubah karakter suara (misalnya, mengganti *pickup* gitar, mengubah *decay*, atau mengganti tekstur *noise*), proses perekaman harus diulang dari awal di studio.
*   **Sintesis Parametrik:** Pengguna atau pengembang dapat memodifikasi karakter suara hanya dengan mengubah nilai numerik pada preset (misalnya: nilai `harmonics`, `envelope`, atau `formants`). Perubahan dapat dilakukan secara instan tanpa memerlukan peralatan fisik.

#### 3. Kebersihan Spektrum dan Kontrol *Noise Floor*
*   **Perekaman Konvensional:** Selalu mengandung *noise floor* (derau ruangan, kipas komputer, atau *hiss* dari mikrofon) yang sulit dihilangkan sepenuhnya tanpa merusak transien alami instrumen.
*   **Sintesis Parametrik:** Spektrum audio dibangkitkan secara matematis dalam ruang digital yang murni. *Noise floor* berada pada titik nol absolut, kecuali *noise* yang memang sengaja ditambahkan secara presisi (seperti `pinkNoise` atau `brownNoise`) untuk mensimulasikan tekstur instrumen.

#### 4. Presisi Matematis pada *Pitch* dan Titik *Loop*
*   **Perekaman Konvensional:** Penyetelan nada (*tuning*) bergantung pada ketelitian fisik instrumen. Pembuatan titik *loop* memerlukan proses *crossfade* manual yang rumit untuk menghindari bunyi "klik" (artefak) di sambungan loop.
*   **Sintesis Parametrik:** Frekuensi dihitung menggunakan rumus matematika murni (seperti `midiPitchToFrequency`), sehingga tidak pernah *fals*. Titik *loop* dapat dipotong tepat pada siklus gelombang penuh (*phase-locked*), menghasilkan sambungan loop yang benar-benar mulus tanpa *clicking*.

#### 5. Reproduksibilitas dan Kontrol Versi (Version Control)
*   **Perekaman Konvensional:** File audio bersifat biner, sehingga sulit dilacak perubahannya menggunakan sistem kontrol versi seperti Git.
*   **Sintesis Parametrik:** Karena preset disimpan sebagai kode/teks, perubahan pada karakter suara dapat dilacak, dibandingkan (*diff*), dan dikembalikan (*rollback*) dengan mudah oleh pengembang.

#### 6. Mengurangi Ketergantungan pada Rekaman Pihak Ketiga
*   **Perekaman Konvensional:** Menggunakan sampel dari instrumen komersial atau perekaman pihak ketiga berisiko melanggar hak cipta dan memerlukan lisensi royalti.
*   **Sintesis Parametrik:** Suara dibentuk dari rumus matematika, osilator, algoritma peluruhan, filter digital, dan komponen sintesis lainnya. Pendekatan ini mengurangi ketergantungan pada rekaman instrumen pihak ketiga, tetapi tidak dengan sendirinya menetapkan status hak cipta kode, preset, atau hasil audio. Asal-usul dan lisensi setiap komponen tetap perlu diperiksa.

Melalui pendekatan sintesis parametrik ini, `ProjectPatchGenerator` tidak hanya berfungsi sebagai konverter data, tetapi juga sebagai *sound design engine* yang mampu menghasilkan *bank* instrumen berkualitas tinggi dengan jejak penyimpanan yang minimal.

#### Penerapan pada Planetbiru Composer

Generator ini juga diimplementasikan pada Planetbiru Composer, platform
produksi musik berbasis web. Browser dapat membangkitkan suara jernih dari
preset tanpa harus mengunduh satu berkas SoundFont utuh yang ukurannya dapat
mencapai ratusan megabita. Data preset yang perlu diunduh hanya berukuran
ratusan kilobita; sampel `.pat` kemudian dibuat dari preset tersebut.

Patch `.pat` hasil generasi disimpan dalam cache lokal browser menggunakan
IndexedDB. Saat lagu dimuat kembali, patch yang sama dapat digunakan langsung
selama presetnya belum berubah, sehingga browser tidak perlu membangkitkannya
ulang dan proses pemuatan menjadi lebih cepat. Pengguna juga dapat memilih
beberapa preset sesuai genre lagu, lalu memodifikasi karakter suaranya melalui
parameter preset.

#### Instrumen General MIDI yang Sulit Direplikasi melalui Sintesis Parametrik

Sejumlah instrumen General MIDI memiliki karakter bunyi yang terbentuk dari
interaksi kompleks antara sumber bunyi, teknik permainan, dan resonansi fisik.
Karena itu, instrumen-instrumen tersebut relatif lebih sulit ditiru dengan
sintesis parametrik sederhana. Tingkat kemiripan tetap bergantung pada metode
render, jumlah zona atau lapisan dinamis, serta parameter yang tersedia; daftar
berikut bukan batas mutlak kemampuan sintesis.

- **Biola, viola, cello, dan kontrabas (*strings*):** Pada permainan dengan
  busur, tekanan dan kecepatan busur mengubah spektrum bunyi secara dinamis.
  Gesekan busur, perubahan arah, vibrato jari, dan resonansi badan instrumen
  turut membentuk karakter suara. Teknik *pizzicato* memiliki transien petikan
  dan peluruhan yang berbeda dari permainan dengan busur, sehingga keduanya
  memerlukan karakterisasi tersendiri.
- **Gitar akustik dan elektrik:** Petikan senar berinteraksi dengan posisi
  petikan, resonansi badan gitar, dan tekanan jari. Bunyi tambahan seperti
  dengung fret dan gesekan jari pada senar dapat menjadi bagian dari hasil
  permainan. Pada gitar elektrik, respons penguat, distorsi, harmonik, dan
  umpan balik menambah kompleksitas yang tidak selalu dapat diwakili oleh satu
  bentuk gelombang statis.
- **Saksofon dan instrumen tiup kayu:** Aliran udara dan artikulasi pemain
  memengaruhi serangan serta perubahan warna nada. Saksofon, klarinet, dan
  oboe menggunakan *reed*, sedangkan flute membentuk bunyi melalui aliran udara
  pada tepi lubang tiup. Perbedaan mekanisme ini, transisi *legato*, serta
  perubahan resonansi saat intensitas permainan berubah membuat satu profil
  spektrum sulit mewakili seluruh ekspresi instrumen.
- **Terompet dan instrumen *brass* akustik:** Getaran bibir pada *mouthpiece*
  dan tekanan udara memengaruhi pembentukan nada. Ketika intensitas meningkat,
  kandungan harmonik dan kesan *brassy* juga berubah. Serangan nada,
  artikulasi, dan transisi antar nada karena itu sulit ditiru hanya dengan
  envelope amplitudo tetap.
- **Paduan suara dan suara vokal:** Karakter vokal dibentuk oleh resonansi
  saluran vokal dan *formant* yang berubah mengikuti bunyi vokal serta
  artikulasi. Vibrato dan perbedaan kecil waktu, nada, serta warna suara antar
  penyanyi memberi kesan paduan suara yang tidak seragam; lapisan sintetis
  tunggal cenderung terdengar lebih statis.
- **Perkusi akustik dan simbal:** Simbal menghasilkan spektrum yang padat dan
  tidak harmonis, dengan peluruhan panjang yang berubah selama bunyi
  berlangsung. Snare menggabungkan resonansi membran dengan derau kawat
  *snare*. Kompleksitas transien dan peluruhan ini membuat keduanya lebih sulit
  direpresentasikan oleh osilator atau envelope sederhana.

Pada modul ini, kombinasi harmonik, envelope, noise, transien, filter, dan
parameter lain dapat digunakan untuk membangun pendekatan terhadap sebagian
karakter tersebut. Namun, sintesis parametrik tidak otomatis menghasilkan
perilaku akustik atau ekspresi permainan yang sama persis dengan instrumen
fisik. Untuk kebutuhan kemiripan yang lebih tinggi, pendekatan tersebut dapat
dipadukan dengan lapisan dinamis, sampel multi-zona, atau pemodelan fisik,
apabila metode itu tersedia dan sesuai dengan tujuan proyek.


#### Fungsi Penangan Properti Drum

Fungsi berikut juga berada di `JSGUS/ProjectPatchGenerator.js`.

| Properti | Fungsi yang menangani |
| --- | --- |
| `gain` (koleksi drum) | `InstrumentLibrary._buildDrums()` memvalidasi dan menyimpan master gain; `ProjectPatchGenerator.generate()` mengalikannya dengan `preset.gain`. |
| `note` | `InstrumentLibrary._buildDrums()` memvalidasi dan memastikan keunikan; `InstrumentLibrary.findDrum()` mencari nada; `ProjectPatchGenerator.generate()` memilih drum dan menetapkan frekuensi root melalui `InstrumentLibrary.drumToFreq()`. |
| `name`, `shortName`, `description` | `InstrumentLibrary._buildDrums()` memvalidasi metadata; `ProjectPatchGenerator.generate()` menyalurkannya ke hasil dan objek patch. `GusPatchEncoder.encode()` menulis nama yang diberikan pemanggil, tetapi tidak menerima `description` dan menggunakan teks header tetap `Generated by Planetbiru Instrument Creator`. |
| `gmName` | `PresetCatalog.load()` memastikan nilai tersedia; `GusPatchApp.updatePresetEditor()` menampilkannya sebagai informasi General MIDI. Properti ini tidak diteruskan ke renderer. |
| `preset` | `InstrumentLibrary._buildDrums()` memvalidasi objek; `ProjectPatchGenerator.generate()` memeriksa `sampleRate` dan meneruskan preset ke `DrumRenderer`. |
| `mute`, `gain` | `ProjectPatchGenerator.generate()` menghitung gain keluaran sebelum konversi PCM. |
| `duration`, `sampleRate` | `ProjectPatchGenerator.generate()` memilih sample rate render; `DrumRenderer.constructor()` menghitung panjang dasar sampel dari durasi dan sample rate. |
| `onsetDelay` | `DrumRenderer.render()` memvalidasi jeda, menggeser PCM akhir dengan menambahkan sampel nol, dan memperpanjang panjang sampel keluaran sehingga seluruh tail tetap tersimpan. |
| `envelope.attack` | `DrumRenderer.render()` menerapkan kurva attack eksponensial ke campuran komponen drum sebelum filter dan normalisasi. |
| `tones` dan properti tiap nada | `DrumRenderer.render()` menyiapkan nada; `DrumRenderer._tones()` menghitung pitch, modulasi FM, amplitudo, dan decay. |
| `membrane`, `membrane.modes` | `DrumRenderer.render()` menyiapkan lapisan; `DrumRenderer._setupMembrane()` membentuk mode parsial dan `DrumRenderer._membrane()` merendernya. |
| `metallic` | `DrumRenderer.render()` menyiapkan lapisan; `DrumRenderer._setupMetallic()` membentuk parsial dan `DrumRenderer._metallic()` merendernya. |
| `noise`, `noiseLayers` | `DrumRenderer.render()` membangun dan mencampur lapisan melalui `DrumRenderer._buildNoise()` dan `DrumRenderer._noise()`. Bentuk noise/filter band-pass didukung oleh `GUSPatchGenerator.pinkNoise()`, `GUSPatchGenerator.brownNoise()`, dan `GUSPatchGenerator.bandpassNoise()`. |
| `noise.attack` | `DrumRenderer._noise()` menerapkan kurva attack pada lapisan noise. |
| `noiseBursts` | `DrumRenderer.render()` membuat lapisan burst dengan `DrumRenderer._buildNoiseBursts()`. |
| `impact`, `impacts` | `DrumRenderer.render()` menyiapkan buffer noise; `DrumRenderer._impact()` menerapkan delay, durasi, amplitudo, dan decay. |
| `click` | `DrumRenderer._click()` menghasilkan klik pada awal sampel. |
| `bursts` | `DrumRenderer._bursts()` mengganti campuran sampel dengan burst singkat pada waktu yang ditentukan. |
| `highpass`, `lowpass`, `graphicEqualizer` | `DrumRenderer.render()` memanggil `GUSPatchGenerator.highpass()`, `GUSPatchGenerator.lowpass()`, dan `GUSPatchGenerator.applyGraphicEqualizer()`. Equalizer default ditambahkan oleh `InstrumentLibrary.withDefaultGraphicEqualizer()`. |
| `fadeOut` | `DrumRenderer.render()` memilih panjang fade dan memanggil `GUSPatchGenerator.fadeOut()`. |
| `tremolo` | `ProjectPatchGenerator.generate()` memetakan parameter ke rentang byte GUS dan `GusPatchEncoder.encode()` menyimpannya di header sampel; `DrumRenderer` tidak menerapkannya pada PCM. |

Nada, membran, komponen metalik, noise, impact, click, dan burst dapat
digabungkan pada preset yang sama. Renderer menjumlahkan komponen, menerapkan
filter dan fade pada tepi sampel, kemudian menormalisasi hasil sebelum
pengodean patch. Jika `onsetDelay` ditentukan, renderer menggeser PCM yang
telah diproses dan menambahkan sampel nol di depannya; panjang sampel bertambah
sebesar jeda tersebut sehingga tail hasil render tidak terpotong. Ini mengubah
onset di dalam sampel PAT, bukan waktu event MIDI. Properti preset drum tidak
mengatur panning; balance sampel GUS ditetapkan di tengah (`7`).

### 4.5 Metode Tuning dan Pengujian Karakter Suara

#### Dua Fase Pengembangan Preset dan Synthesizer

Dalam penelitian dan pengembangan synthesizer maupun sound bank yang
dilakukan, proses penyempurnaan suara berlangsung dalam dua fase yang
berurutan.

**Fase 1 — Menemukan model suara**

Pada fase pertama, arsitektur sintesis yang dibangun belum sepenuhnya
memadai untuk merepresentasikan karakter instrumen target. Pengembang
kemungkinan perlu menambahkan komponen atau properti baru agar model dapat
menghasilkan perilaku suara yang belum tersedia sebelumnya. Contoh
penambahan properti mencakup:

- `attackNoise`;
- `pitchScoop`;
- `formants`;
- `brightness`;
- atau komponen lain yang diperlukan oleh karakter instrumen tertentu.

Fase ini bersifat eksploratif. Penambahan properti bertujuan memperluas
kemampuan model untuk membentuk attack, transien, resonansi, warna
spektral, atau peluruhan yang lebih akurat.

**Fase 2 — Refinement**

Setelah arsitektur sintesis yang dikembangkan cukup matang, pengembangan
beralih ke fase refinement. Pada fase ini, MIDI atau preset yang dievaluasi
tidak lagi menuntut penambahan jenis kemampuan sintetis yang baru.
Sebaliknya, penyesuaian difokuskan pada parameter yang sudah tersedia,
misalnya:

- “Attack terlalu panjang”;
- “Gain terlalu besar”;
- “Decay terlalu cepat”;
- “Harmonik ke-5 terlalu kuat”.

Dengan kata lain, kebutuhan pada fase refinement dinyatakan sebagai
penyesuaian kuantitatif atau koreksi karakter suara, bukan penambahan
properti baru. Peralihan ini menandakan bahwa model sintesis telah memiliki
komponen dasar yang cukup memadai. Pengembangan selanjutnya difokuskan pada
penyetelan, keseimbangan, stabilitas lintas zona nada, serta konsistensi
antarbank dan antargenre.

#### Metode Pengujian Suara

Pembuatan preset tidak cukup dinilai hanya dari bentuk gelombang atau
parameter numerik. Suara harus didengar dalam konteks instrumen yang
ditirukan serta dalam konteks lagu atau susunan MIDI yang sesungguhnya.

Setelah model sintesis mencapai tahap refinement, pengujian dilakukan
terutama untuk memvalidasi parameter yang sudah tersedia. Dua metode
referensi dapat digunakan secara saling melengkapi:

1. membandingkan patch sintesis dengan instrumen akustik untuk menguji
   karakter, pitch, transien, dan peluruhan; dan
2. membandingkan hasil lagu MIDI populer dengan rekaman aslinya untuk
   menguji gain, keseimbangan bank, artikulasi, dan kompatibilitas mix.

Metode pengujian perlu dilakukan pada lingkungan yang tetap. Volume
monitor, equalizer, headphone atau speaker, dan jarak pendengar perlu
dipertahankan sama untuk setiap percobaan. Satu kelompok parameter
sebaiknya diubah pada satu waktu agar perbedaan yang terdengar dapat
ditelusuri kembali ke preset.

Pengujian pemutaran menggunakan speaker dengan respons frekuensi datar
(flat), tanpa penguatan khusus pada rentang frekuensi tertentu, misalnya
bass atau treble. Karakter speaker yang netral membantu penilaian suara
lebih mencerminkan keluaran patch, bukan pewarnaan dari perangkat pemutar.

#### 4.5.1 Perbandingan dengan Instrumen Akustik

Metode ini menilai apakah preset mempunyai karakter yang mendekati instrumen
target. Referensi dapat berupa rekaman instrumen yang sah atau instrumen
akustik yang dimainkan langsung di ruangan uji.

Langkah persiapan:

1. Pilih satu instrumen target, misalnya kendang, gong, snare, woodblock,
   gitar akustik, atau seruling.
2. Tentukan titik referensi yang jelas, seperti attack awal, pitch suara,
   rentang sustain, decay, dan karakter noise.
3. Pastikan pitch MIDI referensi dan pitch yang dibangkitkan patch dapat
   dibandingkan pada tingkat yang setara.
4. Mainkan sumber akustik dan preset sintetis pada dinamika yang wajar serta
   durasi yang serupa.
5. Buka preset pada mode editing dan simpan perubahan secara bertahap agar
   hasil antara versi dapat dibandingkan.

Proses pencocokan dapat dimulai dari komponen paling mudah didengar:

- **Pitch atau resonansi:** sesuaikan `frequency`, `startFrequency`, `endFrequency`, `pitchDecay`,
  `baseFreq`, atau frekuensi `bandpass`.
- **Attack:** sesuaikan `amplitude`, `delay`, `duration`, `decay`, noise, dan
  transien `tones` atau `impacts`.
- **Body:** sesuaikan `membrane`, `tones`, `harmonics`, atau mode resonansi
  pada instrumen melodi.
- **Texture atau hiss:** sesuaikan `noise`, `noiseLayers`, `noiseBursts`,
  atau band frekuensi noise.
- **Peluruhan:** sesuaikan `decay` pada tiap lapisan, `partialDecay`,
  `fadeOut`, atau `envelope.release`.
- **Warna spektum:** sesuaikan `harmonics`, `formants`, `metallic`,
  `graphicEqualizer`, `highpass`, dan `lowpass`.

Untuk patch drum, urutan tuning yang disarankan adalah:

1. `tones` atau `membrane` untuk pitch dan body;
2. `impacts` atau `noise` untuk attack;
3. `metallic` untuk resonansi dan karakter metal;
4. `noiseBursts` untuk texture;
5. `highpass`, `lowpass`, dan `graphicEqualizer` untuk warna final;
6. `fadeOut` dan `duration` untuk durasi tampilan.

Gunakan pendengaran dan, apabila memungkinkan, visualisasi gelombang atau
spektrogram. Gelombang dapat menunjukkan lama attack dan decay; spektrum
dapat membantu membandingkan posisi nada fundamental dan harmonik tinggi.
Jangan hanya mengandalkan metering visual karena perbedaan timbre dan gerak
transien lebih mudah dinilai dengan pendengaran.

Aturan tuning yang praktis:

- Jika pitch jatuh terlalu cepat, perbesar `pitchDecay` atau cocokkan
  `endFrequency` dan frekuensi target.
- Jika attack terlalu lembut, naikkan `amplitude` pada impact atau tone yang
  pertama, bukan langsung menaikkan gain seluruh instrumen.
- Jika ekor terlalu panjang, kurangi `decay` pada lapisan resonansi.
- Jika ekor terlalu pendek, naikkan `decay` atau tambahkan membrane,
  metallic, atau lapisan noise yang pelan.
- Jika suara terlalu tajam, kurangi band atas pada equalizer atau
  pindahkan noise ke frekuensi yang lebih rendah.
- Jika suara terlalu gelap, tambah frekuensi menengah/tinggi atau kurangi
  low-pass/low-frequency content yang berlebihan.
- Jika satu lapisan mendominasi, sesuaikan `amplitude` lapisan itu sebelum
  menormalisasi seluruh patch.

Parameter `pitchInvariant` perlu diuji khusus. Pada preset melodi
`renderMode: "drum"`, nilai `false` membuat frekuensi tone dan cutoff
noise diskalakan oleh pitch MIDI. Nilai `true` mempertahankan karakter
frekuensi preset. Gunakan `pitchInvariant: true` untuk drum yang pitch
secara fisiknya tidak berubah per nada; gunakan scaling bila preset
memerlukan pitch melodi atau resonansi yang ikut naik pada tiap zona.

Perbandingan akustik harus dinilai pada beberapa nada atau dinamika,
bukan satu catatan saja. Satu preset dapat terdengar cocok pada satu MIDI
note namun terlalu sempit, terlalu terang, atau terlalu rendah pada nada
lain. Untuk evaluasi yang baik, mainkan rentang nada minimum, tengah, dan
maksimum yang akan dipakai.

##### Pencatatan hasil tuning

Setiap percobaan sebaiknya mencatat versi preset, parameter yang diubah,
referensi suara, dan alasan perubahan. Contoh catatan:

```text
Preset: Kick-Dangdut-v2
Target: Kendang akustik
Perubahan: decay tone dari 0.090 menjadi 0.075
Hasil: attack lebih tajam, body lebih ringkas
Status: diterima
```

Catatan semacam ini membantu menghindari perubahan berulang dan memudahkan
*rollback* jika tuning berikutnya justru memperburuk karakter.

#### 4.5.2 Perbandingan dengan Lagu MIDI Populer dan Lagu Aslinya

Metode kedua memakai musik lengkap sebagai pengujian gain dan balance.
Sebuah preset dapat memiliki timbre yang baik ketika dimainkan sendiri,
tetapi terlalu keras atau terlalu lembut pada susunan MIDI. Lagu MIDI populer
atau lagu yang memiliki rekaman asli yang dapat diakses secara sah dapat
digunakan sebagai referensi untuk mendengarkan seberapa alami instrumen
tersebut tampil dalam campuran.

Yang dibandingkan pada metode ini adalah:

- **Gain relatif antarinstrumen**, bukan hanya amplitudo satu satuan drum;
- balance drum melawan melodi dan bass;
- transisi intro, verse, chorus, dan break;
- jumlah peristiwa MIDI serta kepadatan aransemen;
- artikulasi dan dinamika yang dihasilkan PAT atau MIDI player;
- perbedaan pencocokan awal lagu, tempo, key, dan panjang audio.

##### Menyiapkan lagu uji

1. Pilih satu lagu referensi yang memiliki MIDI atau aransemen MIDI yang
   legal dan sudah disesuaikan untuk General MIDI.
2. Pastikan MIDI memiliki informasi tempo dan urutan part yang dapat
   dibandingkan dengan rekaman asli.
3. Sinkronkan durasi awal, tempo, dan volume monitor. Hindari membandingkan
   satu versi yang sudah diproses mastering keras dengan versi MIDI mentah
   tanpa memperhitungkan perbedaan mastering.
4. Render lagu dengan preset GUS yang sedang diuji pada browser atau
   aplikasi player.
5. Bandingkan dengan rekaman asli pada potongan yang sama, idealnya 15–30
   detik untuk intro, verse, chorus, dan akhir lagu.
6. Dengarkan satu kali untuk keseluruhan, lalu ulangi dengan fokus pada satu
   jenis instrumen pada setiap putaran.

Untuk pengujian gain, gunakan versi hasil sintesis sebagai satu sumber
utama lalu bandingkan dengan versi asli secara bergantian. Jangan membiarkan
volume monitor berubah saat berpindah sumber. Jika perangkat lunak audio
memungkinkan, lakukan loudness matching atau kurangi level referensi dengan
sejumlah dB yang sama pada dua versi agar perbedaan timbre dan gain tetap
adil.

##### Pemetaan parameter gain

Pada preset, level dihitung dari dua lapisan:

```text
master gain koleksi × gain preset
```

Untuk drum:

- `gain` pada setiap drum mengatur level individual;
- `gain` pada koleksi drum mengatur level seluruh bank drum;
- `preset.gain` pada instrumen melodi mengalikan gain koleksi melodi;
- `amplitude` pada tone, membrane, metallic, impact, dan noise mengatur
  keseimbangan internal satu preset.

Jadi masalah gain harus dibagi ke tingkatan yang tepat:

- Jika satu kick terlalu keras dibanding snare, sesuaikan `gain` kick atau
  snare pada preset drum.
- Jika seluruh drum terlalu keras dalam lagu, sesuaikan master gain koleksi
  drum.
- Jika satu tipe drum terlalu tajam secara internal, sesuaikan `amplitude`
  lapisan penyebabnya sebelum mengubah gain preset.
- Jika melodi terlalu lembut terhadap bass dan drum, sesuaikan gain koleksi
  melodi atau `gain` preset melodi yang bersangkutan.

##### Sinyal yang perlu dicari

Pada lagu MIDI populer, tentukan terlebih dahulu instrumen mana yang paling
mudah terlihat, misalnya kick, snare, hi-hat, gitar, piano, atau brass.
Lalu jawab pertanyaan berikut:

- Apakah kick menjulang terlalu jauh pada chorus?
- Apakah snare hilang saat melodi bertambah padat?
- Apakah hi-hat terlalu nyaring dibanding cymbal yang lain?
- Apakah bass kehilangan body saat drum masuk?
- Apakah melodi terlalu tajam, lembut, atau tidak natural?
- Apakah peristiwa MIDI drum terlalu padat atau terlalu jarang?

Jangan membuat semua instrumen keras. Tuning yang baik adalah mencari
keseimbangan relatif, batas puncak, dan transisi dinamis yang stabil.

##### Uji gain berjenjang

Tuning gain dapat dibagi menjadi tiga tahap:

1. **Tuning mono**
   - Dengarkan satu instrumen pada satu waktu.
   - Pastikan patch tidak terlalu keras atau tidak terlalu tipis.
   - Hindari normalisasi individual yang membuat semua sample mempunyai
     puncak yang sama meskipun karakter aslinya berbeda.

2. **Tuning pasangan**
   - Bandingkan kick dengan bass;
   - snare dengan hi-hat;
   - melodi dengan chord;
   - lead dengan backing yang berirama cepat.

3. **Tuning susunan penuh**
   - Mainkan seluruh lagu MIDI.
   - Periksa intro, verse, chorus, break, dan ending.
   - Catat perubahan pada potongan yang paling berat dan paling hening.

Untuk parameter drum, aturan awal yang aman adalah mengubah gain dalam
langkah kecil seperti `0.02–0.05` sebelum perubahan besar. Untuk patch
melodi, gunakan `gain` yang sama di banyak zona bila instrumen memang
memerlukan karakter level seragam. Jangan menetralkan gain melodi hanya
dengan mengandalkan satu nota yang dimainkan keras.

##### Masalah clipping pada pengujian awal

Pengujian susunan awal dapat mengalami clipping atau pemotongan puncak
audio apabila beberapa instrumen dibunyikan secara bersamaan. Salah satu
masalah yang ditemukan adalah bunyi gitar akustik dan piano yang dimainkan
pada waktu hampir bersamaan dapat menghasilkan penjumlahan amplitudo lebih
besar daripada nilai yang dapat direpresentasikan oleh jalur pemrosesan atau
dikodekan ke sampel PCM.

Clipping terjadi ketika jumlah sampel dari dua atau lebih instrumen melampaui
batas positif atau negatif PCM. Pada kondisi tersebut, gelombang tidak lagi
dapat direpresentasikan secara linear dan puncaknya dipotong. Apabila
gelombang kedua instrumen memiliki fase dan frekuensi yang sama atau hampir
sama, interferensi konstruktif dapat memperbesar amplitudo gabungan.
Efek ini tidak terbatas pada frekuensi rendah, tetapi kontribusi frekuensi
rendah dapat membuat energi gabungan terasa lebih tebal, lebih besar, dan
lebih sulit dikontrol.

Gitar akustik dan piano sering memuat sebagian besar energi pada rentang
frekuensi rendah dan menengah. Ketika kedua instrumen memiliki kontribusi
fundamental serta harmonik yang tumpang tindih, penjumlahan suara tersebut
dapat meningkatkan puncak campuran meskipun tidak ada instrumen yang
berdiri terlalu keras secara individual. Oleh karena itu, clipping tidak
selalu dapat diselesaikan dengan menurunkan satu instrumen saja.

Solusi yang diterapkan adalah penggunaan high-pass pada instrumen yang
memiliki konten frekuensi rendah berlebih. Pada instrumen melodi, properti
`highpass` dapat mengurangi atau menghilangkan komponen di bawah frekuensi
cutoff sebelum instrumen dicampur ke hasil akhir. Pada gitar akustik,
misalnya, high-pass dapat menghilangkan body frekuensi rendah yang tidak
lagi dibutuhkan, sementara harmonik menengah dan attack tetap dipertahankan.

Penerapan high-pass perlu dibatasi pada frekuensi yang tepat. Penghilangan
frekuensi rendah secara berlebihan dapat membuat instrumen terdengar tipis,
kecil, atau kehilangan transien. Pada proses tuning, parameter dapat diuji
bertahap sebagai berikut:

1. Tinjau terlebih dahulu level masing-masing instrumen secara terpisah.
2. Aktifkan high-pass pada gitar atau piano yang menghasilkan saling
   tumpang tindih frekuensi rendah.
3. Naikkan cutoff sedikit demi sedikit, misalnya mulai pada `80–120 Hz`,
   sesuai karakter instrumen dan rentang nada yang dimainkan.
4. Dengarkan kembali susunan penuh pada bagian chorus atau chord yang
   menimbulkan puncak tertinggi.
5. Turunkan gain koleksi atau gain preset jika pengurangan frekuensi rendah
   belum menurunkan puncak secara memadai.
6. Ulangi pengujian pada speaker dan headphone untuk memastikan body
   instrumen tetap terjaga.

Penerapan high-pass merupakan penyelesaian spektral, sedangkan pengurangan
gain merupakan penyelesaian level. Keduanya harus digunakan sesuai akar
masalah. High-pass diperlukan untuk mengurangi tumpang tindih spektrum,
sedangkan gain menurunkan amplitudo keseluruhan hasil pencampuran. Normalisasi
akhir dapat menurunkan puncak file, tetapi normalisasi tidak menghilangkan
interferensi konstruktif dan dapat membatasi ketajaman setiap transien.

##### Contoh catatan pengujian MIDI

```text
Referensi: lagu populer yang berlisensi
Segmen: chorus, detik 62–74
Masalah: snare tertutup melodi, kick terlalu keras, dan clipping akibat
         interferensi konstruktif antara gitar akustik dan piano
Perubahan: gain snare 0.34 -> 0.38
Perubahan: gain kick 0.50 -> 0.44
Perubahan: highpass gitar dari 0 -> 100 Hz
Hasil: transien terasa lebih jelas, bass dan snare tetap seimbang
Status: diterima setelah uji verse
```

Untuk tiap lagu uji, catatan juga perlu mencatat:

- nama atau identitas lagu MIDI;
- versi preset dan bank GUS;
- tempo dan sample rate;
- potongan yang dibandingkan;
- loudness atau pengaturan volume referensi;
- pemain atau output player yang dipakai;
- hasil pengujian pada headphone dan speaker;
- apakah perubahan memperbaiki satu segmen tetapi merusak segmen lain.

#### 4.5.3 Ukuran Keberhasilan dan Titik Berhenti

Sebuah patch dinyatakan cukup baik untuk dipakai jika:

- pitch utamanya cocok pada rentang yang diharapkan;
- transien dapat dikenali dan tidak menjadi klik atau noise yang tidak
  direncanakan;
- decay cukup panjang atau cukup pendek sesuai instrumen target;
- gain relatif dengan instrumen lain terasa seimbang;
- preset masih terdengar alami pada nada rendah, tengah, dan tinggi;
- suara tidak mengalami distorsi setelah pencampuran dan normalisasi akhir;
- hasil dapat direproduksi dari parameter yang tersimpan;
- perubahan tidak hanya memperbaiki satu lagu tetapi juga mempertahankan
  karakter umum instrumen.

Tuning tidak harus menghasilkan kemiripan absolut dengan instrumen
akustik. Yang lebih penting adalah konsistensi, identitas suara, dan
stabilitas campuran MIDI. Jika dua metode evaluasi bertentangan, gunakan
karakter akustik sebagai acuan timbre dan lagu asli sebagai acuan gain
serta balance. Perubahan yang membuat patch akustik terlalu terang agar
cocok satu lagu dapat merusak seluruh bank pada lagu lain.

Karena lagu populer dan rekaman instrumen dapat berlisensi, salinan audio
sebagai referensi harus diperoleh dan digunakan sesuai hak pengguna.
Manual ini dapat membandingkan karakter suara dan menyimpan parameter
eksperimental, tetapi tidak mewajibkan penyertaan rekaman referensi dalam
repositori atau distribusi hasil.

### 4.6 Manfaat Proyek dan Penerapan di Dunia Nyata

Proyek ini menyediakan cara untuk membentuk dan menyesuaikan suara instrumen
melodi maupun drum melalui preset, lalu menghasilkan berkas GUS Patch (`.pat`)
yang dapat digunakan pada perangkat lunak atau perangkat yang kompatibel.
Manfaat praktisnya meliputi:

- **Membuat atau menyesuaikan aset instrumen:** pengembang dan perancang suara
  dapat mengubah parameter seperti harmonik, envelope, filter, pitch, dan
  lapisan noise, kemudian menghasilkan ulang patch tanpa merekam instrumen
  dari awal.
- **Mempercepat iterasi dan menjaga konsistensi:** preset disimpan sebagai
  data teks yang dapat ditinjau dan dikelola dengan kontrol versi. Perubahan
  parameter dapat diuji dan direproduksi, sedangkan keluaran PAT dapat
  diperbarui per instrumen.
- **Menjadi dasar pembuatan bank instrumen genre lain:** General MIDI
  menyediakan kerangka identitas instrumen yang baku melalui 128 nomor
  program melodi dan pemetaan nada drum yang dapat digunakan sebagai acuan
  awal. Kerangka tersebut dapat dipakai untuk membangun preset genre lain
  tanpa mengubah struktur MIDI yang sudah dikenali player dan sequencer.
- **Mendukung pembelajaran teknis:** kode dan preset dapat digunakan untuk
  mempelajari sintesis suara, pemrosesan sinyal digital, pemetaan nada,
  envelope, filter, loop, serta pembentukan berkas audio biner.

#### Contoh Penerapan

- **Pengembangan gim retro dan multimedia:** membuat patch melodi atau drum
  untuk proyek yang memakai pemutar/synthesizer kompatibel GUS. Untuk engine
  yang tidak membaca PAT, sampel atau pemetaannya dapat dikonversi dengan
  perangkat yang sesuai; hasil konversi perlu diuji kembali.
- **Produksi dan pengujian musik berbasis MIDI:** menggunakan PAT sebagai
  patch instrumen pada sequencer atau synthesizer yang mendukung format GUS
  untuk menyusun, menguji, atau memutar aransemen MIDI.
- **Pembuatan pustaka suara khusus:** menghasilkan patch per instrumen untuk
  kebutuhan karakter suara tertentu, misalnya prototipe soundbank atau
  penggantian satu instrumen tanpa membangun ulang aset instrumen lain.
- **Pembuatan preset genre dari dasar General MIDI:** General MIDI
  (*General MIDI*, GM) berfungsi sebagai fondasi struktural dan referensi
  identitas instrumen. Nomor program, nama GM, dan pemetaan drum tetap dapat
  dipakai sebagai kerangka, tetapi karakter bunyi pada preset dapat disesuaikan
  untuk membentuk genre tertentu.

  Pembuatan genre tidak selalu memerlukan perubahan pada seluruh 128
  instrumen melodi maupun 63 nada drum yang tersedia. Sebagian besar perbedaan
  dapat dicapai dengan mengubah instrumen yang menjadi ciri khas genre
  tersebut. Misalnya, jenis kendang, perkusi logam, gong, suling, rebana,
  gitar akustik, atau drum kit dapat menerima karakter baru melalui preset
  `tones`, `membrane`, `metallic`, `noise`, `noiseBursts`, `impacts`, filter,
  envelope, dan gain. Instrumen yang tidak mengalami perubahan dapat memakai
  preset GM sebagai *fallback*.

  Sebagai contoh, bank Dangdut dapat mempertahankan pemetaan General MIDI
  untuk piano, gitar, brass, dan instrumen pengiring, tetapi mengubah
  instrumen ritmis yang khas agar lebih menyerupai kendang, ketipung, dan
  perkusi daerah. Pada genre lain, ciri khas dapat berupa drum kit yang lebih
  keras, gitar yang lebih disaturasi, atau instrumen melodi yang bernada
  menyerupai alat tradisional.

  Metode penyusunan genre yang disarankan adalah:

  1. Mulai dari bank GM sebagai struktur lengkap dan acuan pemetaan.
  2. Identifikasi instrumen yang paling sering didengar dan paling khas pada
     genre target.
  3. Ubah karakter preset instrumen tersebut pada satu atau beberapa lapisan
     sintesis, bukan langsung mengubah seluruh bank.
  4. Sesuaikan gain relatif dan frekuensi filter agar instrumen khas tidak
     terlalu menonjol atau tertutup instrumen lain.
  5. Uji susunan MIDI yang mewakili genre tersebut, lalu bandingkan dengan
     referensi asli.
  6. Gunakan preset GM sebagai cadangan untuk instrumen yang belum dibuat
     khusus, sehingga pemetaan MIDI tetap utuh dan kompatibel.

  Pendekatan ini mempertahankan kompatibilitas General MIDI sekaligus
  memperluas identitas sonik. Nama atau nomor MIDI tetap menjadi identitas
  pemutar, sedangkan parameter preset menentukan warna, pitch, decay, attack,
  texture, dan gain yang mendeskripsikan ciri genre.
- **Keyboard elektronik dan synthesizer dengan editor preset:** pengguna
  dapat memilih preset melalui antarmuka instrumen atau aplikasi kontrolnya,
  lalu mengubah parameter seperti harmonik, envelope, filter, dan gain untuk
  membentuk karakter suara sesuai kebutuhan. Synthesizer menghasilkan suara
  dari parameter tersebut, sehingga pengguna dapat membuat dan menyimpan
  karakter baru tanpa merekam ulang instrumen. Jika perangkat tidak dapat
  memproses parameter preset secara langsung, preset dapat dirender ke format
  patch atau soundbank yang didukung perangkat, lalu dimuat apabila fitur
  impor tersedia.
- **Plugin parametrik pada DAW menggunakan PAT, SF2, dan SF3:** preset dapat
  dirancang di proyek ini dan digunakan sebagai dasar pembentukan paket suara
  untuk modul atau plugin sampler yang dijalankan dalam *Digital Audio
  Workstation* (DAW). Plugin dapat membentuk sampel GUS Patch (`.pat`), SF2,
  atau SF3 dari parameter preset setiap kali preset digunakan atau diekspor,
  sehingga DAW tidak perlu menyimpan satu set sampel statis untuk setiap
  karakter instrumen. Pengguna dapat mengubah parameter harmonik, envelope,
  filter, pitch, gain, noise, dan lapisan resonansi untuk mendapatkan warna
  bunyi yang unik pada setiap komposisi, sekaligus menghasilkan keluaran yang
  dapat digunakan kembali oleh pemain MIDI atau sampler kompatibel. Untuk
  implementasi nyata, plugin perlu menyediakan antarmuka preset, fungsi
  generate/render, pemeriksaan zona nada, dan konverter atau ekspor ke format
  PAT, SF2, atau SF3. Pemetaan nada, loop, dan envelope hasil konversi tetap
  harus diuji pada engine yang menjadi target.
- **Pembuatan SoundFont untuk plugin DAW:** preset dapat dirancang di proyek
  ini, lalu PAT dikonversi dengan perangkat lunak yang sesuai ke SF2 atau SF3
  untuk dimuat pada plugin sampler yang mendukung format tersebut. Konversi
  bukan fungsi langsung modul ini; pemetaan nada, loop, dan envelope perlu
  diperiksa kembali setelah konversi.
- **Pembuatan efek suara untuk aplikasi:** komponen drum, noise, impact, dan
  click dapat dikustomisasi untuk membuat sumber bunyi pendek. Sampel dalam
  PAT perlu diekstrak atau dikonversi ke WAV atau format audio yang didukung
  aplikasi. Sintesis ini dapat mengurangi ketergantungan pada sampel pihak
  ketiga, tetapi penggunaan bebas royalti hanya dapat dinyatakan jika lisensi
  kode, preset, dan seluruh komponen yang digunakan memang mengizinkannya.
- **Pendidikan dan demonstrasi audio digital:** menunjukkan hubungan antara
  parameter preset dengan hasil suara serta tahapan dari sintesis PCM hingga
  pengodean patch.

Penerapan tersebut tidak terbatas pada format GUS. Modul ini menghasilkan
patch instrumen dalam format PAT, yang dapat dikonversi dengan alat konversi
yang sesuai ke format lain yang didukung oleh player. Modul ini menghasilkan
patch instrumen, bukan sequencer MIDI atau engine gim; integrasi dan pemeriksaan
hasil pemutaran dilakukan pada aplikasi tujuan. Contoh penggunaan menghasilkan
satu PAT per instrumen atau identitas drum, sehingga penyusunan bank lengkap
dan konversi ke format tujuan merupakan langkah integrasi tersendiri.

## 5. Tahapan Pembentukan Berkas

1. Koleksi preset melodi dan drum dimuat ke halaman.
2. Objek `ProjectPatchGenerator` diinisialisasi dengan sample rate dan, apabila
   diperlukan, durasi yang ditentukan.
3. Jenis instrumen dan identitasnya ditentukan melalui nomor program melodi
   atau nomor nada drum.
4. Metode `generate({ isDrum, program, pitchFrom, pitchTo })` memproses preset.
   Untuk drum, parameter `program` berisi nomor nada drum.
5. Hasil `generate()` berupa objek JavaScript, bukan berkas PAT siap unduh.
   Data sampel tersedia pada
   `result.patch.instruments[0].layers[0].samples[0]`.
6. `GusPatchEncoder.encode()` mengodekan data sampel dan metadata menjadi
   berkas PAT.
7. Pada contoh distribusi, berkas PAT dimasukkan ke ZIP dengan metode `STORE`
   (tanpa kompresi).

Contoh berikut menggunakan rentang nada MIDI `0–127` dan menghasilkan satu
sampel. Implementasi ekspor instrumen melodi dapat menggunakan beberapa zona
sampel; contoh ini dibatasi pada satu sampel per PAT.

### Profil Ketelitian Zona Melodi

Generator menyimpan profil fallback di `JSGUS/ProjectPatchGenerator.js` untuk
menentukan zona jika preset tidak menyediakan `preset.zones`. Namun, fallback
tersebut tidak digunakan oleh preset nyata yang dibahas di bawah: semua program
`0–127` pada bank `0` di sepuluh berkas `JSGUS/presets/*/melodic.json` sudah
memiliki override zona. Karena itu, tidak ada instrumen dalam koleksi preset
tersebut yang memakai profil 19 zona.

#### Pembagian pada preset aktual

Override `preset.zones` diprioritaskan oleh generator. Jumlah dan lebar zona
yang benar-benar digunakan adalah sebagai berikut. Pemetaan bank `0` konsisten
di semua genre; yang berbeda antargenre adalah parameter suaranya.

| Profil preset aktual | Program General MIDI | Jumlah zona | Lebar zona berurutan |
| --- | --- | ---: | --- |
| Piano, chromatic, gitar, strings, brass, reed, dan pipe | 0–3, 5–15, 26, 28–31, 40–47, 56–77, 79 | 12 | `[25, 13, 8, 6, 5, 5, 5, 5, 5, 8, 12, 31]` |
| Electric Piano 1 | 4 | 4 | `[49, 19, 19, 41]` |
| Organ, ensemble, dan lead | 16–23, 50–55, 80–87 | 10 | `[12, 12, 12, 12, 12, 12, 12, 12, 12, 20]` |
| Acoustic Guitar | 24–25 | 10 | `[18, 12, 10, 8, 8, 8, 8, 10, 14, 32]` |
| Electric Clean Guitar | 27 | 9 | `[42, 5, 5, 4, 5, 4, 3, 4, 56]` |
| Bass | 32–39 | 15 | `[6, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 8, 9, 23, 32]` |
| Strings 1–2 | 48–49 | 9 | `[12, 12, 12, 12, 12, 12, 12, 12, 32]` |
| Whistle | 78 | 3 | `[52, 20, 56]` |
| Pad, FX, dan SFX | 88–95, 97–119, 121–127 | 6 | `[20, 20, 20, 20, 20, 28]` |
| FX (Rain) | 96 | 2 | `[84, 44]` |
| Fret Noise | 120 | 11 | `[12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 8]` |

Angka pada kolom lebar adalah jumlah nada per zona, bukan batas nada. Generator
membentuk zona secara berurutan mulai dari MIDI `0`; setiap susunan di atas
berjumlah `128` dan berakhir pada MIDI `127`. Contohnya, program `0` memakai
12 zona dengan lebar `[25, 13, 8, 6, 5, 5, 5, 5, 5, 8, 12, 31]`. Program `4`,
`27`, `78`, `96`, dan `120` juga memiliki pembagian khusus.

Enam genre (`gm`, `gambus`, `keroncong`, `lagu-anak`, `pop-minang`, dan `rock`)
juga menyediakan bank variasi `1–4` untuk program `30`. Keempat variasi itu
menggunakan susunan 12 zona yang sama dengan program `30` pada bank `0`.

Nilai `preset.zones` adalah lebar tiap zona, bukan batas nada. Rentang dibentuk
berurutan dari nada `0`; misalnya delapan zona dengan lebar
`[16, 16, 16, 16, 16, 16, 16, 16]` mencakup seluruh 128 nada MIDI. Jika jumlah
kumulatif mencapai atau melewati `128`, generator berhenti memproses zona
berikutnya dan memotong zona yang melewati batas agar rentang terakhir berakhir
pada nada `127`. Jika jumlahnya kurang dari `128`, sisa rentang ditambahkan ke
zona terakhir yang digunakan. Override ini hanya untuk instrumen melodi;
rentang drum tetap menggunakan pemetaan drum yang sudah ada.

## 6. Contoh Implementasi HTML Mandiri

Untuk menjalankan contoh, berkas HTML ditempatkan pada direktori yang sama
dengan folder `JSGUS` dan `jszip`, kemudian disajikan melalui server web lokal
atau server aplikasi agar skrip dapat dimuat melalui HTTP. Contoh ini tidak
mengasumsikan pemuatan berkas secara langsung melalui `file://`.

Contoh aplikasi lengkap tersedia pada `contoh.html`. Aplikasi tersebut memuat
preset GM melalui dua berkas JSON berikut:

- `JSGUS/presets/gm/melodic.json`
- `JSGUS/presets/gm/drum.json`

Kedua berkas dimuat menggunakan `fetch()` dan diteruskan ke konstruktor
`ProjectPatchGenerator` sebagai `melodicPresets` dan `drumPresets`. Setelah
preset dimuat, aplikasi dapat menampilkan daftar 128 instrumen melodi atau
daftar instrumen drum yang tersedia. Untuk menghasilkan satu instrumen,
pengguna memilih jenis, identitas MIDI, dan opsi durasi atau waveform, lalu
menekan tombol `Buat dan dengarkan`. Hasil PCM ditampilkan pada canvas
gelombang, diputar melalui Web Audio API, dan dapat diunduh sebagai satu
berkas `.pat`.

### Ekspor Batch Seluruh Instrumen GM

Aplikasi juga menyediakan tombol `Buat ZIP semua PAT`. Tombol tersebut
merender seluruh 128 program melodi dan seluruh instrumen drum pada preset GM,
lalu mengemas hasilnya ke dalam `gus-patches-gm.zip` menggunakan JSZip API
dengan kompresi `STORE`. Kompresi `STORE` berarti berkas PAT tidak dikompresi
di dalam ZIP.

Masa generasi ditampilkan dalam progress bar pada panel aplikasi. Nilai
progress bertambah seiring setiap preset melodi dan drum selesai dirender,
kemudian berubah menjadi informasi pengemasan saat JSZip menyusun berkas ZIP.
Teks status juga menampilkan instrumen MIDI yang sedang diproses agar pengguna
dapat mengetahui kemajuan batch.

Struktur ZIP yang dihasilkan adalah:

```text
gus-patches-gm.zip
├── timidity.cfg
├── melodic/
│   ├── 000-acoustic-grand-piano.pat
│   ├── 001-bright-piano.pat
│   └── 127-...-gunshot.pat
└── drum/
    ├── 025-snare-roll.pat
    ├── 038-acoustic-snare.pat
    └── 087-open-surdo.pat
```

Nama berkas diawali dengan tiga digit kode MIDI yang diberi padding nol.
Contoh `000`, `038`, dan `127` memastikan urutan berkas sesuai identitas
MIDI, sehingga:

- kode `000–127` pada folder `melodic/` merupakan nomor program melodi;
- kode pada folder `drum/` merupakan nomor nada drum GM yang tersedia;
- nama instrumen setelah kode bersifat deskriptif dan dibentuk dari
  `name` preset dengan karakter selain huruf atau angka diganti `-`.

`timidity.cfg` dibuat pada akar ZIP. Berkas ini memetakan seluruh program
melodi ke `bank 0` dan seluruh nada drum ke `drumset 0`:

```text
bank 0
0 melodic/000-acoustic-grand-piano.pat
1 melodic/001-bright-piano.pat
...
127 melodic/127-gunshot.pat

drumset 0
25 drum/025-snare-roll.pat
38 drum/038-acoustic-snare.pat
...
87 drum/087-open-surdo.pat
```

Format aktual dibuat langsung pada aplikasi sebagai baris teks dengan
`dir .`, lalu setiap jalur pat relatif menggunakan folder `melodic/` atau
`drum/`. Konfigurasi ini dapat digunakan sebagai dasar pengujian pada
TiMidity atau LibTiMidityPlayer. Jalur dan nama berkas harus tetap
dipertahankan saat ZIP diekstrak.

Catatan untuk implementasi batch:

- Melodi selalu dirender dengan rentang MIDI `0–127`.
- Durasi melodi batch menggunakan dua detik.
- Drum menggunakan durasi yang ditetapkan pada masing-masing preset.
- Setiap hasil diperiksa melalui
  `result.patch.instruments[0].layers[0].samples[0]`.
- `GusPatchEncoder.encode()` mengubah sampel PCM dan metadata menjadi berkas
  PAT.
- Data GM drum pada contoh saat ini memuat 63 instrumen, karena beberapa
  nomor drum GM memang tidak digunakan atau tidak disediakan oleh preset.
  Aplikasi menghitung jumlah drum dari `generator.getPrograms(true)` dan tidak
  membuat placeholder untuk seluruh rentang 128 nada.
- Generasi diselingi dengan `requestAnimationFrame()` agar browser dapat
  memperbarui progress bar dan status selama proses berjalan.
- Jumlah drum mengikuti preset yang tersedia pada data GM, bukan diasumsikan
  selalu mencapai 63 identitas nada.

Contoh batch dalam kode disederhanakan menjadi pola berikut:

```javascript
const zip = new JSZip();
const melodicFolder = zip.folder("melodic");
const drumFolder = zip.folder("drum");
const cfg = ["dir .", "", "bank 0"];

for (let program = 0; program < 128; program++) {
  const result = generator.generate({
    isDrum: false,
    program,
    pitchFrom: 0,
    pitchTo: 127
  });
  const sample = result.patch.instruments[0].layers[0].samples[0];
  const pat = GusPatchEncoder.encode({
    name: result.name,
    samples: [sample]
  });
  const code = String(program).padStart(3, "0");
  const fileName = `${code}-${safeFileName(result.name)}.pat`;
  melodicFolder.file(fileName, pat);
  cfg.push(`${program} melodic/${fileName}`);
}

cfg.push("", "drumset 0");
for (const instrument of generator.getPrograms(true)) {
  const result = generator.generate({
    isDrum: true,
    program: instrument.id,
    pitchFrom: 0,
    pitchTo: 127
  });
  const sample = result.patch.instruments[0].layers[0].samples[0];
  const pat = GusPatchEncoder.encode({
    name: result.name,
    samples: [sample]
  });
  const code = String(instrument.id).padStart(3, "0");
  const fileName = `${code}-${safeFileName(result.name)}.pat`;
  drumFolder.file(fileName, pat);
  cfg.push(`${instrument.id} drum/${fileName}`);
}

zip.file("timidity.cfg", cfg.join("\n"));

const blob = await zip.generateAsync({
  type: "blob",
  compression: "STORE"
});
```

```html
<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Contoh Pembuat GUS Patch</title>
  <style>
    body {
      max-width: 980px;
      margin: 32px auto;
      padding: 0 16px;
      font-family: system-ui, sans-serif;
    }
    .grid {
      display: grid;
      grid-template-columns: 280px minmax(0, 1fr);
      gap: 16px;
    }
    label, select, input, button {
      display: block;
      width: 100%;
      box-sizing: border-box;
    }
    label { margin-top: 12px; }
    select, input, button {
      min-height: 38px;
      margin-top: 6px;
    }
    .actions {
      display: flex;
      gap: 8px;
    }
    .actions button { width: auto; }
    #progressWrap { display: none; margin-top: 12px; }
    #progressWrap.visible { display: block; }
    #progressTrack {
      height: 10px;
      overflow: hidden;
      border: 1px solid #777;
    }
    #progressValue {
      width: 0;
      height: 100%;
      background: #69a8ff;
    }
    canvas {
      width: 100%;
      height: 280px;
      border: 1px solid #777;
    }
    @media (max-width: 700px) {
      .grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <h1>Pembuat GUS Patch</h1>
  <p>Contoh sintesis dengan preset General MIDI drum dan melodi.</p>

  <div class="grid">
    <aside>
      <label for="kind">Jenis instrumen</label>
      <select id="kind">
        <option value="melodic">Melodi</option>
        <option value="drum">Drum</option>
      </select>

      <label for="instrument">Instrumen</label>
      <select id="instrument"></select>

      <div id="melodicOptions">
        <label for="pitch">Nada MIDI preview</label>
        <input id="pitch" type="number" min="0" max="127" value="60">

        <label for="duration">Durasi melodi (detik)</label>
        <input id="duration" type="number" min="0.1" max="10"
               step="0.1" value="2">

        <label for="waveform">Bentuk gelombang</label>
        <select id="waveform">
          <option value="preset">Mengikuti preset</option>
          <option value="sine">Sine</option>
          <option value="triangle">Triangle</option>
          <option value="square">Square</option>
          <option value="saw">Saw</option>
          <option value="pluck">Pluck</option>
        </select>
      </div>

      <div class="actions">
        <button id="generate" type="button">Buat dan dengarkan</button>
        <button id="download" type="button" disabled>Unduh PAT</button>
        <button id="generateZip" type="button">Buat ZIP semua PAT</button>
      </div>

      <p id="status" role="status">Memuat preset…</p>
      <div id="progressWrap">
        <span id="progressText">Menyiapkan…</span>
        <strong id="progressPercent">0%</strong>
        <div id="progressTrack"
             role="progressbar"
             aria-valuemin="0"
             aria-valuemax="100"
             aria-valuenow="0">
          <div id="progressValue"></div>
        </div>
      </div>
    </aside>

    <section>
      <canvas id="waveformCanvas" width="900" height="280"></canvas>
      <div id="details"></div>
    </section>
  </div>

  <script src="JSGUS/ProjectPatchGenerator.js"></script>
  <script src="jszip/jszip.js"></script>
  <script>
    (() => {
      const kindInput = document.getElementById("kind");
      const instrumentInput = document.getElementById("instrument");
      const pitchInput = document.getElementById("pitch");
      const durationInput = document.getElementById("duration");
      const waveformInput = document.getElementById("waveform");
      const melodicOptions = document.getElementById("melodicOptions");
      const generateButton = document.getElementById("generate");
      const downloadButton = document.getElementById("download");
      const generateZipButton = document.getElementById("generateZip");
      const statusElement = document.getElementById("status");
      const progressWrap = document.getElementById("progressWrap");
      const progressText = document.getElementById("progressText");
      const progressPercent = document.getElementById("progressPercent");
      const progressValue = document.getElementById("progressValue");
      const progressTrack = document.getElementById("progressTrack");
      const canvas = document.getElementById("waveformCanvas");
      const context = canvas.getContext("2d");
      const details = document.getElementById("details");

      let generator;
      let currentResult;
      let audioContext;

      async function loadJson(path) {
        const response = await fetch(path);
        if (!response.ok) {
          throw new Error(`Gagal memuat ${path}: ${response.status}`);
        }
        return response.json();
      }

      function setStatus(text) {
        statusElement.textContent = text;
      }

      function updateProgress(completed, total, text) {
        const percent = Math.round(completed / Math.max(1, total) * 100);
        progressWrap.classList.add("visible");
        progressText.textContent = text;
        progressPercent.textContent = `${percent}%`;
        progressValue.style.width = `${percent}%`;
        progressTrack.setAttribute("aria-valuenow", String(percent));
      }

      function getSample(result) {
        return result.patch.instruments[0].layers[0].samples[0];
      }

      function safeFileName(value) {
        return value.toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 48) || "gus-patch";
      }

      function downloadBlob(blob, fileName) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      function sampleToFloats(sample) {
        const view = new DataView(
          sample.pcm.buffer,
          sample.pcm.byteOffset,
          sample.pcm.byteLength
        );
        const values = new Float32Array(sample.pcm.length / 2);
        for (let i = 0; i < values.length; i++) {
          const value = view.getInt16(i * 2, true);
          values[i] = value / (value < 0 ? 32768 : 32767);
        }
        return values;
      }

      function drawWaveform(sample) {
        const values = sampleToFloats(sample);
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.strokeStyle = "#246bfd";
        context.beginPath();
        for (let x = 0; x < canvas.width; x++) {
          const index = Math.floor(x * values.length / canvas.width);
          const y = canvas.height / 2 - values[index] * canvas.height * 0.43;
          if (x === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.stroke();
      }

      async function previewSample(sample) {
        audioContext = audioContext ||
          new (window.AudioContext || window.webkitAudioContext)();
        if (audioContext.state === "suspended") await audioContext.resume();

        const buffer = audioContext.createBuffer(
          1,
          sample.pcm.length / 2,
          sample.sampleRate
        );
        buffer.copyToChannel(sampleToFloats(sample), 0);
        const source = audioContext.createBufferSource();
        source.buffer = buffer;
        source.connect(audioContext.destination);
        source.start();
      }

      function populateInstruments() {
        const isDrum = kindInput.value === "drum";
        instrumentInput.replaceChildren();
        melodicOptions.hidden = isDrum;

        for (const item of generator.getPrograms(isDrum)) {
          const option = document.createElement("option");
          option.value = String(item.id);
          option.textContent = `${item.id} - ${item.name}`;
          instrumentInput.appendChild(option);
        }
        instrumentInput.value = isDrum ? "38" : "0";
      }

      async function generatePatch() {
        generateButton.disabled = true;
        downloadButton.disabled = true;
        try {
          const isDrum = kindInput.value === "drum";
          const program = Number(instrumentInput.value);
          const options = {
            isDrum,
            program,
            pitchFrom: 0,
            pitchTo: 127
          };

          if (!isDrum) {
            const pitch = Number(pitchInput.value);
            if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) {
              throw new Error("Nada preview harus 0–127.");
            }
            const duration = Number(durationInput.value);
            if (!(duration > 0) || duration > 10) {
              throw new Error("Durasi harus 0,1–10 detik.");
            }
            options.pitchFrom = pitch;
            options.pitchTo = pitch;
            if (waveformInput.value !== "preset") {
              options.waveform = waveformInput.value;
            }
            generator.duration = duration;
            generator.usePresetDuration = false;
          }

          currentResult = generator.generate(options);
          const sample = getSample(currentResult);
          drawWaveform(sample);
          details.textContent =
            `${currentResult.name} | ${sample.sampleRate} Hz | ` +
            `${(sample.pcm.length / 2 / sample.sampleRate).toFixed(3)} detik`;
          downloadButton.disabled = false;
          setStatus("GUS Patch berhasil dibuat.");
          await previewSample(sample);
        } catch (error) {
          setStatus(error.message);
        } finally {
          generateButton.disabled = false;
        }
      }

      function downloadPat() {
        if (!currentResult) return;
        const sample = getSample(currentResult);
        const pat = GusPatchEncoder.encode({
          name: currentResult.name,
          samples: [sample]
        });
        const fileName =
          `${safeFileName(currentResult.name)}.pat`;
        downloadBlob(
          new Blob([pat], { type: "application/octet-stream" }),
          fileName
        );
      }

      async function generateAllZip() {
        generateButton.disabled = true;
        downloadButton.disabled = true;
        generateZipButton.disabled = true;

        try {
          generator.duration = 2;
          generator.usePresetDuration = false;

          const zip = new JSZip();
          const melodicFolder = zip.folder("melodic");
          const drumFolder = zip.folder("drum");
          const drumPrograms = generator.getPrograms(true);
          const total = 128 + drumPrograms.length;
          const melodicEntries = [];
          const drumEntries = [];

          for (let program = 0; program < 128; program++) {
            const text =
              `Membuat melodi ${program + 1}/128: MIDI ${program}`;
            setStatus(text);
            updateProgress(program + 1, total, text);

            const result = generator.generate({
              isDrum: false,
              program,
              pitchFrom: 0,
              pitchTo: 127
            });
            const pat = GusPatchEncoder.encode({
              name: result.name,
              samples: [getSample(result)]
            });
            const code = String(program).padStart(3, "0");
            const fileName = `${code}-${safeFileName(result.name)}.pat`;
            melodicFolder.file(fileName, pat);
            melodicEntries.push({program, fileName});
            await new Promise(resolve => requestAnimationFrame(resolve));
          }

          for (let i = 0; i < drumPrograms.length; i++) {
            const instrument = drumPrograms[i];
            const text =
              `Membuat drum ${i + 1}/${drumPrograms.length}: MIDI ${instrument.id}`;
            setStatus(text);
            updateProgress(128 + i + 1, total, text);

            const result = generator.generate({
              isDrum: true,
              program: instrument.id,
              pitchFrom: 0,
              pitchTo: 127
            });
            const pat = GusPatchEncoder.encode({
              name: result.name,
              samples: [getSample(result)]
            });
            const code = String(instrument.id).padStart(3, "0");
            const fileName = `${code}-${safeFileName(result.name)}.pat`;
            drumFolder.file(fileName, pat);
            drumEntries.push({note: instrument.id, fileName});
            await new Promise(resolve => requestAnimationFrame(resolve));
          }

          const cfg = ["# Generated by Planetbiru", "dir .", "", "bank 0"];
          melodicEntries.forEach(entry => {
            cfg.push(`${entry.program} melodic/${entry.fileName}`);
          });
          cfg.push("", "drumset 0");
          drumEntries.forEach(entry => {
            cfg.push(`${entry.note} drum/${entry.fileName}`);
          });
          cfg.push("");
          zip.file("timidity.cfg", cfg.join("\n"));

          setStatus("Mengemas ZIP tanpa kompresi…");
          updateProgress(total, total, "Mengemas ZIP tanpa kompresi");
          const blob = await zip.generateAsync({
            type: "blob",
            compression: "STORE",
            mimeType: "application/zip"
          }, metadata => {
            updateProgress(
              total,
              total,
              `Mengemas ZIP: ${Math.round(metadata.percent)}%`
            );
          });

          downloadBlob(blob, "gus-patches-gm.zip");
          setStatus(
            `ZIP selesai: ${melodicEntries.length} melodi dan ` +
            `${drumEntries.length} drum.`
          );
        } catch (error) {
          setStatus(error.message);
        } finally {
          generateButton.disabled = false;
          generateZipButton.disabled = false;
        }
      }

      kindInput.addEventListener("change", populateInstruments);
      generateButton.addEventListener("click", generatePatch);
      downloadButton.addEventListener("click", downloadPat);
      generateZipButton.addEventListener("click", generateAllZip);

      (async () => {
        try {
          const [melodicPresets, drumPresets] = await Promise.all([
            loadJson("JSGUS/presets/gm/melodic.json"),
            loadJson("JSGUS/presets/gm/drum.json")
          ]);
          generator = new ProjectPatchGenerator({
            sampleRate: 22050,
            duration: 2,
            melodicPresets,
            drumPresets
          });
          populateInstruments();
          setStatus("Preset GM berhasil dimuat.");
        } catch (error) {
          setStatus(`${error.message} Jalankan melalui server HTTP.`);
          generateButton.disabled = true;
          generateZipButton.disabled = true;
        }
      })();
    })();
  </script>
</body>
</html>
```

### Catatan Penggunaan Contoh

- Pada mode melodi, nilai yang dimasukkan merupakan nomor program MIDI. Pada
  mode drum, nilai tersebut merupakan nomor `note` yang tersedia di preset
  drum; nilai awal contoh adalah `25`.
- Contoh menggunakan sample rate `22050` Hz dan mengikuti durasi bawaan
  generator serta preset.
- Status loop dan envelope patch dipertahankan. Data PCM dikonversi dari byte
  menjadi sampel float sebelum dikirim ke encoder, kemudian satu berkas PAT
  dimasukkan ke ZIP dengan `compression: 'STORE'`.
- Apabila nomor drum tidak tersedia atau preset tidak lolos validasi, halaman
  menampilkan pesan kesalahan dan tidak menghasilkan ZIP.

## 7. Pemeriksaan Hasil

1. Arsip hasil unduhan memiliki ekstensi `.zip`.
2. Isi arsip terdiri atas tepat satu berkas `.pat` dengan metode kompresi
   `Store`/`Stored` (tanpa kompresi).
3. Berkas PAT dapat diekstrak, memiliki ukuran lebih dari nol, dan dapat
   dibuka oleh aplikasi yang mendukung format GUS.
4. Pemutaran diuji pada beberapa nada yang sesuai. Sampel satu zona dapat
   menunjukkan karakter berbeda pada nada yang jauh dari frekuensi dasarnya.
5. Apabila hasil tidak sesuai, pemeriksaan mencakup identitas program/nada,
   urutan pemuatan skrip, konsol browser, serta nilai dan struktur objek
   `preset`.

Berkas PAT yang dihasilkan menggunakan format patch GUS dengan header
`GF1PATCH110` dan sampel PCM signed 16-bit little-endian. Dokumen ini
merangkum fungsi, alur pemrosesan, format keluaran, dan batasan teknis modul
berdasarkan implementasi sumber yang dirujuk.

## 8. Implementasi Kotlin/JVM dan Ekspor Koleksi Multi-bank

Direktori `JSGUS/kotlin` berisi implementasi generator Kotlin/JVM yang dapat
digunakan sebagai library maupun program mandiri. Kode memakai JDK dan Kotlin
standard library tanpa dependensi runtime pihak ketiga. Parser dan loader
membaca katalog `JSGUS/presets/preset.json`, menerapkan overlay bank terhadap
bank dasar, dan memangkas deskripsi instrumen menjadi maksimum 60 Unicode code
points.

Komponen utamanya meliputi:

- `ProjectPresetLoader.kt` untuk membaca preset, memperoleh daftar bank, dan
  menggabungkan instrumen override dengan bank dasar;
- `AudioRenderers.kt` untuk render melodi dan drum;
- `GusPatchEncoder.kt` untuk serialisasi header, zona, dan sampel PCM PAT;
- `ProjectPatchGenerator.kt` sebagai API generator instrumen;
- `ExportPresetCollection.kt` untuk membuat `timidity.cfg` dan berkas PAT
  seluruh instrumen yang didefinisikan pada tiap bank; dan
- `Main.kt` serta `export-presets.bat` sebagai antarmuka CLI dan perintah
  Windows.

Batch file membangun JAR sementara, lalu mengekspor satu preset set beserta
semua bank-nya. Jalankan dari root repositori; Java dan `kotlinc` harus tersedia
di `PATH`:

```bat
JSGUS\kotlin\export-presets.bat gm
```

Hasil bawaan disimpan di
`JSGUS/kotlin/exports/gm-gus-patches`. Untuk preset set lain atau direktori
tujuan khusus:

```bat
JSGUS\kotlin\export-presets.bat rock D:\exports\rock-gus-patches
```

Koleksi berisi satu `timidity.cfg` dengan path relatif serta berkas PAT pada
struktur `<bank>/tone/` dan `<bank>/drum/`. PAT melodi dapat berisi beberapa
sampel zona nada dalam satu instrumen; PAT drum berisi satu sampel per note.
Jika direktori keluaran sudah ada, eksportir menolak menimpa file kecuali
`--overwrite` diberikan. Saat diaktifkan, hanya file hasil generator yang
diganti; file lain dalam direktori tetap dipertahankan.

API yang sama dapat dipanggil langsung dari aplikasi Kotlin/JVM lain:

```kotlin
import java.nio.file.Path
import jsgus.ProjectPresetCollectionExporter

val result = ProjectPresetCollectionExporter().export(
    presetSetId = "gm",
    outputDirectory = Path.of("JSGUS/kotlin/exports/gm-gus-patches")
)
println("PAT: ${result.patchCount}; bank: ${result.bankCount}")
```

Untuk menghasilkan satu PAT, aplikasi dapat memanggil
`ProjectPatchGenerator.generatePat(GenerateOptions(program = 30))`. Kotlin
memproses `lowRegisterLayer` dan `lowRegisterHarmonics`, tetapi belum
menerapkan `lowRegisterDecay`. Renderer Kotlin merupakan implementasi mandiri
dan belum menjamin PCM bit-identik dengan generator PHP atau C/WASM.
