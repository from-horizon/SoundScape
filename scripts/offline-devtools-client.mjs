// Minimal Chrome DevTools Protocol driver (no external deps; Node 22 global WebSocket).
export async function connect(port = 9222, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let targets;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) { targets = await res.json(); if (targets.some(t => t.type === 'page')) break; }
    } catch {}
    await new Promise(r => setTimeout(r, 400));
  }
  const page = targets?.find(t => t.type === 'page');
  if (!page) throw new Error('no page target on port ' + port);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onclose = () => { for(const request of pending.values())request.reject(new Error('Offline DevTools connection closed')); pending.clear(); };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method) {
      const set = listeners.get(msg.method); if (set) for (const fn of set) fn(msg.params);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const msgId = ++id; pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
    setTimeout(() => { if (pending.has(msgId)) { pending.delete(msgId); reject(new Error('timeout ' + method)); } }, 300000);
  });
  const on = (method, fn) => { if (!listeners.has(method)) listeners.set(method, new Set()); listeners.get(method).add(fn); };
  const evaluate = async (expression, awaitPromise = false) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, on, evaluate, close: () => ws.close(), page };
}
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
