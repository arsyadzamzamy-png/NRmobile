NEON RUSH — HP + LAPTOP MULTIPLAYER

1. Ekstrak folder ini di komputer yang akan menjadi server.
2. Pastikan Node.js sudah terpasang.
3. Buka terminal di folder proyek, jalankan:
      npm install
      npm start
4. Buka game di komputer server:
      http://localhost:3000
5. Agar HP dan laptop lain dapat bergabung:
   - Hubungkan semuanya ke jaringan Wi-Fi yang sama.
   - Cari alamat IPv4 komputer server (contoh: 192.168.1.10).
   - Buka http://192.168.1.10:3000 dari browser HP/laptop lain.
   - Izinkan Node.js melewati firewall jaringan privat jika diminta.
   - Isi nama pemain dan ROOM yang sama pada semua perangkat.

CATATAN MULTIPLAYER INTERNET:
Untuk bermain dari jaringan yang berbeda, deploy folder ini ke hosting Node.js
yang mendukung WebSocket/Socket.IO dan HTTPS. Semua pemain harus membuka URL
publik yang sama. Jangan hanya mengunggah file HTML ke hosting statis karena
multiplayer membutuhkan server Node.js yang selalu aktif.

KONTROL HP:
◀ / ▶ = belok
GAS = akselerasi
BRAKE = rem
NITRO = boost

KONTROL LAPTOP:
Panah / WASD = gerak
Space = nitro
P atau Esc = pause
