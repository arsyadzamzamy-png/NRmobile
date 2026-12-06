/* =====================================================================
   NEON RUSH – Server multiplayer (Express + Socket.io)
   Jalankan:  node server.js     (default http://localhost:3000)
   ===================================================================== */
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const app = express();

// Sajikan hanya tiga aset publik game; server.js, package.json, dan node_modules
// tidak dapat diakses sebagai file statis.
for (const f of ['index.html', 'style.css', 'script.js']) {
  app.get(f === 'index.html' ? ['/', '/index.html'] : '/' + f,
    (req, res) => res.sendFile(path.join(__dirname, f)));
}

const server = http.createServer(app);
// Same-origin untuk produksi. CORS development dibuka agar Live Server port 5500
// dapat mengakses backend lokal; batasi origin saat memasang di server publik.
const io = new Server(server, {
  cors: { origin: process.env.ALLOWED_ORIGIN || '*' }
});

const STICKERS = new Set(['🔥', '🏎️', '💥', 'GG', '😎', '👍']);   // daftar putih stiker
const players = new Map();                                       // socket.id -> data pemain

const num = (v, min, max) => Number.isFinite(+v) ? Math.min(max, Math.max(min, +v)) : min;
const cleanName = s => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Racer';
const cleanRoom = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20) || 'lobby';
const info = p => ({ id: p.id, name: p.name, x: p.x, z: p.z, speed: p.speed, score: p.score, lap: p.lap, live: p.live });

function leaveRoom(socket) {
  const p = players.get(socket.id);
  if (!p) return;
  socket.leave(p.room);
  socket.to(p.room).emit('player:leave', { id: p.id });
  players.delete(socket.id);
}

io.on('connection', socket => {
  /* ---- Masuk / pindah room ---- */
  socket.on('join', (data = {}) => {
    leaveRoom(socket);                                  // keluar dari room lama (jika ada)
    const p = { id: socket.id, name: cleanName(data.name), room: cleanRoom(data.room),
                x: 0, z: 0, speed: 0, score: 0, lap: 0, live: false, lastChat: 0, lastSticker: 0 };
    players.set(socket.id, p);
    socket.join(p.room);
    const others = [...players.values()].filter(o => o.room === p.room && o.id !== p.id).map(info);
    socket.emit('joined', { id: p.id, room: p.room, name: p.name, players: others });
    socket.to(p.room).emit('player:join', info(p));
  });

  /* ---- Sinkronisasi posisi (dikirim ±20x/detik oleh klien) ---- */
  socket.on('state', d => {
    const p = players.get(socket.id);
    if (!p || !d) return;
    p.x = num(d.x, -2, 2);  p.z = num(d.z, 0, 1e9);  p.speed = num(d.speed, 0, 400);
    p.score = num(d.score, 0, 1e9);  p.lap = num(d.lap, 0, 1e6);  p.live = !!d.live;
    socket.to(p.room).volatile.emit('state', info(p));  // volatile: paket lama boleh dibuang
  });

  /* ---- Chat: dikirim ke SEMUA pemain di room (termasuk pengirim) ---- */
  socket.on('chat', text => {
    const p = players.get(socket.id);
    if (!p) return;
    const now = Date.now();
    if (now - p.lastChat < 400) return;                 // anti-spam
    const msg = String(text ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
    if (!msg) return;
    p.lastChat = now;
    io.to(p.room).emit('chat', { id: p.id, name: p.name, text: msg, t: now });
  });

  /* ---- Stiker: hanya yang ada di daftar putih ---- */
  socket.on('sticker', s => {
    const p = players.get(socket.id);
    if (!p || !STICKERS.has(s)) return;
    const now = Date.now();
    if (now - p.lastSticker < 800) return;
    p.lastSticker = now;
    socket.to(p.room).emit('sticker', { id: p.id, s });
  });

  socket.on('disconnect', () => leaveRoom(socket));
});

server.listen(PORT, () => console.log(`Neon Rush server siap → http://localhost:${PORT}`));