const http = require('http');
const fs   = require('fs');
const path = require('path');

const PORT = 3000;

// In-memory store
let orders = [];
let orderSeq = 0;
const sseClients = new Set();

// ---- SSE: push new order to all kitchen screens ----
function pushToKitchen(order) {
  const data = `data: ${JSON.stringify(order)}\n\n`;
  for (const res of sseClients) {
    try { res.write(data); } catch(e) { sseClients.delete(res); }
  }
}

// ---- Static file server ----
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript',
  '.css':  'text/css',
  '.ico':  'image/x-icon',
};
function serveStatic(req, res) {
  const filePath = path.join(__dirname, req.url === '/' ? '/order.html' : req.url);
  const ext = path.extname(filePath);
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain' });
    res.end(data);
  });
}

// ---- Router ----
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // SSE endpoint
  if (req.url === '/events') {
    res.writeHead(200, {
      'Content-Type':  'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection':    'keep-alive',
    });
    res.write('retry: 3000\n\n');
    // Send current orders on connect
    res.write(`data: ${JSON.stringify({ type: 'init', orders })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // GET /orders
  if (req.method === 'GET' && req.url === '/orders') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(orders));
    return;
  }

  // POST /orders
  if (req.method === 'POST' && req.url === '/orders') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const { items } = JSON.parse(body);
        const order = { no: ++orderSeq, items, time: Date.now(), status: 'pending' };
        orders.push(order);
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(order));
        pushToKitchen({ type: 'new_order', order });
        console.log(`[注文] No.${order.no} - ${items.map(i=>`${i.name}×${i.qty}`).join(', ')}`);
      } catch(e) {
        res.writeHead(400); res.end('Bad request');
      }
    });
    return;
  }

  // PATCH /orders/:no/done
  const doneMatch = req.url.match(/^\/orders\/(\d+)\/done$/);
  if (req.method === 'PATCH' && doneMatch) {
    const no = parseInt(doneMatch[1]);
    const order = orders.find(o => o.no === no);
    if (order) {
      order.status = 'done';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(order));
      pushToKitchen({ type: 'done', no });
      console.log(`[完了] No.${no}`);
    } else {
      res.writeHead(404); res.end('Not found');
    }
    return;
  }

  // DELETE /orders/done  (清算)
  if (req.method === 'DELETE' && req.url === '/orders/done') {
    orders = orders.filter(o => o.status !== 'done');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  serveStatic(req, res);
});

server.listen(PORT, '0.0.0.0', () => {
  // Show local IP for other devices
  const { networkInterfaces } = require('os');
  const nets = networkInterfaces();
  let localIP = 'localhost';
  for (const iface of Object.values(nets).flat()) {
    if (iface.family === 'IPv4' && !iface.internal) { localIP = iface.address; break; }
  }
  console.log(`\n🍣 おすしサーバー起動！\n`);
  console.log(`  このMac:    http://localhost:${PORT}/order.html`);
  console.log(`  他の端末:   http://${localIP}:${PORT}/order.html`);
  console.log(`  キッチン:   http://${localIP}:${PORT}/kitchen.html`);
  console.log(`\nCtrl+C で停止\n`);
});
