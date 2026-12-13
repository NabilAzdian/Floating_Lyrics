<p align="center">
  <a href="#id"><strong>🇮🇩 Bahasa Indonesia</strong></a> · <a href="#en"><strong>🇺🇸 English</strong></a>
</p>
<p align="center">
  <img src="assets/app-icon.png" width="76" alt="">
</p>
<h1 align="center">Floating Lyrics</h1>
<p align="center">
  Lirik lagu di atas jendela lain, tanpa perlu pindah tab.<br>
  <em>Song lyrics floating above other windows, without switching tabs.</em>
</p>
<p align="center">
  <a href="https://github.com/NabilAzdian/Floating_Lyrics/archive/refs/heads/main.zip"><img alt="Download ZIP" src="https://img.shields.io/badge/Download-Source%20ZIP-0f8a78?style=for-the-badge&amp;logo=github&amp;logoColor=white"></a>
  <a href="https://github.com/NabilAzdian/Floating_Lyrics/releases"><img alt="GitHub Releases" src="https://img.shields.io/badge/Windows-Releases-165B96?style=for-the-badge"></a>
</p>
<p align="center">
  <img src="docs/preview.png" width="624" alt="Floating Lyrics menampilkan Kalibata, 2012 dari Perunggu pada menit 2:57 dengan sorotan karaoke per kata."><br>
  <sub>Pratinjau / Preview: <a href="https://music.apple.com/id/album/kalibata-2012/1867165025?i=1867165043">Kalibata, 2012</a> — Perunggu · <em>Memorandum</em></sub>
</p>

---

<a id="id"></a>

## 🇮🇩 Bahasa Indonesia

Ikuti tiap kata, baca romaji, atau tampilkan satu baris lirik di sudut layar.

