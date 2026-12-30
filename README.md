# ForestLab — Random Forest Simulator

Aplikasi pembelajaran frontend-only untuk mengeksplorasi dataset Student Performance Factors: preprocessing, bootstrap sampling, random feature selection, decision trees, perhitungan manual, majority voting, dan evaluasi.

## Menjalankan aplikasi

1. Buka folder proyek di VS Code.
2. Jalankan dengan ekstensi static server seperti Live Server, atau dari PowerShell pada folder proyek:

   ```powershell
   python -m http.server 8000
   ```

3. Buka `http://localhost:8000/`. Dataset contoh dimuat dari folder proyek. Jika membuka `index.html` langsung, gunakan tombol **Pilih file CSV** karena browser membatasi `fetch` untuk file lokal.

Tidak ada backend atau dependensi model/CSV eksternal. Chart.js 4.6.4 dibundel lokal untuk visualisasi; Google Fonts hanya untuk tipografi dan memiliki font fallback.

## Teknologi

- HTML, CSS, dan JavaScript tanpa framework atau backend.
- Chart.js 4.6.4 lokal untuk grafik; tidak bergantung pada CDN untuk fitur aplikasi.
- Dataset CSV disertakan dan dibaca langsung oleh browser.

## Alur penggunaan

1. Periksa dataset, tipe kolom, missing value, dan distribusi kelas.
2. Jalankan **Jalankan Preprocessing**. Aplikasi membagi data 80:20 secara stratified jika memungkinkan; median/modus dipelajari dari data train saja dan `Exam_Score` dikeluarkan dari fitur.
3. Konfigurasikan seed serta parameter model, lalu latih Random Forest.
4. Periksa indeks bootstrap, sampel duplikat, OOB, kandidat fitur per node, dan decision tree aktual.
5. Gunakan **Perhitungan Manual** untuk melihat decision tree rekursif, scatter plot, distribusi kelas sebelum/sesudah bootstrap, perbandingan Gain Ratio per node audit, serta majority voting. Grafik mengikuti data mini dan tree yang benar-benar dihitung. Mode Auto mengacak bootstrap serta kandidat fitur tiap node; mode Manual menerima delapan Row ID serta dua fitur pilihan per tree. Atur kedalaman maksimum 1–8 (default 4).
6. Isi faktor siswa di **Majority Voting** untuk melihat jalur setiap tree, distribusi suara, dan prediksi akhir. **Evaluasi** memakai data uji terpisah.

## Metode dan batas interpretasi

- Label eksperimen: `Exam_Score < 65` → Perlu Dukungan; `65–79` → Berkembang; `>= 80` → Unggul.
- Model Random Forest memilih split berdasarkan Gini impurity; Gain Ratio hanya digunakan untuk demonstrasi hitung manual.
- Bootstrap dilakukan dengan replacement, seed dapat diatur, dan tie-break mengikuti urutan kelas yang tampil.
- Fitur split tidak digunakan ulang pada jalur turun berikutnya sebagai batasan pedagogis yang dinyatakan di aplikasi.
- Hasil adalah estimasi eksperimen, bukan keputusan akademik resmi. Dataset tidak seimbang; tinjau metrik per kelas dan macro F1, bukan accuracy saja.

## Berkas utama

- `index.html` — struktur UI dan navigasi.
- `css/style.css`, `css/simulator.css` — desain dashboard dan simulator.
- `js/app.js` — parsing CSV, preprocessing, Random Forest, evaluasi, dan UI.
- `js/random-utils.js` — random seed dan shuffle yang dapat direproduksi.
- `js/manual-calculation.js` — kalkulasi Gain Ratio rekursif, visualisasi tree, prediksi root-to-leaf, dan voting demo.
- `js/vendor/chart.umd.min.js` — Chart.js 4.6.4 untuk grafik interaktif; lisensi tersimpan di folder yang sama.
- `StudentPerformanceFactors.csv` — dataset contoh yang disertakan.

Dokumentasi lebih lengkap: [IMPLEMENTASI.md](./IMPLEMENTASI.md) dan [aturan.md](./aturan.md).

## Deployment statis

Publikasikan folder ini sebagai static site di GitHub Pages, Vercel, atau layanan sejenis. Untuk Vercel, gunakan preset **Other**, Root Directory `./`, tanpa Build Command, dan Output Directory `.`. `index.html` dan dataset berada di root, sehingga konfigurasi build maupun `vercel.json` tidak diperlukan. Pertahankan path relatif CSS, JavaScript, dan CSV. File CSV diproses lokal di browser dan tidak dikirim ke server aplikasi.

- Repository GitHub: menunggu URL repository.
- Production URL: menunggu deployment Vercel pertama.
