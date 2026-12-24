/* 走到日落 · 静态页面 + 同源 WebSocket 房间广播
   只用 Node 内置模块（http/fs/path/crypto），自己实现最小 RFC6455 服务端，免安装依赖。 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8"
};

const server = http.createServer((req, res) => {
  let u;
  try { u = new URL(req.url, "http://localhost"); } catch (e) { res.writeHead(400); res.end(); return; }
  if (u.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
    return;
  }
  if (u.pathname === "/favicon.ico") { res.writeHead(204); res.end(); return; }
  let p = u.pathname;
  try { p = decodeURIComponent(p); } catch (e) { res.writeHead(400); res.end(); return; }
  if (p === "/") p = "/index.html";
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain" }); res.end("not found"); return; }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    res.end(data);
  });
});

/* ---------------- 最小 WebSocket（RFC6455） ---------------- */
const ROOM_MAX = 8;   // 每个房间最多 8 人（同时在线）
const clients = new Set();
const rooms = new Map(); // room -> Set(client)
let seq = 1;

function sendFrame(sock, op, payload) {
  if (sock.destroyed) return;
  const len = payload.length;
  let head;
  if (len < 126) {
    head = Buffer.from([0x80 | op, len]);
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2);
  }
  try { sock.write(Buffer.concat([head, payload])); } catch (e) {}
}
function send(sock, str) {
  if (!sock.destroyed) sendFrame(sock, 0x1, Buffer.from(str, "utf8"));
}

function parse(c, peers) {
  const sock = c.socket;
  for (;;) {
    const buf = c.buf;
    if (buf.length < 2) return;
    const b0 = buf[0], b1 = buf[1];
    const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f, off = 2;
    if (len === 126) {
      if (buf.length < 4) return;
      len = buf.readUInt16BE(2); off = 4;
    } else if (len === 127) {
      if (buf.length < 10) return;
      len = Number(buf.readBigUInt64BE(2)); off = 10;
    }
    if (!masked) { try { sock.destroy(); } catch (e) {} return; } // 客户端帧必须带掩码
    if (buf.length < off + 4) return;
    const mask = buf.subarray(off, off + 4);
    off += 4;
    if (len > 8192) { try { sock.destroy(); } catch (e) {} return; }
    if (buf.length < off + len) return;
    const payload = Buffer.from(buf.subarray(off, off + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    c.buf = buf.subarray(off + len);
    if (op === 0x8) { try { sock.end(); } catch (e) {} return; }
    else if (op === 0x9) { sendFrame(sock, 0xa, payload); }
    else if (op === 0xa) { /* pong */ }
    else if (op === 0x1 || op === 0x0) {
      c.frag.push(payload);
      if (fin) {
        const msg = Buffer.concat(c.frag).toString("utf8");
        c.frag = [];
        handleMsg(c, peers, msg);
      }
    }
  }
}

function handleMsg(c, peers, msg) {
  let m;
  try { m = JSON.parse(msg); } catch (e) { return; }
  if (!m || (m.t !== "pos" && m.t !== "emote")) return;
  if (m.t === "emote") {
    const now = Date.now();
    if (now - (c.lastEmote || 0) < 250) return;   // 简单限频：每人每秒最多 4 个
    const e = Array.from(String(m.e || "")).slice(0, 2).join("");
    if (!e) return;
    c.lastEmote = now;
    const out = JSON.stringify({ t: "emote", id: c.id, e });
    for (const p of peers) if (p !== c) send(p.socket, out);
    return;
  }
  const x = Number(m.x), z = Number(m.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return;
  const y = Number(m.y);
  const out = JSON.stringify({
    t: "p", id: c.id,
    x: Math.round(x), z: Math.round(z),
    y: Number.isFinite(y) ? Math.round(y * 100) / 100 : 0,
    s: m.s ? 1 : 0,
    n: String(m.n || "散步者").slice(0, 12)
  });
  for (const p of peers) if (p !== c) send(p.socket, out);
}

server.on("upgrade", (req, socket, head) => {
  let u;
  try { u = new URL(req.url, "http://localhost"); } catch (e) { socket.destroy(); return; }
  if (u.pathname !== "/ws") { socket.destroy(); return; }
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }
  const baseRoom = ((u.searchParams.get("room") || "lobby").replace(/[^\w-]/g, "") || "lobby").slice(0, 24);
  const roomCount = r => (rooms.get(r) ? rooms.get(r).size : 0);
  // 满员自动溢出到新房间：lobby → lobby-2 → lobby-3 …（每房 ROOM_MAX 人，依次填满）
  let room = baseRoom;
  if (roomCount(room) >= ROOM_MAX) {
    for (let i = 2; i < 1000; i++) {
      const suffix = "-" + i;
      const r = baseRoom.slice(0, 24 - suffix.length) + suffix;
      if (roomCount(r) < ROOM_MAX) { room = r; break; }
    }
  }
  if (roomCount(room) >= ROOM_MAX) {
    try { socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n"); } catch (e) {}
    socket.destroy();
    return;
  }
  const accept = crypto.createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    "Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
  );
  try { socket.setNoDelay(true); } catch (e) {}
  socket.isAlive = true;

  const c = { socket, id: String(seq++), room, buf: Buffer.alloc(0), frag: [] };
  if (!rooms.has(room)) rooms.set(room, new Set());
  const peers = rooms.get(room);
  peers.add(c);
  clients.add(c);
  send(socket, JSON.stringify({ t: "welcome", id: c.id, room }));

  const onData = chunk => {
    socket.isAlive = true;
    c.buf = Buffer.concat([c.buf, chunk]);
    parse(c, peers);
  };
  const bye = () => {
    if (!clients.has(c)) return;
    clients.delete(c);
    peers.delete(c);
    if (!peers.size) rooms.delete(room);
    const out = JSON.stringify({ t: "bye", id: c.id });
    for (const p of peers) send(p.socket, out);
  };
  socket.on("data", onData);
  socket.on("close", bye);
  socket.on("error", bye);
  socket.on("end", bye);
  if (head && head.length) onData(head);
});

setInterval(() => {
  for (const c of clients) {
    if (!c.socket.isAlive) { try { c.socket.destroy(); } catch (e) {} continue; }
    c.socket.isAlive = false;
    sendFrame(c.socket, 0x9, Buffer.alloc(0)); // ping
  }
}, 30000);

server.listen(PORT, "0.0.0.0", () => {
  console.log("sunset-walk listening on " + PORT);
});