[Unduh & instal](#unduh-dan-instal) · [Cara pakai](#lagu-pertama) · [Atur tampilan](#atur-tampilan) · [Pintasan](#pintasan) · [Bantuan](#bantuan) · [Kontak](#developer)

### Unduh dan instal

Untuk **Windows 10 atau 11, 64-bit (x64)**. Pilih sesuai berkas yang kamu punya:

| Berkas | Cara pakai |
| --- | --- |
| [Kode sumber ZIP](https://github.com/NabilAzdian/Floating_Lyrics/archive/refs/heads/main.zip) | Ekstrak, lalu ikuti langkah di bawah. ZIP ini **bukan installer**. |
| `Floating Lyrics Setup 0.2.0.exe` | Buka installer, pilih folder tujuan, lalu jalankan **Floating Lyrics** dari menu Start. |
| `Floating Lyrics-0.2.0-portable-x64.exe` | Simpan di folder pilihanmu lalu buka langsung, tanpa instalasi. |

Cek bagian **Assets** di [GitHub Releases](https://github.com/NabilAzdian/Floating_Lyrics/releases) untuk berkas `.exe`. Kalau belum ada, kamu bisa membuatnya sendiri dari ZIP.

**Pembaruan:** tutup versi 0.1.0 lewat **Quit** di tray, lalu pasang atau buka versi baru sekali secara manual. Mulai v0.2.0, aplikasi memeriksa rilis stabil sebelum menampilkan lirik. Jika ada versi baru, pilih **Buka GitHub** untuk mengunduhnya atau **Nanti** untuk lanjut. Tidak ada instalasi otomatis. Jika GitHub tidak bisa dihubungi, aplikasi tetap berjalan.

#### Jalankan dari ZIP

1. Pasang [Node.js 24 LTS](https://nodejs.org/en/download) beserta npm dan [.NET 8 SDK x64](https://dotnet.microsoft.com/en-us/download/dotnet/8.0). Pilih **SDK**, bukan hanya Runtime.
2. [Unduh ZIP](https://github.com/NabilAzdian/Floating_Lyrics/archive/refs/heads/main.zip), pilih **Extract All**, lalu buka folder yang berisi `package.json`.
3. Ketik `cmd` di bilah alamat File Explorer dan tekan **Enter**. Jalankan dua perintah berikut secara berurutan:

```bat
npm ci
npm start
```

Setelah overlay muncul, [putar lagu pertama](#lagu-pertama). Untuk menjalankan lagi dari folder yang sama, cukup pakai `npm start`.

<details>
<summary><strong>Buat installer dan versi portable sendiri</strong></summary>

Setelah `npm ci`, tutup aplikasi lewat ikon Floating Lyrics di dekat jam Windows, lalu pilih **Quit**. Jalankan:

```bat
npm run dist
```

Buka folder `release` di direktori proyek. Pilih **Setup** atau **portable-x64** dengan nomor versi yang sama seperti di `package.json`. Keduanya menyertakan komponen .NET. `npm start` tidak memperbarui EXE yang sudah terpasang.

**Untuk pengelola:** naikkan versi sebelum build (misalnya `npm version patch --no-git-tag-version`). Setelah build, unggah kedua EXE ke GitHub Releases dan publikasikan sebagai **Latest** dengan tag yang cocok, misalnya `v0.2.1`. Push ke `main`, draft, dan prarilis tidak memicu saran pembaruan.

</details>

<details>
<summary><strong>Pakai Git atau jalankan mode pengembangan</strong></summary>

```bat
git clone https://github.com/NabilAzdian/Floating_Lyrics.git
cd Floating_Lyrics
npm ci
npm run dev
```

Mode pengembangan memakai Vite di port `5173`. Gunakan `npm run build` untuk mengompilasi aplikasi tanpa membukanya, lalu `node scripts/check.cjs` untuk menguji karaoke dan saran pembaruan tanpa koneksi internet.

</details>

### Lagu pertama

1. Putar lagu di Spotify, YouTube, atau pemutar lokal yang menampilkan info lagu di kontrol media Windows.
2. Biarkan sumber di **Auto**. Kalau yang terbaca malah video dari tab lain, buka daftar sumber dan pilih **Kunci: Spotify** atau nama pemutar yang kamu pakai.
3. Floating Lyrics mencari lirik di [LRCLIB](https://lrclib.net/), NetEase, dan Kugou. Kalau versinya salah, klik **Search**, ketik judul dan artis, lalu pilih hasil **Synced** dari LRCLIB dengan durasi paling dekat.
4. Klik **Edit**, seret overlay ke posisi yang nyaman, lalu klik **Edit** lagi untuk menyimpan posisi.

**Lirik terlambat setengah detik?** Klik `+250ms` dua kali. Kalau terlalu cepat, gunakan `-250ms`. Klik angka di tengah untuk kembali ke `0ms`. Aplikasi menyimpan koreksi per lagu.

### Atur tampilan

Buka **Settings** di overlay atau dari ikon di dekat jam Windows. Perubahan langsung terlihat dan tersimpan otomatis.

<details>
<summary><strong>Tiru tampilan karaoke di gambar</strong></summary>

- **Tipografi**: pilih 3 baris, ukuran aktif 27 dan pasif 16.
- **Warna & Efek**: atur warna teks aktif ke `#76F8D5` dan warna latar ke `#061222` dengan opasitas 40%.
- **Bahasa & Karaoke**: **Otomatis** menebalkan kata yang sedang dinyanyikan. Aplikasi mengutamakan waktu asli per kata, lalu memperkirakannya jika hanya ada waktu per baris. Pilih **Hanya Waktu Asli** untuk menonaktifkan estimasi, atau **Per Baris** untuk menyorot satu baris sekaligus.

</details>

<details>
<summary><strong>Tampilkan satu baris saat bekerja</strong></summary>

Pilih **Tipografi → Jumlah Baris Lirik Tampil → 1**. Di **Layout & Kontrol**, pilih **Hover Only** agar tombol hanya muncul saat kursor mendekat. Aktifkan **Hard Lock** jika semua klik harus diteruskan ke aplikasi di belakang lirik.

</details>

<details>
<summary><strong>Baca lagu Jepang dengan romaji dan terjemahan</strong></summary>

Di **Bahasa & Karaoke**, aktifkan **Auto-Romaji Lirik Jepang**. Pilih kana, teks asli, atau romaji saja. Untuk melihat artinya, aktifkan **Terjemahan Lirik (Translate)** dan pilih bahasa tujuan.

Konversi romaji berjalan lokal. Pencarian lirik mengirim info lagu ke LRCLIB, NetEase, dan Kugou. Jika terjemahan aktif, teks lirik dikirim ke layanan terjemahan Google.

</details>

### Pintasan

| Tombol | Fungsi |
| --- | --- |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>E</kbd> | Aktifkan atau tutup **Edit Mode** untuk menggeser dan mengubah ukuran overlay. |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> | Aktifkan atau lepaskan **Hard Lock**. Saat terkunci, klik menembus overlay. |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>H</kbd> | Sembunyikan atau tampilkan overlay tanpa menghentikan musik. |

### Bantuan

<details>
<summary><strong>Overlay hilang atau tidak bisa diklik</strong></summary>

Klik ikon Floating Lyrics di dekat jam Windows. Periksa **Show/Hide Overlay**, matikan **Toggle Hard Lock** jika dicentang, lalu pilih **Reset Position** jika posisi overlay di luar layar.

</details>

<details>
<summary><strong>Lirik muncul tapi tidak bergerak</strong></summary>

Hasil **Plain** hanya berisi teks. Buka **Search** dan cari versi **Synced**. Kalau tidak tersedia, lagu tersebut belum punya penanda waktu di LRCLIB.

</details>

<details>
<summary><strong>Muncul “Bridge terputus” atau “Bridge hilang”</strong></summary>

Klik peringatan di overlay untuk mencoba lagi. Jika kamu menjalankan dari kode sumber, periksa apakah `dotnet --list-sdks` menampilkan versi 8, lalu jalankan `npm run build:bridge` dan `npm start`.

</details>

<details>
<summary><strong>Pesan “Electron failed to install correctly”</strong></summary>

Periksa `node -v`. Gunakan Node.js 24 LTS, buka ulang Command Prompt di folder proyek, lalu jalankan `npm ci` dan `npm start` dengan koneksi internet aktif.

</details>

Masih bermasalah? [Buka laporan di GitHub](https://github.com/NabilAzdian/Floating_Lyrics/issues/new) dengan versi Windows, pemutar musik, dan langkah untuk mengulangi masalah.

---

<a id="en"></a>

## 🇺🇸 English

Follow along word by word, read romaji, or keep a single line of lyrics in the corner of your screen.

[Download & install](#download-and-install) · [Getting started](#first-song) · [Customize](#customize-appearance) · [Shortcuts](#shortcuts) · [Help](#troubleshooting) · [Contact](#developer)

### Download and install

For **Windows 10 or 11, 64-bit (x64)**. Choose based on the file you have:

| File | How to use |
| --- | --- |
| [Source code ZIP](https://github.com/NabilAzdian/Floating_Lyrics/archive/refs/heads/main.zip) | Extract it, then follow the steps below. This ZIP is **not an installer**. |
| `Floating Lyrics Setup 0.2.0.exe` | Run the installer, pick a destination folder, then launch **Floating Lyrics** from the Start menu. |
| `Floating Lyrics-0.2.0-portable-x64.exe` | Save it anywhere you like and open it directly, no installation required. |

Check the **Assets** section in [GitHub Releases](https://github.com/NabilAzdian/Floating_Lyrics/releases) for `.exe` files. If none are available yet, you can build them yourself from the ZIP.

**Updating:** close v0.1.0 via **Quit** in the system tray, then install or launch the new version manually once. Starting from v0.2.0, the app checks for stable releases before displaying lyrics. If a new version is available, click **Buka GitHub** to download it or **Nanti** to continue. There is no auto-installation. If GitHub cannot be reached, the app continues running normally.

#### Run from ZIP

1. Install [Node.js 24 LTS](https://nodejs.org/en/download) (includes npm) and [.NET 8 SDK x64](https://dotnet.microsoft.com/en-us/download/dotnet/8.0). Make sure to choose the **SDK**, not just the Runtime.
2. [Download the ZIP](https://github.com/NabilAzdian/Floating_Lyrics/archive/refs/heads/main.zip), choose **Extract All**, and open the folder containing `package.json`.
3. Type `cmd` in the File Explorer address bar and press **Enter**. Run these two commands in order:

```bat
npm ci
npm start
```

Once the overlay appears, [play your first song](#first-song). To launch it again later from the same folder, simply run `npm start`.

<details>
<summary><strong>Build the installer and portable version yourself</strong></summary>

After running `npm ci`, close the app from the Floating Lyrics icon near the Windows clock by choosing **Quit**. Then run:

```bat
npm run dist
```

Open the `release` folder inside the project directory. Choose either **Setup** or **portable-x64** matching the version number in `package.json`. Both bundle the required .NET components. Note that `npm start` does not update an already installed EXE.

**For maintainers:** bump the version before building (e.g., `npm version patch --no-git-tag-version`). After building, upload both EXE files to GitHub Releases and publish as **Latest** with a matching tag, such as `v0.2.1`. Pushes to `main`, drafts, and prereleases do not trigger update prompts.

</details>

<details>
<summary><strong>Use Git or run in development mode</strong></summary>

```bat
git clone https://github.com/NabilAzdian/Floating_Lyrics.git
cd Floating_Lyrics
npm ci
npm run dev
```

Development mode runs Vite on port `5173`. Use `npm run build` to compile the app without launching it, and `node scripts/check.cjs` to test karaoke parsing and update checks offline.

</details>

### First song

1. Play a song on Spotify, YouTube, or any local player that exposes track info to Windows media controls (SMTC).
2. Leave the source on **Auto**. If it picks up a video from another tab instead, open the source list and select **Kunci: Spotify** (Lock: Spotify) or the player you want.
3. Floating Lyrics fetches lyrics from [LRCLIB](https://lrclib.net/), NetEase, and Kugou. If the version is wrong, click **Search**, type the title and artist, and pick a **Synced** result from LRCLIB with the closest duration.
4. Click **Edit**, drag the overlay to a comfortable spot, then click **Edit** again to save its position.

**Lyrics half a second late?** Click `+250ms` twice. If they're too early, use `-250ms`. Click the number in the middle to reset to `0ms`. Offset adjustments are saved per song.

### Customize appearance

Open **Settings** from the overlay or the tray icon near the Windows clock. Changes apply live and save automatically.

<details>
<summary><strong>Recreate the karaoke look from the preview</strong></summary>

- **Tipografi (Typography)**: choose 3 lines, active font size 27 and passive size 16.
- **Warna & Efek (Colors & Effects)**: set the active text color to `#76F8D5` and the background color to `#061222` at 40% opacity.
- **Bahasa & Karaoke (Language & Karaoke)**: **Otomatis** highlights the word currently being sung. The app prioritizes native word-level timing and estimates it when only line-level timing is available. Choose **Hanya Waktu Asli** to disable estimation, or **Per Baris** to highlight one full line at a time.

</details>

<details>
<summary><strong>Show a single line while working</strong></summary>

Go to **Tipografi → Jumlah Baris Lirik Tampil → 1**. Under **Layout & Kontrol**, select **Hover Only** so buttons only appear when your cursor approaches. Enable **Hard Lock** if all clicks should pass through to the apps behind the lyrics.

</details>

<details>
<summary><strong>Read Japanese lyrics with romaji and translations</strong></summary>

Under **Bahasa & Karaoke**, enable **Auto-Romaji Lirik Jepang**. Choose kana, original text, or romaji only. To display meanings, turn on **Terjemahan Lirik (Translate)** and select your target language.

Romaji conversion runs locally. Lyric lookups send track info to LRCLIB, NetEase, and Kugou. When translation is enabled, lyric text is sent to Google's translation service.

</details>

### Shortcuts

| Shortcut | Action |
| --- | --- |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>E</kbd> | Toggle **Edit Mode** to move and resize the overlay. |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> | Toggle **Hard Lock**. When locked, mouse clicks pass through the overlay. |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>H</kbd> | Hide or show the overlay without pausing music. |

### Troubleshooting

<details>
<summary><strong>Overlay disappeared or can't be clicked</strong></summary>

Click the Floating Lyrics icon near the Windows clock. Check **Show/Hide Overlay**, uncheck **Toggle Hard Lock** if enabled, and choose **Reset Position** if the overlay moved off-screen.

</details>

<details>
<summary><strong>Lyrics appear but don't scroll</strong></summary>

**Plain** results only contain static text. Open **Search** and look for a **Synced** version. If none shows up, that song doesn't have timestamps on LRCLIB yet.

</details>

<details>
<summary><strong>“Bridge terputus” or “Bridge hilang” warning appears</strong></summary>

Click the warning on the overlay to retry. If you're running from source, verify that `dotnet --list-sdks` lists version 8, then run `npm run build:bridge` and `npm start`.

</details>

<details>
<summary><strong>“Electron failed to install correctly” error</strong></summary>

Check `node -v`. Make sure you're using Node.js 24 LTS, reopen Command Prompt inside the project folder, and run `npm ci` followed by `npm start` with an active internet connection.

</details>

Still stuck? [Open an issue on GitHub](https://github.com/NabilAzdian/Floating_Lyrics/issues/new) with your Windows version, music player, and steps to reproduce the problem.

---

<a id="developer"></a>

## Pengembang / Developer

<p align="center">
  <a href="https://github.com/NabilAzdian"><img src="https://avatars.githubusercontent.com/u/77707293?s=192&amp;v=4" width="88" height="88" alt="Foto profil GitHub Nabil Azdian"></a><br>
  <strong>Nabil Azdian / Kasumi Yuu</strong>
</p>
<p align="center">
  <a href="https://github.com/NabilAzdian"><img alt="GitHub @NabilAzdian" src="https://img.shields.io/badge/GitHub-NabilAzdian-24292f?style=flat-square&amp;logo=github&amp;logoColor=white"></a>
  <a href="https://www.instagram.com/mnabzfz/"><img alt="Instagram @mnabzfz" src="https://img.shields.io/badge/Instagram-%40mnabzfz-B82C68?style=flat-square&amp;logo=instagram&amp;logoColor=white"></a>
  <a href="https://whatsapp.com/channel/0029VbEclHGBPzjUcEZhY52i"><img alt="WhatsApp Channel" src="https://img.shields.io/badge/WhatsApp-Channel-087D58?style=flat-square&amp;logo=whatsapp&amp;logoColor=white"></a>
</p>