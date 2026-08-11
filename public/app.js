const $=s=>document.querySelector(s);
const state={user:null,ws:null,online:new Map(),selected:null,muted:false,peers:new Map(),voice:false};

function toast(t){const x=$("#toast");x.textContent=t;x.className="show";setTimeout(()=>x.className="",2800)}
async function api(path,opt={}){const r=await fetch(path,{credentials:"include",...opt,headers:{"content-type":"application/json",...(opt.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"خطا");return d}
function initials(n){return (n||"?").slice(0,2).toUpperCase()}
function avatarHTML(u,cl="avatar"){return `<div class="${cl}" ${u.avatar_url?`style="background-image:url('${u.avatar_url.replaceAll("'","") }')"`:""}>${u.avatar_url?"":initials(u.username)}</div>`}

document.querySelectorAll("[data-auth]").forEach(b=>b.onclick=()=>{
 document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active"));b.classList.add("active");
 $("#loginForm").classList.toggle("hidden",b.dataset.auth!=="login");
 $("#registerForm").classList.toggle("hidden",b.dataset.auth!=="register");
});

$("#loginForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/login",{method:"POST",body:JSON.stringify({username:$("#loginUser").value,password:$("#loginPass").value})});await boot()}catch(x){toast(x.message)}};
$("#registerForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/register",{method:"POST",body:JSON.stringify({username:$("#regUser").value,password:$("#regPass").value,adminKey:$("#regAdmin").value})});await boot()}catch(x){toast(x.message)}};
$("#logoutBtn").onclick=async()=>{await api("/api/logout",{method:"POST"});location.reload()};

async function boot(){
 const d=await api("/api/me"); state.user=d.user;
 if(!state.user){$("#authScreen").classList.remove("hidden");$("#app").classList.add("hidden");return}
 $("#authScreen").classList.add("hidden");$("#app").classList.remove("hidden");
 $("#profileBtn").textContent=`👤 ${state.user.username}`;
 if(["admin","mod"].includes(state.user.role))$("#staffBtn").classList.remove("hidden");
 loadMessages(); connect();
}

async function loadMessages(){try{const d=await api("/api/messages");$("#messages").innerHTML="";d.messages.forEach(addMessage)}catch(e){}}
function addMessage(m){const el=document.createElement("div");el.className="message";el.innerHTML=`${avatarHTML({username:m.username},"avatar")}<div class="message-body"><strong>${escapeHTML(m.username)}</strong><span>${escapeHTML(m.content)}</span></div>`;$("#messages").appendChild(el);$("#messages").scrollTop=$("#messages").scrollHeight}
function escapeHTML(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]))}

function connect(){
 const proto=location.protocol==="https:"?"wss":"ws";state.ws=new WebSocket(`${proto}://${location.host}/ws`);
 state.ws.onopen=()=>{$("#connectionState").textContent="● Connected";$("#connectionState").style.color="#4ade80";state.ws.send(JSON.stringify({type:"voice-join"}))};
 state.ws.onclose=()=>{$("#connectionState").textContent="● Offline";$("#connectionState").style.color="#f87171";setTimeout(()=>state.user&&connect(),3000)};
 state.ws.onmessage=e=>handleWS(JSON.parse(e.data));
}
function send(o){if(state.ws?.readyState===1)state.ws.send(JSON.stringify(o))}
function handleWS(m){
 if(m.type==="chat")addMessage(m);
 if(m.type==="system")toast(m.text);
 if(m.type==="online"){state.online.clear();m.users.forEach(u=>state.online.set(u.id,u));renderOnline()}
 if(m.type==="welcome"){}
 if(m.type==="kick"||m.type==="ban"){toast(m.message);state.ws.close()}
 if(m.type==="mute"){if(m.targetId===state.user.id){state.muted=true;toast("میکروفون شما توسط Staff بی‌صدا شد.")}}
 if(m.type==="unmute"){if(m.targetId===state.user.id){state.muted=false;toast("Mute شما برداشته شد.")}}
 if(m.type==="voice-user") ensurePeer(m.user);
 if(["voice-offer","voice-answer","ice"].includes(m.type)) handleSignal(m);
}
function renderOnline(){
 $("#onlineCount").textContent=`${state.online.size} آنلاین`;
 $("#usersList").innerHTML="";
 state.online.forEach(u=>{const x=document.createElement("div");x.className="online-user";x.innerHTML=`${avatarHTML(u)}<span>${escapeHTML(u.username)}</span><span class="dot"></span>`;x.onclick=()=>openUser(u);$("#usersList").appendChild(x)});
}
$("#messageForm").onsubmit=e=>{e.preventDefault();const v=$("#messageInput").value.trim();if(v){send({type:"chat",content:v});$("#messageInput").value=""}};
function openUser(u){state.selected=u;$("#selectedName").textContent=u.username;$("#selectedInfo").textContent=`Role: ${u.role||"user"}`;userDialog.showModal()}
$("#reportBtn").onclick=async()=>{const reason=prompt("دلیل Report؟");if(!reason)return;try{await api("/api/report",{method:"POST",body:JSON.stringify({targetId:state.selected.id,reason})});toast("Report ثبت شد.");userDialog.close()}catch(e){toast(e.message)}};
$("#muteBtn").onclick=()=>moderate("mute");
$("#kickBtn").onclick=()=>moderate("kick");
$("#banBtn").onclick=async()=>{const minutes=prompt("مدت Ban به دقیقه؟","60");if(!minutes)return;moderate("ban",{minutes:Number(minutes),reason:prompt("دلیل Ban؟","قوانین Chatroom")})};
async function moderate(action,extra={}){try{await api("/api/moderate",{method:"POST",body:JSON.stringify({action,targetId:state.selected.id,...extra})});toast("انجام شد.");userDialog.close()}catch(e){toast(e.message)}}

