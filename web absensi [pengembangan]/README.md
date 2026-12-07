# Absensi Cabor

Sistem absensi atlet per cabor (olahraga): Archery, Badminton, Voli, Futsal, Basket, Rugby, Taekwondo.

## Menjalankan
Buka `index.html` via HTTP server (modul ES membutuhkan server):

```
python -m http.server 8080
```

Lalu akses http://localhost:8080

## Akun demo
- admin / admin123 (Admin)
- guru1 / guru123 (Pelatih)
- siswa1 / siswa123 (Anggota)

## Fitur
- Login multi-role (admin, pelatih, anggota) dengan gaya SSO.
- Absensi check-in/out dengan selfie & geolokasi.
- Manajemen cabor, atlet, jadwal.
- Laporan & export CSV.
- Data tersimpan di IndexedDB browser.
