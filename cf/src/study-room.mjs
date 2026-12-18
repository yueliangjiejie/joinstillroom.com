// Invitations and the separate host credential travel only in WebSocket messages.
// The same synchronous state transitions serve Node and the hibernating Worker.
const MATCH_WINDOW = 2 * 60_000, CAP = 8, MAX_ROOMS = 1024, GRACE = 10 * 60_000, HELLO = 60_000;
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
const valid = s => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);
function send(ws, data) {
  if (ws.readyState === 1) try { ws.send(JSON.stringify(data)); } catch {}
}
function reject(ws, code='invalid') { send(ws, {type:'error',code}); }

class Rooms {
  constructor(ctx) {
    this.ctx = ctx;
    this.clients = new Map();
    this.rooms = new Map(ctx ? ctx.storage.kv.list() : []);
    if (!ctx) return;
    for (const ws of ctx.getWebSockets()) this.clients.set(ws, ws.deserializeAttachment());
    // A runtime restart can drop sockets without a close callback.
    const active = new Set([...this.clients.values()].map(m => m.room));
    for (const room of this.rooms.values()) {
      if (!room.expires && !active.has(room.room)) this.empty(room);
    }
  }
  save(room) {
    this.rooms.set(room.room,room);
    this.ctx?.storage.kv.put(room.room,room);
  }
  attach(ws, meta) {
    this.clients.set(ws,meta);
    ws.serializeAttachment?.(meta);
  }
  open(ws) {
    this.attach(ws,{deadline:Date.now()+HELLO});
    this.schedule();
  }
  members(id) {
    return [...this.clients].filter(([ws,m]) => ws.readyState === 1 && m.room === id);
  }
  // One pass over live sockets. No per-room scan and no public directory.
  match(minutes, now) {
    const counts=new Map();
    const earliest=now+minutes*60_000-MATCH_WINDOW;
    for (const [ws,m] of this.clients) {
      if (ws.readyState!==1 || !m.room) continue;
      const room=this.rooms.get(m.room);
      if (!room.public || room.minutes!==minutes || room.until<earliest) continue;
      counts.set(room,(counts.get(room)||0)+1);
    }
    let best, size=0;
    for (const [room,n] of counts) {
      if (n<CAP && n>size) { best=room; size=n; }
    }
    return best;
  }
  broadcast(room) {
    const peers = this.members(room.room);
    const {minutes,until,hostKey} = room;
    const state = {type:'state',room:room.room,minutes,until,now:Date.now(),count:peers.length,hostOnline:peers.some(([,m])=>m.host)};
    if (room.public) state.public=true;
    for (const [ws,m] of peers) send(ws,{...state,host:m.host,hostKey:m.host ? hostKey : undefined});
  }
  message(ws, data) {
    const me = this.clients.get(ws);
    if (!me || ws.readyState !== 1) return;
    const now = Date.now();
    if (!me.reset || now >= me.reset) { me.reset=now+10_000; me.sent=0; }
    if (++me.sent>20) {
      reject(ws);
      ws.close(4008,'rate limit');
      return;
    }
    if (typeof data!=='string' || data.length>256) return reject(ws);
    let msg;
    try { msg=JSON.parse(data); } catch { return reject(ws); }
    if (msg?.type==='ping') return send(ws,{type:'pong'});
    if (me.room) {
      const room = this.rooms.get(me.room);
      if (msg?.type!=='start' || !me.host || room.until>now) return reject(ws);
      room.until=now+room.minutes*60_000;
      this.save(room);
      return this.broadcast(room);
    }
    let room, host;
    if (msg?.type==='match' && [25,50].includes(msg.minutes)) {
      host=false;
      room=this.match(msg.minutes,now);
      if (!room) {
        if (this.rooms.size>=MAX_ROOMS) return reject(ws,'full');
        room={room:token(),public:true,minutes:msg.minutes,until:now+msg.minutes*60_000,expires:0};
        this.save(room);
      }
    } else if (msg?.type==='create' && [25,50].includes(msg.minutes)) {
      if (this.rooms.size>=MAX_ROOMS) return reject(ws,'full');
      room={room:token(),hostKey:token(),minutes:msg.minutes,until:0,expires:0};
      host=true;
      this.save(room);
    } else if (msg?.type==='join' && valid(msg.room)) {
      room=this.rooms.get(msg.room);
      if (!room || (room.public && room.until<=now) || (room.expires && room.expires<=now)) return reject(ws,'expired');
      host=msg.hostKey!==undefined;
      if (host && (room.public || msg.hostKey!==room.hostKey)) return reject(ws);
      const peers=this.members(room.room);
      const old=host && peers.find(([,m])=>m.host);
      if (peers.length>=CAP) {
        if (!old) return reject(ws,'full');
        this.clients.delete(old[0]);
        reject(old[0],'full');
        old[0].close(4009,'full');
      } else if (old) {
        this.attach(old[0],{...old[1],host:false});
      }
      if (room.expires) { room.expires=0; this.save(room); }
    } else return reject(ws);
    this.attach(ws,{room:room.room,host,reset:me.reset,sent:me.sent});
    this.broadcast(room);
  }
  leave(ws) {
    const me=this.clients.get(ws);
    this.clients.delete(ws);
    if (!me?.room) return;
    const room=this.rooms.get(me.room);
    if (this.members(me.room).length) this.broadcast(room);
    else this.empty(room);
  }
  empty(room) {
    room.expires=room.public ? room.until : Math.max(Date.now()+GRACE,room.until);
    this.save(room);
    this.schedule();
  }
  schedule() {
    // One sweep per minute only while handshakes or empty rooms need cleanup.
    if (this.scheduled) return;
    this.scheduled=true;
    if (this.ctx) {
      const storage=this.ctx.storage;
      this.ctx.waitUntil(storage.getAlarm().then(at=>at===null ? storage.setAlarm(Date.now()+HELLO) : undefined));
    } else setTimeout(()=>this.sweep(),HELLO).unref();
  }
  sweep() {
    this.scheduled=false;
    const now=Date.now();
    for (const [ws,m] of this.clients) {
      if (m.deadline<=now) {
        this.clients.delete(ws);
        ws.close(4008,'join timeout');
      } else if (m.deadline) this.schedule();
    }
    for (const [id,room] of this.rooms) {
      if (!room.expires) continue;
      if (room.expires>now) { this.schedule(); continue; }
      this.rooms.delete(id);
      this.ctx?.storage.kv.delete(id);
    }
  }
}

export class StudyRoom {
  constructor(ctx) {
    this.ctx=ctx;
    this.hub=new Rooms(ctx);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}','{"type":"pong"}'));
  }
  fetch(request) {
    if (request.headers.get('Upgrade')?.toLowerCase()!=='websocket') return new Response(null,{status:426});
    const [client,ws]=Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(ws);
    this.hub.open(ws);
    return new Response(null,{status:101,webSocket:client});
  }
  webSocketMessage(ws,data) { this.hub.message(ws,data); }
  webSocketClose(ws,code) {
    this.hub.leave(ws);
    if (code!==1006 && ws.readyState<3) ws.close();
  }
  webSocketError(ws) { this.hub.leave(ws); }
  alarm() { this.hub.sweep(); }
}

let local;
export function connectStudy(ws) {
  local ||= new Rooms();
  local.open(ws);
  ws.on('message',(data,binary)=>local.message(ws,binary || data.length>256 ? null : data.toString()));
  ws.on('close',()=>local.leave(ws));
  ws.on('error',()=>local.leave(ws));
}
