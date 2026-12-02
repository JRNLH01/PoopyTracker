const $ = (s) => document.querySelector(s);
let csrfToken = "", currentUser = null, mode = "login", period = "week", leaderPeriod = "week", editingId = null;
let range = { from: new Date(Date.now()-7*86400000), to: new Date() };
const iso = d => d.toISOString();
const localInput = d => { const x=new Date(d.getTime()-d.getTimezoneOffset()*60000); return x.toISOString().slice(0,16); };
const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function api(url, options={}) {
  const headers = {...(options.headers||{})};
  if (options.body) headers["Content-Type"]="application/json";
  if (options.method && options.method!=="GET") headers["X-CSRF-Token"]=csrfToken;
  const r=await fetch(url,{...options,headers,credentials:"same-origin"});
  const data=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(data.error||"Something went wrong.");
  return data;
}
function toast(msg){const t=$("#toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2400)}
async function init(){
  const s=await fetch("/api/session").then(r=>r.json()); csrfToken=s.csrfToken; currentUser=s.user;
  updateAccount(); if(currentUser){await refresh();await loadFriends();} else {renderLoggedOut();}
  await loadLeaderboard();
}
function updateAccount(){
  $("#userLabel").textContent=currentUser?`Hi, ${currentUser.username}`:"";
  $("#logoutBtn").classList.toggle("hidden",!currentUser);
  $("#loginNav").classList.toggle("hidden",!!currentUser);
  $("#exportTxt").disabled=!currentUser;
  $("#exportXlsx").disabled=!currentUser;
}
function renderLoggedOut(){
  $("#totalStat").textContent="—";$("#difficultyStat").textContent="—";$("#wateryStat").textContent="—";$("#formedStat").textContent="—";
  $("#logsList").innerHTML='<div class="empty-state">Sign in to start building your history.</div>';
  $("#entryCount").textContent="Private to your account";
  $("#leaderRows").innerHTML='<div class="empty-state">Sign in to view the leaderboard.</div>';
}
function openAuth(m="login"){
  mode=m;$("#authPanel").classList.remove("hidden");$("#authTitle").textContent=m==="login"?"Welcome back":"Create your account";$("#authSubmit").textContent=m==="login"?"Sign in":"Create account";
  const confirm=$("#confirmPasswordLabel"), confirmInput=$("#confirmPassword");confirm.classList.toggle("hidden",m!=="register");confirmInput.required=m==="register";confirmInput.disabled=m!=="register";
  $("#authPassword").autocomplete=m==="login"?"current-password":"new-password";
  document.querySelectorAll(".auth-tabs button").forEach(b=>b.classList.toggle("active",b.dataset.mode===m));$("#authError").textContent="";$("#authPanel").scrollIntoView({behavior:"smooth",block:"center"});
}
async function refresh(){
  if(!currentUser)return;
  const [stats,logs]=await Promise.all([
    api(`/api/stats?from=${encodeURIComponent(iso(range.from))}&to=${encodeURIComponent(iso(range.to))}`),
    api(`/api/logs?from=${encodeURIComponent(iso(range.from))}&to=${encodeURIComponent(iso(range.to))}`)
  ]);
  const s=stats.stats;$("#totalStat").textContent=s.total;$("#difficultyStat").textContent=s.avg_difficulty??"—";$("#wateryStat").textContent=s.watery;$("#formedStat").textContent=s.formed;
  $("#periodLabel").textContent=`${logs.logs.length===1?"One entry":"Entries"} in selected period`;
  $("#entryCount").textContent=`${logs.logs.length} ${logs.logs.length===1?"entry":"entries"}`;
  $("#logsList").innerHTML=logs.logs.length?logs.logs.map(l=>{
    const date=new Date(l.logged_at);const details=[l.consistency,l.duration,l.difficulty?`Difficulty ${l.difficulty}/10`:null].filter(Boolean).join(" · ");
    return `<div class="log-row"><div><div class="log-date">${date.toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short"})} · ${date.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"})}</div><div class="log-meta">${esc(details||"No optional details")}</div></div><span class="log-count">${l.notes?esc(l.notes):""}</span><button class="edit-btn" data-edit="${l.id}">Edit</button></div>`;
  }).join(""):'<div class="empty-state">No entries in this period yet. Log your first one.</div>';
  document.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>editLog(logs.logs.find(l=>String(l.id)===b.dataset.edit))));
}
async function loadLeaderboard(){
  if(!currentUser)return;
  try{const data=await api(`/api/leaderboard?period=${leaderPeriod}`);
    $("#leaderRows").innerHTML=data.entries.length?data.entries.map((e,i)=>`<div class="leader-row"><span class="rank ${i<3?"top":""}">${String(i+1).padStart(2,"0")}</span><span class="leader-name">${esc(e.username)}${e.username===currentUser.username?" (you)":""}</span><span class="leader-score">${e.total} <small>logs</small></span></div>`).join(""):'<div class="empty-state">No entries yet. Be the first regular.</div>';
  }catch(e){$("#leaderRows").innerHTML=`<div class="empty-state">${esc(e.message)}</div>`}
}
function setPeriod(p){
  period=p;document.querySelectorAll("#periods button").forEach(b=>b.classList.toggle("active",b.dataset.period===p));
  $("#customDates").classList.toggle("hidden",p!=="custom");
  if(p==="custom")return;
  const now=new Date(), days=p==="day"?1:p==="week"?7:p==="month"?30:p==="six"?183:365;
  range={from:p==="day"?new Date(now.getFullYear(),now.getMonth(),now.getDate()):new Date(now.getTime()-days*86400000),to:now};
  $("#periodLabel").textContent=p==="day"?"Today":p==="week"?"In the last 7 days":p==="month"?"In the last 30 days":p==="six"?"In the last 6 months":"In the last year";
  if(currentUser)refresh();
}
function showLog(log){
  editingId=log?log.id:null;$("#dialogTitle").textContent=log?"Edit entry":"Log a poop";
  const f=$("#logForm");f.reset();$("#loggedAt").value=log?localInput(new Date(log.logged_at)):localInput(new Date());
  $("#difficultyInput").value=log?.difficulty??1;$("#difficultyValue").textContent=log?.difficulty?`${log.difficulty} / 10`:"Skip";
  f.elements.duration.value=log?.duration||"";f.elements.consistency.value=log?.consistency||"";f.elements.notes.value=log?.notes||"";
  $("#deleteLog").classList.toggle("hidden",!log);$("#logError").textContent="";$("#logDialog").showModal();
}
function editLog(log){showLog(log)}
$("#difficultyInput").addEventListener("input",e=>$("#difficultyValue").textContent=`${e.target.value} / 10`);
$("#heroLog").addEventListener("click",()=>currentUser?showLog():openAuth("login"));
$("#addLog").addEventListener("click",()=>currentUser?showLog():openAuth("login"));
$("#loginNav").addEventListener("click",()=>openAuth("login"));
$("#closeAuth").addEventListener("click",()=>$("#authPanel").classList.add("hidden"));
document.querySelectorAll(".auth-tabs button").forEach(b=>b.addEventListener("click",()=>openAuth(b.dataset.mode)));
$("#authForm").addEventListener("submit",async e=>{
  e.preventDefault();const f=new FormData(e.target);
  try{if(mode==="register"&&f.get("password")!==f.get("confirmPassword"))throw new Error("Passwords do not match.");
    const data=await api(`/api/auth/${mode}`,{method:"POST",body:JSON.stringify({username:f.get("username"),password:f.get("password"),confirmPassword:f.get("confirmPassword")})});
    currentUser=data.user;csrfToken=data.csrfToken;updateAccount();$("#authPanel").classList.add("hidden");await refresh();await loadLeaderboard();await loadFriends();toast(mode==="login"?"Welcome back":"Account created");
  }catch(err){$("#authError").textContent=err.message}
});
$("#logoutBtn").addEventListener("click",async()=>{try{await api("/api/auth/logout",{method:"POST",body:"{}"});currentUser=null;updateAccount();renderLoggedOut();$("#friendsList").innerHTML='<div class="empty-state">Sign in to manage friends.</div>';$("#incomingFriends").innerHTML='';$("#outgoingFriends").innerHTML='';toast("Signed out");}catch(e){toast(e.message)}});
$("#closeDialog").addEventListener("click",()=>$("#logDialog").close());
$("#cancelLog").addEventListener("click",()=>$("#logDialog").close());
$("#logForm").addEventListener("submit",async e=>{
  e.preventDefault();const f=new FormData(e.target);
  const body={loggedAt:new Date(f.get("loggedAt")).toISOString(),difficulty:f.get("difficulty"),duration:f.get("duration"),consistency:f.get("consistency"),notes:f.get("notes")};
  try{await api(editingId?`/api/logs/${editingId}`:"/api/logs",{method:editingId?"PATCH":"POST",body:JSON.stringify(body)});
    $("#logDialog").close();await refresh();await loadLeaderboard();toast(editingId?"Entry updated":"Entry saved");
  }catch(err){$("#logError").textContent=err.message}
});
$("#deleteLog").addEventListener("click",async()=>{if(!editingId||!confirm("Delete this entry permanently?"))return;try{await api(`/api/logs/${editingId}`,{method:"DELETE"});$("#logDialog").close();await refresh();await loadLeaderboard();toast("Entry deleted")}catch(e){$("#logError").textContent=e.message}});
document.querySelectorAll("#periods button").forEach(b=>b.addEventListener("click",()=>setPeriod(b.dataset.period)));
$("#applyDates").addEventListener("click",()=>{const a=$("#fromDate").value,b=$("#toDate").value;if(!a||!b||a>b){toast("Choose a valid date range");return}range={from:new Date(a+"T00:00:00"),to:new Date(b+"T23:59:59")};if(currentUser)refresh()});
document.querySelectorAll("#leaderTabs button").forEach(b=>b.addEventListener("click",()=>{leaderPeriod=b.dataset.period;document.querySelectorAll("#leaderTabs button").forEach(x=>x.classList.toggle("active",x===b));loadLeaderboard()}));