$("#profileBtn").onclick=async()=>{const d=await api("/api/me");const u=d.user;$("#profileName").textContent=u.username;$("#profileRole").textContent=u.role;$("#profileAvatar").outerHTML=avatarHTML(u,"avatar big");$("#avatarInput").value=u.avatar_url||"";$("#bioInput").value=u.bio||"";profileDialog.showModal()};
$("#saveProfile").onclick=async()=>{try{await api("/api/profile",{method:"PATCH",body:JSON.stringify({avatar_url:$("#avatarInput").value,bio:$("#bioInput").value})});toast("Profile ذخیره شد.");profileDialog.close()}catch(e){toast(e.message)}};

$("#themeBtn").onclick=()=>$("#themeMenu").classList.toggle("hidden");
document.querySelectorAll("#themeMenu button").forEach(b=>b.onclick=()=>{document.body.dataset.theme=b.dataset.theme;localStorage.setItem("pl-theme",b.dataset.theme);$("#themeMenu").classList.add("hidden")});
document.body.dataset.theme=localStorage.getItem("pl-theme")||"purple";

$("#staffBtn").onclick=()=>{staffDialog.showModal();loadUsers()};
$("#usersTab").onclick=loadUsers;$("#reportsTab").onclick=loadReports;
async function loadUsers(){const d=await api("/api/users");$("#staffContent").innerHTML="";d.users.forEach(u=>{const x=document.createElement("div");x.className="staff-user";x.innerHTML=`${avatarHTML(u)}<b>${escapeHTML(u.username)}</b><span class="badge">${u.role}</span><span class="spacer"></span><button onclick='staffAction("${u.id}","kick")'>Kick</button><button onclick='staffAction("${u.id}","mute")'>Mute</button><button onclick='staffAction("${u.id}","ban")'>Ban</button>${u.banned_until?`<button onclick='staffAction("${u.id}","unban")'>Unban</button>`:""}`;$("#staffContent").appendChild(x)})}
window.staffAction=async(id,a)=>{let extra={};if(a==="ban"){extra.minutes=Number(prompt("دقیقه؟","60"));extra.reason=prompt("دلیل؟","قوانین Chatroom")}try{await api("/api/moderate",{method:"POST",body:JSON.stringify({action:a,targetId:id,...extra})});toast("انجام شد");loadUsers()}catch(e){toast(e.message)}}
async function loadReports(){const d=await api("/api/reports");$("#staffContent").innerHTML=d.reports.map(r=>`<div class="report"><b>${escapeHTML(r.target_username)}</b><span>از طرف ${escapeHTML(r.reporter_username)}</span><span>${escapeHTML(r.reason)}</span><span class="spacer"></span><button onclick='reportStatus("${r.id}","accepted")'>تایید</button><button onclick='reportStatus("${r.id}","closed")'>بستن</button></div>`).join("")||"<p class='muted'>Report نداریم.</p>"}
window.reportStatus=async(id,status)=>{await api("/api/report/status",{method:"POST",body:JSON.stringify({id,status})});loadReports()};

// ---------- WebRTC voice signaling ----------
async function ensurePeer(user){
 if(!state.voice||user.id===state.user.id||state.peers.has(user.id))return;
 const pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
 state.peers.set(user.id,pc);
 pc.onicecandidate=e=>{if(e.candidate)send({type:"ice",target:user.id,candidate:e.candidate})};
 pc.ontrack=e=>{let a=document.getElementById("audio-"+user.id);if(!a){a=document.createElement("audio");a.id="audio-"+user.id;a.autoplay=true;document.body.appendChild(a)}a.srcObject=e.streams[0]};
 const offer=await pc.createOffer();await pc.setLocalDescription(offer);
 send({type:"voice-offer",target:user.id,sdp:offer});
}
async function handleSignal(m){
 if(!state.voice)return;
 if(m.type==="voice-offer"){
   let pc=state.peers.get(m.from);
   if(!pc){pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});state.peers.set(m.from,pc);
    pc.onicecandidate=e=>e.candidate&&send({type:"ice",target:m.from,candidate:e.candidate});
    pc.ontrack=e=>{let a=document.getElementById("audio-"+m.from);if(!a){a=document.createElement("audio");a.id="audio-"+m.from;a.autoplay=true;document.body.appendChild(a)}a.srcObject=e.streams[0]};
   }
   await pc.setRemoteDescription(m.sdp); if(state.localStream)state.localStream.getTracks().forEach(t=>pc.addTrack(t,state.localStream));
   const ans=await pc.createAnswer();await pc.setLocalDescription(ans);send({type:"voice-answer",target:m.from,sdp:ans});
 }
 if(m.type==="voice-answer"){const pc=state.peers.get(m.from);if(pc)await pc.setRemoteDescription(m.sdp)}
 if(m.type==="ice"){const pc=state.peers.get(m.from);if(pc)try{await pc.addIceCandidate(m.candidate)}catch{}}
}
async function toggleVoice(){
 if(!state.voice){
   try{state.localStream=await navigator.mediaDevices.getUserMedia({audio:true});state.voice=true;$("#micBtn").textContent="🔴";send({type:"voice-join"});state.online.forEach(u=>ensurePeer(u));toast("Voice Chat فعال شد.")}catch(e){toast("دسترسی Microphone داده نشد.")}}
 else{state.localStream?.getTracks().forEach(t=>t.stop());state.peers.forEach(p=>p.close());state.peers.clear();state.voice=false;$("#micBtn").textContent="🎤";toast("Voice Chat خاموش شد.")}
}
$("#micBtn").onclick=toggleVoice;$("#voiceComposer").onclick=toggleVoice;

boot();
