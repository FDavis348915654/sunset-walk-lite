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
const ROOM_MAX = 60;  // 单房间上限（回到“大家同一个房间”的体验：默认所有人都在 lobby；?room= 可指定自定义房间，不再自动分房）
const GRACE_MS = 8000;  // 断线宽限：同一 sid 在 8s 内重连则保留原 id 且不广播 bye，其他玩家不会看到“闪退又重进”
const PING_MS = 20000;  // 服务端协议层 ping 周期（20s；连续两次无任何数据才清理僵尸连接）
const sidMap = new Map(); // sid -> { id, c, timer }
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
  if (m && m.t === "ping") { send(c.socket, JSON.stringify({ t: "pong", t0: m.t0 || 0 })); return; }   // 应用层心跳：客户端检测半开连接
  if (m && m.t === "leave") { c.leave = true; try { c.socket.destroy(); } catch (e) {} return; }   // 主动离开（关页/跳转）：跳过宽限，立即通知其他人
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
  const room = ((u.searchParams.get("room") || "lobby").replace(/[^\w-]/g, "") || "lobby").slice(0, 24);
  const roomCount = r => (rooms.get(r) ? rooms.get(r).size : 0);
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

  // 会话恢复：客户端带 ?sid= 重连时，宽限期内的旧会话复用同一个 id（对其他人透明，不闪退）
  const sid = (u.searchParams.get("sid") || "").replace(/[^\w-]/g, "").slice(0, 40);
  let rec = sid ? sidMap.get(sid) : null;
  if (rec && rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
  const cid = rec ? rec.id : String(seq++);
  const c = { socket, id: cid, room, buf: Buffer.alloc(0), frag: [], sid, leave: false };
  if (sid) {
    if (!rec) { rec = { id: cid, c, timer: null }; sidMap.set(sid, rec); }
    else { rec.id = cid; rec.c = c; }
  }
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
  let gone = false;
  const bye = () => {
    if (gone) return;
    gone = true;
    clients.delete(c);
    peers.delete(c);
    if (!peers.size) rooms.delete(room);
    const broadcastBye = () => {
      const out = JSON.stringify({ t: "bye", id: c.id });
      for (const p of rooms.get(room) || []) send(p.socket, out);
    };
    const myRec = sid ? sidMap.get(c.sid) : null;
    if (myRec && myRec.c === c) {
      if (c.leave) {
        // 主动离开：不宽限
        if (myRec.timer) { clearTimeout(myRec.timer); myRec.timer = null; }
        sidMap.delete(c.sid);
        broadcastBye();
      } else {
        // 非主动断线：先保留 id 8s 等重连；超时才真正广播 bye 并清理会话
        myRec.timer = setTimeout(() => {
          const r = sidMap.get(c.sid);
          if (r && r.c === c) {
            sidMap.delete(c.sid);
            broadcastBye();
          }
        }, GRACE_MS);
      }
    } else {
      broadcastBye();
    }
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
}, PING_MS);

server.listen(PORT, "0.0.0.0", () => {
  console.log("sunset-walk listening on " + PORT);
});