// Password visibility controls are explicit and local to the current form.
document.querySelectorAll('.password-toggle').forEach(btn=>btn.addEventListener('click',()=>{
  const input=document.getElementById(btn.dataset.toggle),showing=input.type==='text';
  input.type=showing?'password':'text';
  btn.setAttribute('aria-pressed',String(!showing));
  btn.setAttribute('aria-label',`${showing?'Show':'Hide'} ${input.name==='confirmPassword'?'confirmation password':'password'}`);
}));
async function loadFriends(){
  if(!currentUser)return;
  try{
    const data=await api('/api/friends');
    $('#friendCount').textContent=`${data.friends.length} ${data.friends.length===1?'friend':'friends'}`;
    $('#friendsList').innerHTML=data.friends.length?data.friends.map(f=>`<div class="friend-row"><div><strong>${esc(f.username)}</strong><small>Can view each other's logged entries</small></div><div class="friend-actions"><button class="edit-btn" data-view-friend="${f.id}" data-name="${esc(f.username)}">View tracker</button><button class="edit-btn danger-text" data-remove-friend="${f.id}">Remove</button></div></div>`).join(''):'<div class="empty-state">No friends yet. Send someone a request.</div>';
    $('#incomingFriends').innerHTML=data.incoming.length?data.incoming.map(f=>`<div class="friend-row"><strong>${esc(f.username)}</strong><div class="friend-actions"><button class="edit-btn" data-accept="${f.id}">Accept</button><button class="edit-btn" data-reject="${f.id}">Decline</button></div></div>`).join(''):'<div class="empty-state compact">No incoming requests.</div>';
    $('#outgoingFriends').innerHTML=data.outgoing.length?data.outgoing.map(f=>`<div class="friend-row"><strong>${esc(f.username)}</strong><small>Request pending</small></div>`).join(''):'<div class="empty-state compact">No sent requests.</div>';
    document.querySelectorAll('[data-view-friend]').forEach(b=>b.addEventListener('click',()=>viewFriend(b.dataset.viewFriend,b.dataset.name)));
    document.querySelectorAll('[data-remove-friend]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Remove this friend? They will lose access to your tracker.'))return;try{await api(`/api/friends/${b.dataset.removeFriend}`,{method:'DELETE'});await loadFriends();$('#friendTracker').classList.add('hidden');toast('Friend removed')}catch(e){toast(e.message)}}));
    document.querySelectorAll('[data-accept],[data-reject]').forEach(b=>b.addEventListener('click',async()=>{const action=b.hasAttribute('data-accept')?'accept':'reject';try{await api(`/api/friends/requests/${b.dataset.accept||b.dataset.reject}`,{method:'PATCH',body:JSON.stringify({action})});await loadFriends();toast(action==='accept'?'Friend request accepted':'Request declined')}catch(e){toast(e.message)}}));
  }catch(e){$('#friendsList').innerHTML=`<div class="empty-state">${esc(e.message)}</div>`}
}
async function viewFriend(id,name){
  try{const data=await api(`/api/friends/${id}/logs`);$('#friendTrackerTitle').textContent=`${name}'s recent entries`;
    $('#friendLogs').innerHTML=data.logs.length?data.logs.map(l=>{const d=new Date(l.logged_at);const meta=[l.consistency,l.duration,l.difficulty?`Difficulty ${l.difficulty}/10`:null].filter(Boolean).join(' · ');return `<div class="log-row"><div><div class="log-date">${d.toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'})} · ${d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}</div><div class="log-meta">${esc(meta||'No optional details')}</div></div><span class="log-count">${esc(l.notes||'')}</span></div>`}).join(''):'<div class="empty-state">No entries have been shared yet.</div>';
    $('#friendTracker').classList.remove('hidden');$('#friendTracker').scrollIntoView({behavior:'smooth',block:'start'});
  }catch(e){toast(e.message)}
}
$('#friendForm').addEventListener('submit',async e=>{e.preventDefault();const username=new FormData(e.target).get('username');try{await api('/api/friends/requests',{method:'POST',body:JSON.stringify({username})});e.target.reset();$('#friendError').textContent='';await loadFriends();toast('Friend request sent')}catch(err){$('#friendError').textContent=err.message}});
$('#closeFriendTracker').addEventListener('click',()=>$('#friendTracker').classList.add('hidden'));
function exportLogs(format){if(!currentUser){openAuth('login');return;}const url=`/api/export.${format}?from=${encodeURIComponent(iso(range.from))}&to=${encodeURIComponent(iso(range.to))}`;window.location.assign(url);}
$('#exportTxt').addEventListener('click',()=>exportLogs('txt'));
$('#exportXlsx').addEventListener('click',()=>exportLogs('xlsx'));

init().catch(e=>toast(e.message));
