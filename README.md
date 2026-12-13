<p align="center">
  <img src="assets/app-icon.png" width="76" alt="">
</p>
<h1 align="center">Floating Lyrics</h1>
<p align="center">
  Lirik lagu di atas jendela lain, tanpa perlu pindah tab.<br>
  Ikuti tiap kata, baca romaji, atau tampilkan satu baris di sudut layar.
</p>
<p align="center">
  <a href="https://github.com/NabilAzdian/Floating_Lyrics/archive/refs/heads/main.zip"><img alt="Unduh kode sumber ZIP" src="https://img.shields.io/badge/Unduh-Kode%20sumber%20ZIP-0f8a78?style=for-the-badge&amp;logo=github&amp;logoColor=white"></a>
  <a href="#unduh-dan-instal"><img alt="Cara instal di Windows" src="https://img.shields.io/badge/Windows-Cara%20instal-165B96?style=for-the-badge"></a>
</p>
<p align="center">
  <a href="#lagu-pertama">Cara pakai</a> · <a href="#atur-tampilan">Atur tampilan</a> · <a href="#pintasan">Pintasan</a> · <a href="#bantuan">Bantuan</a> · <a href="#pengembang">Kontak</a>
</p>
<p align="center">
  <img src="docs/preview.png" width="624" alt="Floating Lyrics menampilkan Kalibata, 2012 dari Perunggu pada menit 2:57 dengan sorotan karaoke per kata."><br>
  <sub>Pratinjau: <a href="https://music.apple.com/id/album/kalibata-2012/1867165025?i=1867165043">Kalibata, 2012</a> — Perunggu · <em>Memorandum</em></sub>
</p>

## Unduh dan instal

Untuk **Windows 10 atau 11, 64-bit (x64)**. Pilih sesuai berkas yang kamu punya:

| Berkas | Cara pakai |
| --- | --- |
| [Kode sumber ZIP](https://github.com/NabilAzdian/Floating_Lyrics/archive/refs/heads/main.zip) | Ekstrak, lalu ikuti langkah di bawah. ZIP ini **bukan installer**. |
| `Floating Lyrics Setup 0.2.0.exe` | Buka installer, pilih folder tujuan, lalu jalankan **Floating Lyrics** dari menu Start. |
| `Floating Lyrics-0.2.0-portable-x64.exe` | Simpan di folder pilihanmu lalu buka langsung, tanpa instalasi. |

Cek bagian **Assets** di [GitHub Releases](https://github.com/NabilAzdian/Floating_Lyrics/releases) untuk berkas `.exe`. Kalau belum ada, kamu bisa membuatnya sendiri dari ZIP.

**Pembaruan:** tutup versi 0.1.0 lewat **Quit** di tray, lalu pasang atau buka versi baru sekali secara manual. Mulai v0.2.0, aplikasi memeriksa rilis stabil sebelum menampilkan lirik. Jika ada versi baru, pilih **Buka GitHub** untuk mengunduhnya atau **Nanti** untuk lanjut. Tidak ada instalasi otomatis. Jika GitHub tidak bisa dihubungi, aplikasi tetap berjalan.

### Jalankan dari ZIP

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

## Lagu pertama

1. Putar lagu di Spotify, YouTube, atau pemutar lokal yang menampilkan info lagu di kontrol media Windows.
2. Biarkan sumber di **Auto**. Kalau yang terbaca malah video dari tab lain, buka daftar sumber dan pilih **Kunci: Spotify** atau nama pemutar yang kamu pakai.
3. Floating Lyrics mencari lirik di [LRCLIB](https://lrclib.net/), NetEase, dan Kugou. Kalau versinya salah, klik **Search**, ketik judul dan artis, lalu pilih hasil **Synced** dari LRCLIB dengan durasi paling dekat.
4. Klik **Edit**, seret overlay ke posisi yang nyaman, lalu klik **Edit** lagi untuk menyimpan posisi.

**Lirik terlambat setengah detik?** Klik `+250ms` dua kali. Kalau terlalu cepat, gunakan `-250ms`. Klik angka di tengah untuk kembali ke `0ms`. Aplikasi menyimpan koreksi per lagu.

## Atur tampilan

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

## Pintasan

| Tombol | Fungsi |
| --- | --- |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>E</kbd> | Aktifkan atau tutup **Edit Mode** untuk menggeser dan mengubah ukuran overlay. |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> | Aktifkan atau lepaskan **Hard Lock**. Saat terkunci, klik menembus overlay. |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>H</kbd> | Sembunyikan atau tampilkan overlay tanpa menghentikan musik. |

## Bantuan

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

## Pengembang

<p align="center">
  <a href="https://github.com/NabilAzdian"><img src="https://avatars.githubusercontent.com/u/77707293?s=192&amp;v=4" width="88" height="88" alt="Foto profil GitHub Nabil Azdian"></a><br>
  <strong>Nabil Azdian / Kasumi Yuu</strong>
</p>
<p align="center">
  <a href="https://github.com/NabilAzdian"><img alt="GitHub @NabilAzdian" src="https://img.shields.io/badge/GitHub-NabilAzdian-24292f?style=flat-square&amp;logo=github&amp;logoColor=white"></a>
  <a href="https://www.instagram.com/mnabzfz/"><img alt="Instagram @mnabzfz" src="https://img.shields.io/badge/Instagram-%40mnabzfz-B82C68?style=flat-square&amp;logo=instagram&amp;logoColor=white"></a>
  <a href="https://whatsapp.com/channel/0029VbEclHGBPzjUcEZhY52i"><img alt="Ikuti Channel WhatsApp" src="https://img.shields.io/badge/WhatsApp-Ikuti%20Channel-087D58?style=flat-square&amp;logo=whatsapp&amp;logoColor=white"></a>
</p>
