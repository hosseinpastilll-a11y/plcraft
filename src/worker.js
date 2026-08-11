import { DurableObject } from "cloudflare:workers";

const encoder = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {"content-type": "application/json; charset=utf-8", "cache-control": "no-store"}
  });
}

function now() { return Date.now(); }

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
}

function hex(bytes) {
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2,"0")).join("");
}

async function sha256(text) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return b64url(bytes);
}

async function passwordHash(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {name:"PBKDF2", salt, iterations:120000, hash:"SHA-256"}, key, 256
  );
  return `pbkdf2$120000$${b64url(salt)}$${b64url(bits)}`;
}

async function verifyPassword(password, stored) {
  const [scheme, iterations, salt64, hash64] = stored.split("$");
  if (scheme !== "pbkdf2") return false;
  const salt = Uint8Array.from(atob(salt64.replaceAll("-","+").replaceAll("_","/")), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {name:"PBKDF2", salt, iterations:Number(iterations), hash:"SHA-256"}, key, 256
  );
  const got = b64url(bits);
  return got === hash64;
}

function getCookie(req, name) {
  const c = req.headers.get("Cookie") || "";
  const part = c.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));
  return part ? decodeURIComponent(part.slice(name.length+1)) : null;
}

function cookie(token, maxAge) {
  return `session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function getUser(req, env) {
  const token = getCookie(req, "session");
  if (!token) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(`
    SELECT u.id,u.username,u.role,u.avatar_url,u.bio,u.created_at,u.last_seen,
           u.banned_until,u.ban_reason,s.expires_at
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>?
  `).bind(hash, now()).first();
  if (!row) return null;
  if (row.banned_until && row.banned_until > now()) return {...row, banned:true};
  return {...row, banned:false};
}

function cleanUsername(v) {
  return String(v || "").trim().replace(/[^a-zA-Z0-9_]/g, "").slice(0,20);
}

function cleanText(v) {
  return String(v || "").trim().slice(0,1000);
}

function authRequired(user) {
  return user ? null : json({error:"ورود لازم است."},401);
}

function staffRequired(user) {
  if (!user || !["mod","admin"].includes(user.role)) return json({error:"دسترسی Staff لازم است."},403);
  return null;
}

async function broadcastModeration(env, type, payload) {
  const id = env.CHAT_ROOM.idFromName("main");
  const stub = env.CHAT_ROOM.get(id);
  await stub.fetch("https://chat/internal", {
    method:"POST",
    headers:{"content-type":"application/json"},
    body:JSON.stringify({type, ...payload})
  });
}

async function api(req, env) {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;
  const user = await getUser(req, env);

  if (path === "/api/me" && method === "GET") {
    return json({user: user ? {
      id:user.id, username:user.username, role:user.role,
      avatar_url:user.avatar_url, bio:user.bio, banned:user.banned
    } : null});
  }

  if (path === "/api/register" && method === "POST") {
    const body = await req.json().catch(()=>({}));
    const username = cleanUsername(body.username);
    const password = String(body.password || "");
    const bootstrap = String(body.adminKey || "");
    if (username.length < 3) return json({error:"Username حداقل 3 کاراکتر باشد."},400);
    if (password.length < 8) return json({error:"Password حداقل 8 کاراکتر باشد."},400);

    const exists = await env.DB.prepare("SELECT id FROM users WHERE username=?").bind(username).first();
    if (exists) return json({error:"این username قبلاً استفاده شده است."},409);

    const role = bootstrap && env.ADMIN_BOOTSTRAP_KEY && bootstrap === env.ADMIN_BOOTSTRAP_KEY ? "admin" : "user";
    const id = crypto.randomUUID();
    const hash = await passwordHash(password);
    const t = now();

    await env.DB.prepare(`
      INSERT INTO users(id,username,password_hash,role,created_at,last_seen)
      VALUES(?,?,?,?,?,?)
    `).bind(id,username,hash,role,t,t).run();

    const token = randomToken();
    await env.DB.prepare(`
      INSERT INTO sessions(token_hash,user_id,expires_at,created_at)
      VALUES(?,?,?,?)
    `).bind(await sha256(token),id,t+1000*60*60*24*30,t).run();

    return new Response(JSON.stringify({ok:true, role}), {
      headers:{"content-type":"application/json","set-cookie":cookie(token,60*60*24*30)}
    });
  }

  if (path === "/api/login" && method === "POST") {
    const body = await req.json().catch(()=>({}));
    const username = cleanUsername(body.username);
    const password = String(body.password || "");
    const row = await env.DB.prepare("SELECT * FROM users WHERE username=?").bind(username).first();
    if (!row || !(await verifyPassword(password,row.password_hash))) return json({error:"Username یا password اشتباه است."},401);
    if (row.banned_until && row.banned_until > now()) return json({error:`شما Ban هستید. دلیل: ${row.ban_reason || "بدون دلیل"}`},403);

    const token = randomToken();
    const t=now();
    await env.DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
      .bind(await sha256(token),row.id,t+1000*60*60*24*30,t).run();
    await env.DB.prepare("UPDATE users SET last_seen=? WHERE id=?").bind(t,row.id).run();

    return new Response(JSON.stringify({ok:true}), {
      headers:{"content-type":"application/json","set-cookie":cookie(token,60*60*24*30)}
    });
  }

  if (path === "/api/logout" && method === "POST") {
    const token = getCookie(req,"session");
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
    return new Response(JSON.stringify({ok:true}),{headers:{"content-type":"application/json","set-cookie:cookie("",0)}});
  }

  if (path === "/api/profile" && method === "PATCH") {
    const e=authRequired(user); if(e) return e;
    const body=await req.json().catch(()=>({}));
    const avatar=String(body.avatar_url||"").trim().slice(0,500);
    const bio=String(body.bio||"").trim().slice(0,300);
    await env.DB.prepare("UPDATE users SET avatar_url=?,bio=?,last_seen=? WHERE id=?")
      .bind(avatar,bio,now(),user.id).run();
    return json({ok:true});
  }

  if (path === "/api/users" && method === "GET") {
    const e=staffRequired(user); if(e) return e;
    const rows=await env.DB.prepare(`
      SELECT id,username,role,avatar_url,banned_until,ban_reason,last_seen
      FROM users ORDER BY username LIMIT 500
    `).all();
    return json({users:rows.results});
  }

  if (path === "/api/moderate" && method === "POST") {
    const e=staffRequired(user); if(e) return e;
    const body=await req.json().catch(()=>({}));
    const action=body.action, targetId=String(body.targetId||"");
    if (!targetId) return json({error:"targetId لازم است."},400);
    const target=await env.DB.prepare("SELECT id,username,role FROM users WHERE id=?").bind(targetId).first();
    if (!target) return json({error:"کاربر پیدا نشد."},404);
    if (target.id===user.id) return json({error:"نمی‌توانی خودت را مدیریت کنی."},400);
    if (user.role !== "admin" && target.role !== "user") return json({error:"Moderator فقط User را مدیریت می‌کند."},403);

    if (action==="kick") {
      await broadcastModeration(env,"kick",{targetId,reason:cleanText(body.reason)||"Kick توسط Staff"});
      return json({ok:true});
    }
    if (action==="mute") {
      await broadcastModeration(env,"mute",{targetId});
      return json({ok:true});
    }
    if (action==="unmute") {
      await broadcastModeration(env,"unmute",{targetId});
      return json({ok:true});
    }
    if (action==="ban") {
      const minutes=Math.min(Math.max(Number(body.minutes||60),1),525600);
      const until=now()+minutes*60*1000;
      await env.DB.prepare("UPDATE users SET banned_until=?,ban_reason=? WHERE id=?")
        .bind(until,cleanText(body.reason)||"Ban توسط Staff",targetId).run();
      await broadcastModeration(env,"ban",{targetId,reason:cleanText(body.reason)||"Ban توسط Staff"});
      return json({ok:true});
    }
    if (action==="unban") {
      await env.DB.prepare("UPDATE users SET banned_until=NULL,ban_reason=NULL WHERE id=?").bind(targetId).run();
      await broadcastModeration(env,"unban",{targetId});
      return json({ok:true});
    }
    return json({error:"Action نامعتبر است."},400);
  }

  if (path === "/api/report" && method === "POST") {
    const e=authRequired(user); if(e) return e;
    const body=await req.json().catch(()=>({}));
    const targetId=String(body.targetId||"");
    const reason=cleanText(body.reason);
    if (!targetId || !reason) return json({error:"کاربر و دلیل لازم است."},400);
    const target=await env.DB.prepare("SELECT id FROM users WHERE id=?").bind(targetId).first();
    if (!target) return json({error:"کاربر پیدا نشد."},404);
    await env.DB.prepare(`
      INSERT INTO reports(id,reporter_id,target_id,reason,status,created_at)
      VALUES(?,?,?,?,?,?)
    `).bind(crypto.randomUUID(),user.id,targetId,reason,"open",now()).run();
    return json({ok:true});
  }

  if (path === "/api/reports" && method === "GET") {
    const e=staffRequired(user); if(e) return e;
    const rows=await env.DB.prepare(`
      SELECT r.*, ru.username reporter_username, tu.username target_username
      FROM reports r
      JOIN users ru ON ru.id=r.reporter_id
      JOIN users tu ON tu.id=r.target_id
      ORDER BY r.created_at DESC LIMIT 200
    `).all();
    return json({reports:rows.results});
  }

  if (path === "/api/report/status" && method === "POST") {
    const e=staffRequired(user); if(e) return e;
    const body=await req.json().catch(()=>({}));
    await env.DB.prepare("UPDATE reports SET status=? WHERE id=?")
      .bind(String(body.status||"closed"),String(body.id||"")).run();
    return json({ok:true});
  }

  if (path === "/api/messages" && method === "GET") {
    const e=authRequired(user); if(e) return e;
    const rows=await env.DB.prepare(`
      SELECT id,user_id,username,content,created_at
      FROM messages ORDER BY created_at DESC LIMIT 100
    `).all();
    return json({messages:rows.results.reverse()});
  }

  if (path === "/ws") {
    const e=authRequired(user); if(e) return e;
    if (user.banned) return json({error:"Ban هستید."},403);
    const id=env.CHAT_ROOM.idFromName("main");
    const stub=env.CHAT_ROOM.get(id);
    const headers=new Headers(req.headers);
    headers.set("X-User-Id",user.id);
    headers.set("X-Username",user.username);
    headers.set("X-Role",user.role);
    return stub.fetch(new Request("https://chat/connect", {method:"GET",headers}));
  }

  return null;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        const result = await api(req,env);
        if (result) return result;
      } catch(err) {
        console.error(err);
        return json({error:"خطای داخلی سرور."},500);
      }
    }
    return env.ASSETS.fetch(req);
  }
};

export class ChatRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
  }

  async fetch(req) {
    if (req.method === "POST") {
      const msg = await req.json();
      this.broadcast(msg);
      if (msg.type === "ban" || msg.type === "kick") this.closeUser(msg.targetId, msg.type);
      return new Response("ok");
    }

    if (req.headers.get("Upgrade") !== "websocket") return new Response("WebSocket required", {status:426});
    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    const user = {
      id:req.headers.get("X-User-Id"),
      username:req.headers.get("X-Username"),
      role:req.headers.get("X-Role")
    };
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({user, muted:false});
    server.send(JSON.stringify({type:"welcome",user}));
    this.broadcast({type:"system",text:`${user.username} وارد شد.`}, server);
    this.sendOnline();

    return new Response(null,{status:101,webSocket:client});
  }

  webSocketMessage(ws, message) {
    let data;
    try { data=JSON.parse(message); } catch { return; }
    const att=ws.deserializeAttachment();
    if (!att?.user) return;

    if (data.type==="chat") {
      const content=String(data.content||"").trim().slice(0,1000);
      if (!content) return;
      const out={type:"chat",id:crypto.randomUUID(),userId:att.user.id,username:att.user.username,content,createdAt:Date.now()};
      this.broadcast(out);
      this.env.DB.prepare("INSERT INTO messages(id,user_id,username,content,created_at) VALUES(?,?,?,?,?)")
        .bind(out.id,out.userId,out.username,out.content,out.createdAt).run();
    }

    if (data.type==="voice-offer" || data.type==="voice-answer" || data.type==="ice") {
      const target=String(data.target||"");
      for (const socket of this.ctx.getWebSockets()) {
        const a=socket.deserializeAttachment();
        if (a?.user?.id===target) {
          socket.send(JSON.stringify({...data,from:att.user.id,fromName:att.user.username}));
        }
      }
    }

    if (data.type==="voice-join") {
      this.broadcast({type:"voice-user",user:att.user},ws);
      for (const socket of this.ctx.getWebSockets()) {
        if (socket===ws) continue;
        const a=socket.deserializeAttachment();
        if (a?.user) ws.send(JSON.stringify({type:"voice-user",user:a.user}));
      }
    }
  }

  webSocketClose(ws) {
    const att=ws.deserializeAttachment();
    if (att?.user) {
      this.broadcast({type:"system",text:`${att.user.username} خارج شد.`});
      this.sendOnline();
    }
  }

  broadcast(payload, except=null) {
    const text=JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws===except) continue;
      try { ws.send(text); } catch {}
    }
  }

  closeUser(targetId, reason) {
    for (const ws of this.ctx.getWebSockets()) {
      const a=ws.deserializeAttachment();
      if (a?.user?.id===targetId) {
        try { ws.send(JSON.stringify({type:reason,message:reason==="ban"?"شما Ban شدید.":"شما Kick شدید."})); ws.close(4003,reason); } catch {}
      }
    }
  }

  sendOnline() {
    const users=[];
    for (const ws of this.ctx.getWebSockets()) {
      const a=ws.deserializeAttachment();
      if (a?.user) users.push(a.user);
    }
    this.broadcast({type:"online",users});
  }
}
