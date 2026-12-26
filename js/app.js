"use strict";
/* Naim's আড্ডা v3 — MQTT সিগন্যালিং + WebRTC (STUN+TURN)
   আগের PeerJS সংস্করণে ম্যাচ হচ্ছিল না বলে সিগন্যালিং পুরো বদলে দেওয়া হয়েছে। */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const bn = n => String(n).replace(/\d/g, d => "০১২৩৪৫৬৭৮৯"[d]);
const uid = () => "u" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
function toast(msg){ const t = $("toast"); if (!t) return; t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add("hidden"), 3400); }

const MODE = document.body.dataset.mode || "home"; // duo | group | friends
const ICE = { iceServers: [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun2.l.google.com:19302"] },
  { urls: "turn:openrelay.metered.ca:80", username: "openrelayproject", credential: "openrelayproject" },
  { urls: "turn:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
  { urls: "turn:openrelay.metered.ca:443?transport=tcp", username: "openrelayproject", credential: "openrelayproject" },
]};
const BROKERS = ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt", "wss://test.mosquitto.org:8081/mqtt"];
const NS = "naimsadda/v3";
const MAX_PEOPLE = 8;

/* ---------- নাম ও বিষয় ---------- */
const DEFAULT_INTERESTS = ["আড্ডা","ক্রিকেট","ফুটবল","সিনেমা","গান","বই","ভ্রমণ","রান্না","গেমিং","পড়াশোনা","চাকরি","প্রযুক্তি","কবিতা","ভ্রমণ-গল্প"];
let interests = new Set(JSON.parse(localStorage.getItem("adda-interests") || "[]"));
let custom = JSON.parse(localStorage.getItem("adda-custom") || "[]");
const myName = () => (($("nameInput")?.value || localStorage.getItem("adda-name") || "").trim() || "অজানা আড্ডাবাজ").slice(0, 24);
const myHue = Math.floor(Math.random() * 360);
function renderInterests(){
  const box = $("interestChips"); if (!box) return;
  const all = [...new Set([...DEFAULT_INTERESTS, ...custom])];
  box.innerHTML = all.map(i =>
    `<button type="button" class="${interests.has(i) ? "active" : ""}" data-i="${esc(i)}">${esc(i)}</button>`).join("");
  box.querySelectorAll("button").forEach(b => b.onclick = () => {
    interests.has(b.dataset.i) ? interests.delete(b.dataset.i) : interests.add(b.dataset.i);
    localStorage.setItem("adda-interests", JSON.stringify([...interests])); renderInterests();
  });
}
function addCustom(){
  const v = $("customInterest").value.trim().slice(0, 30); if (!v) return;
  if (!custom.includes(v)) { custom.push(v); localStorage.setItem("adda-custom", JSON.stringify(custom)); }
  interests.add(v); localStorage.setItem("adda-interests", JSON.stringify([...interests]));
  $("customInterest").value = ""; renderInterests(); toast(`“${v}” বিষয় যোগ হলো ✓`);
}
if ($("interestChips")) {
  renderInterests();
  if ($("nameInput")) $("nameInput").value = localStorage.getItem("adda-name") || "";
  $("addInterestBtn")?.addEventListener("click", addCustom);
  $("customInterest")?.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); addCustom(); } });
  document.querySelectorAll("[data-save-name]").forEach(a => a.addEventListener("click", () =>
    localStorage.setItem("adda-name", myName())));
}

/* ---------- স্থায়ী হোম/পেছনে বাটন ---------- */
$("backBtn")?.addEventListener("click", () => {
  if (inCall) { leaveCall(); showScreen("preview"); }
  else if (history.length > 1) history.back();
  else location.href = "index.html";
});

/* ---------- স্ক্রিন ---------- */
function showScreen(name){
  ["preview", "call"].forEach(s => $("screen-" + s)?.classList.toggle("hidden", s !== name));
  scrollTo({ top: 0, behavior: "smooth" });
}

/* ---------- লোকাল মিডিয়া ---------- */
let localStream = null, micOn = true, camOn = true, audioOnly = false;
async function ensureMedia(){
  if (localStream) return localStream;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: audioOnly ? false : { width: { ideal: 640 }, height: { ideal: 480 } }, audio: true });
    if (audioOnly) camOn = false;
  } catch {
    try { localStream = await navigator.mediaDevices.getUserMedia({ audio: true }); camOn = false; }
    catch { localStream = new MediaStream(); micOn = false; camOn = false; }
  }
  syncMediaUI(); return localStream;
}
function syncMediaUI(){
  [["pvMic", micOn], ["btnMic", micOn], ["pvCam", camOn], ["btnCam", camOn]].forEach(([id, on]) =>
    $(id)?.classList.toggle("off", !on));
  const pv = $("previewVideo");
  if (pv && localStream && pv.srcObject !== localStream) pv.srcObject = localStream;
  if ($("previewTag")) $("previewTag").textContent = myName() + (camOn ? "" : " (ক্যামেরা বন্ধ)");
  const me = tiles.me;
  if (me) me.el.querySelector(".avatar").style.display = camOn ? "none" : "grid";
}
function toggleMic(){ micOn = !micOn; localStream?.getAudioTracks().forEach(t => t.enabled = micOn); syncMediaUI(); sendState(); }
async function toggleCam(){
  if (!camOn && !localStream?.getVideoTracks().length) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      const track = s.getVideoTracks()[0];
      localStream.addTrack(track);
      peers.forEach(p => p.pc.addTrack(track, localStream));
      camOn = true; audioOnly = false;
    } catch { toast("ক্যামেরার অনুমতি পাওয়া যায়নি।"); return; }
  } else {
    camOn = !camOn; localStream?.getVideoTracks().forEach(t => t.enabled = camOn);
  }
  syncMediaUI(); sendState();
}
$("pvMic")?.addEventListener("click", toggleMic);
$("btnMic")?.addEventListener("click", toggleMic);
$("pvCam")?.addEventListener("click", toggleCam);
$("btnCam")?.addEventListener("click", toggleCam);
document.querySelectorAll("[data-media]").forEach(b => b.onclick = async () => {
  audioOnly = b.dataset.media === "audio";
  document.querySelectorAll("[data-media]").forEach(x => x.classList.toggle("active", x === b));
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  camOn = !audioOnly;
  await ensureMedia();
});

/* ---------- অবস্থা ---------- */
const myId = uid();
let mqttClient = null, inCall = false, leaving = false, searching = false;
let partnerId = null, roomKey = "", presenceTimer = null, waitSince = 0;
let peers = new Map();       // id -> {pc, dc, info, pendingIce:[]}
let tiles = {}, candidates = new Map(); // duo waiting candidates
let timerInt = null, startedAt = 0;

function setStatus(text, kind){
  if ($("statusText")) $("statusText").textContent = text;
  if ($("statusDot")) $("statusDot").className = "dot" + (kind === "ok" ? " ok" : kind === "err" ? " err" : "");
}
function updateCount(){
  const n = Object.keys(tiles).length;
  if ($("peopleCount")) $("peopleCount").textContent = n ? bn(n) + " জন আছেন" : "";
  const w = $("waitingTile");
  if (w) w.style.display = (inCall && n <= 1) ? "grid" : "none";
}
function startTimer(){
  stopTimer(); startedAt = Date.now();
  timerInt = setInterval(() => {
    const s = Math.floor((Date.now() - startedAt) / 1000);
    if ($("timer")) $("timer").textContent = "⏱️ " + bn(String(Math.floor(s / 60)).padStart(2, "0")) + ":" + bn(String(s % 60).padStart(2, "0"));
  }, 1000);
}
function stopTimer(){ clearInterval(timerInt); if ($("timer")) $("timer").textContent = ""; }

/* ---------- টাইল ও চ্যাট ---------- */
function makeTile(id, info, isMe){
  if (tiles[id]) return tiles[id];
  const el = document.createElement("div");
  el.className = "tile" + (isMe ? " me" : "");
  el.innerHTML = `<video autoplay playsinline ${isMe ? "muted" : ""}></video>
    <div class="avatar" style="background:linear-gradient(150deg,hsl(${info.hue ?? 200} 65% 38%),hsl(${(info.hue ?? 200) + 60} 65% 26%))">${esc([...(info.name || "অ")][0])}</div>
    <span class="conn">${isMe ? "আপনি" : "সংযোগ হচ্ছে…"}</span>
    <span class="tag">${esc(info.name || "অজানা")}${isMe ? " (আপনি)" : ""}</span>`;
  $("grid").appendChild(el);
  const tile = { id, el, video: el.querySelector("video"), name: info.name || "অজানা" };
  tiles[id] = tile;
  if (isMe && localStream) { tile.video.srcObject = localStream; syncMediaUI(); }
  updateCount(); return tile;
}
function removeTile(id){ tiles[id]?.el.remove(); delete tiles[id]; updateCount(); }
function addChat(name, text, me, sys){
  const log = $("chatLog"); if (!log) return;
  const el = document.createElement("div");
  el.className = "msg" + (me ? " me" : "") + (sys ? " sys" : "");
  el.innerHTML = sys ? esc(text) : `<b>${esc(me ? "আপনি" : name)}</b>${esc(text)}`;
  log.appendChild(el); log.scrollTop = log.scrollHeight;
}
$("chatForm")?.addEventListener("submit", e => {
  e.preventDefault();
  const text = $("chatInput").value.trim().slice(0, 500); if (!text) return;
  $("chatInput").value = "";
  addChat(myName(), text, true);
  sendToPeers({ type: "chat", name: myName(), text });
});
function sendToPeers(msg){
  let sent = false;
  peers.forEach(p => { if (p.dc?.readyState === "open") { try { p.dc.send(JSON.stringify(msg)); sent = true; } catch {} } });
  if (!sent) { // ডেটা চ্যানেল না খুললে MQTT দিয়ে পৌঁছে দাও
    if (MODE === "duo" && partnerId) publish(`${NS}/inbox/${partnerId}`, { ...msg, from: myId });
    else if (roomKey) publish(`${NS}/room/${roomKey}`, { ...msg, from: myId, relay: true });
  }
}
function sendState(){ if (inCall) sendToPeers({ type: "state", camOff: !camOn, muted: !micOn }); }
function handlePeerMsg(fromId, msg){
  if (!msg || fromId === myId) return;
  if (msg.type === "chat") addChat(msg.name || tiles[fromId]?.name || "অজানা", String(msg.text || "").slice(0, 500));
  else if (msg.type === "state") {
    const t = tiles[fromId];
    if (t) t.el.querySelector(".avatar").style.display = msg.camOff ? "grid" : "none";
  } else if (msg.type === "bye") onPeerLeft(fromId);
}

/* ---------- MQTT ---------- */
function publish(topic, obj){
  try { mqttClient?.publish(topic, JSON.stringify(obj), { qos: 0 }); } catch {}
}
function connectMqtt(){
  return new Promise(resolve => {
    let idx = 0, done = false;
    const attempt = () => {
      if (done) return;
      const client = mqtt.connect(BROKERS[idx % BROKERS.length], {
        clientId: "adda-" + myId, clean: true, connectTimeout: 8000, reconnectPeriod: 3000 });
      const to = setTimeout(() => { try { client.end(true); } catch {} idx++; attempt(); }, 9000);
      client.on("connect", () => {
        if (done) return; done = true; clearTimeout(to);
        mqttClient = client;
        client.subscribe(`${NS}/inbox/${myId}`);
        client.on("message", onMqttMessage);
        resolve(true);
      });
      client.on("error", () => { if (!done) { clearTimeout(to); try { client.end(true); } catch {} idx++; attempt(); } });
    };
    attempt();
    setTimeout(() => { if (!done) { done = true; resolve(false); } }, 30000);
  });
}
function onMqttMessage(topic, payload){
  let msg; try { msg = JSON.parse(payload.toString()); } catch { return; }
  if (!msg || msg.from === myId) return;
  if (topic === `${NS}/lobby`) return onLobby(msg);
  if (topic.startsWith(`${NS}/room/`)) return onRoom(msg);
  if (topic === `${NS}/inbox/${myId}`) return onInbox(msg);
}

/* ---------- WebRTC ---------- */
function createPeer(peerId, info, initiator){
  if (peers.has(peerId)) return peers.get(peerId);
  const pc = new RTCPeerConnection(ICE);
  const entry = { pc, dc: null, info, pendingIce: [], makingOffer: false };
  peers.set(peerId, entry);
  makeTile(peerId, info);
  localStream?.getTracks().forEach(t => pc.addTrack(t, localStream));
  pc.ontrack = e => {
    const t = tiles[peerId]; if (!t) return;
    t.video.srcObject = e.streams[0];
    if (e.track.kind === "video") t.el.querySelector(".avatar").style.display = "none";
  };
  pc.onicecandidate = e => {
    if (e.candidate) publish(`${NS}/inbox/${peerId}`, { type: "ice", from: myId, candidate: e.candidate });
  };
  pc.onconnectionstatechange = () => {
    const t = tiles[peerId];
    if (pc.connectionState === "connected") {
      if (t) t.el.querySelector(".conn").textContent = "সংযুক্ত ✓";
      setStatus("সংযুক্ত আছেন", "ok"); updateCount();
    } else if (["failed", "disconnected"].includes(pc.connectionState)) {
      if (t) t.el.querySelector(".conn").textContent = "আবার সংযোগ হচ্ছে…";
      try { pc.restartIce(); } catch {}
      if (initiator) setTimeout(() => makeOffer(peerId), 1200);
    } else if (pc.connectionState === "closed") onPeerLeft(peerId);
  };
  if (initiator) {
    entry.dc = pc.createDataChannel("chat");
    wireDc(peerId, entry.dc);
    makeOffer(peerId);
  } else {
    pc.ondatachannel = e => { entry.dc = e.channel; wireDc(peerId, entry.dc); };
  }
  return entry;
}
function wireDc(peerId, dc){
  dc.onmessage = e => { try { handlePeerMsg(peerId, JSON.parse(e.data)); } catch {} };
  dc.onopen = () => sendState();
}
async function makeOffer(peerId){
  const entry = peers.get(peerId); if (!entry || entry.makingOffer) return;
  try {
    entry.makingOffer = true;
    const offer = await entry.pc.createOffer();
    await entry.pc.setLocalDescription(offer);
    publish(`${NS}/inbox/${peerId}`, { type: "offer", from: myId, name: myName(), hue: myHue, sdp: entry.pc.localDescription });
  } catch {} finally { entry.makingOffer = false; }
}
async function onInbox(msg){
  const fromId = msg.from;
  if (msg.type === "match") { // duo: সঙ্গী পাওয়া গেছে, সে offer পাঠাবে
    if (!searching || partnerId) return;
    partnerId = fromId; searching = false; stopPresence();
    setStatus(msg.name + " এর সাথে ম্যাচ হয়েছে 🎉", "ok");
    addChat(null, msg.name + " আড্ডায় যোগ দিলেন", false, true);
    toast(msg.name + " এর সাথে ম্যাচ হয়েছে 🎉");
    makeTile(fromId, { name: msg.name, hue: msg.hue });
    $("btnNext")?.classList.remove("hidden"); updateCount();
  } else if (msg.type === "offer") {
    if (MODE === "duo") {
      if (partnerId && partnerId !== fromId) return;
      if (!partnerId) { partnerId = fromId; searching = false; stopPresence(); }
    } else if (peers.size >= MAX_PEOPLE - 1 && !peers.has(fromId)) return;
    const entry = createPeer(fromId, { name: msg.name, hue: msg.hue }, false);
    try {
      await entry.pc.setRemoteDescription(msg.sdp);
      for (const c of entry.pendingIce) { try { await entry.pc.addIceCandidate(c); } catch {} }
      entry.pendingIce = [];
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      publish(`${NS}/inbox/${fromId}`, { type: "answer", from: myId, sdp: entry.pc.localDescription });
      setStatus("সংযোগ তৈরি হচ্ছে…");
    } catch {}
  } else if (msg.type === "answer") {
    const entry = peers.get(fromId); if (!entry) return;
    try {
      await entry.pc.setRemoteDescription(msg.sdp);
      for (const c of entry.pendingIce) { try { await entry.pc.addIceCandidate(c); } catch {} }
      entry.pendingIce = [];
    } catch {}
  } else if (msg.type === "ice") {
    const entry = peers.get(fromId);
    if (!entry) return;
    if (entry.pc.remoteDescription) { try { await entry.pc.addIceCandidate(msg.candidate); } catch {} }
    else entry.pendingIce.push(msg.candidate);
  } else if (["chat", "state", "bye"].includes(msg.type)) {
    handlePeerMsg(fromId, msg);
  }
}
function closePeer(peerId){
  const entry = peers.get(peerId);
  if (entry) { try { entry.dc?.close(); } catch {} try { entry.pc.close(); } catch {} peers.delete(peerId); }
  removeTile(peerId);
}
function onPeerLeft(peerId){
  const wasPartner = partnerId === peerId;
  const name = tiles[peerId]?.name;
  closePeer(peerId);
  if (wasPartner) {
    partnerId = null;
    addChat(null, "সঙ্গী আড্ডা ছেড়ে গেছেন। নতুন সঙ্গী খোঁজা হচ্ছে…", false, true);
    if (inCall && !leaving && MODE === "duo") startSearching();
  } else if (name && MODE !== "duo") {
    addChat(null, name + " আড্ডা ছেড়ে গেছেন", false, true);
  }
  updateCount();
}

/* ---------- DUO ম্যাচমেকিং ---------- */
function startSearching(){
  searching = true; partnerId = null; waitSince = Date.now(); candidates.clear();
  setStatus("সঙ্গী খোঁজা হচ্ছে…");
  buildWaiting(); updateCount();
  mqttClient?.subscribe(`${NS}/lobby`);
  stopPresence();
  const announce = () => publish(`${NS}/lobby`,
    { type: "waiting", from: myId, name: myName(), hue: myHue, interests: [...interests], at: waitSince });
  announce();
  presenceTimer = setInterval(() => { announce(); pruneAndMatch(); }, 3000);
}
function stopPresence(){ clearInterval(presenceTimer); presenceTimer = null; }
function onLobby(msg){
  if (MODE !== "duo" || !searching || msg.type !== "waiting") return;
  candidates.set(msg.from, { ...msg, seen: Date.now() });
  pruneAndMatch();
}
function pruneAndMatch(){
  if (!searching || partnerId) return;
  const now = Date.now();
  for (const [id, c] of candidates) if (now - c.seen > 9000) candidates.delete(id);
  if (!candidates.size) return;
  const list = [...candidates.values()].sort((a, b) => a.at - b.at || a.from.localeCompare(b.from));
  const compatible = c => !interests.size || !c.interests?.length ||
    c.interests.some(i => interests.has(i)) || now - waitSince > 8000;
  const partner = list.find(compatible);
  if (!partner) return;
  // দুজন একসাথে শুরু না করে: যিনি আগে থেকে অপেক্ষা করছেন তিনিই ম্যাচ শুরু করবেন,
  // তবে ৬ সেকেন্ডের বেশি অপেক্ষা হলে যেকোনো জন শুরু করতে পারবেন (আটকে না থাকার জন্য)
  const iAmOlder = waitSince < partner.at || (waitSince === partner.at && myId < partner.from);
  if (!iAmOlder && now - waitSince < 6000) return;
  partnerId = partner.from; searching = false; stopPresence();
  mqttClient?.unsubscribe(`${NS}/lobby`);
  publish(`${NS}/inbox/${partner.from}`, { type: "match", from: myId, name: myName(), hue: myHue });
  setStatus(partner.name + " এর সাথে ম্যাচ হয়েছে 🎉", "ok");
  addChat(null, partner.name + " আড্ডায় যোগ দিলেন", false, true);
  toast(partner.name + " এর সাথে ম্যাচ হয়েছে 🎉");
  $("btnNext")?.classList.remove("hidden");
  createPeer(partner.from, { name: partner.name, hue: partner.hue }, true);
  updateCount();
}
$("btnNext")?.addEventListener("click", () => {
  if (partnerId) { publish(`${NS}/inbox/${partnerId}`, { type: "bye", from: myId }); closePeer(partnerId); partnerId = null; }
  addChat(null, "পরের জনের জন্য খোঁজা হচ্ছে…", false, true);
  startSearching();
});

/* ---------- গ্রুপ / বন্ধুদের রুম ---------- */
function joinRoom(key){
  roomKey = key;
  setStatus("রুমে সংযোগ হচ্ছে…");
  mqttClient?.subscribe(`${NS}/room/${key}`);
  stopPresence();
  const announce = () => publish(`${NS}/room/${key}`,
    { type: "presence", from: myId, name: myName(), hue: myHue });
  announce();
  presenceTimer = setInterval(announce, 4000);
  setTimeout(() => { if (inCall && Object.keys(tiles).length <= 1) setStatus("বন্ধুদের অপেক্ষায় আছেন", "ok"); }, 2500);
}
function onRoom(msg){
  if (msg.relay) { handlePeerMsg(msg.from, msg); return; }
  if (msg.type === "presence") {
    if (peers.has(msg.from)) return;
    if (Object.keys(tiles).length >= MAX_PEOPLE) return; // সর্বোচ্চ ৮ জন
    makeTile(msg.from, { name: msg.name, hue: msg.hue });
    addChat(null, msg.name + " আড্ডায় যোগ দিলেন", false, true);
    // ছোট আইডি যার, তিনিই offer পাঠাবেন — দুই দিক থেকে offer যাবে না
    if (myId < msg.from) createPeer(msg.from, { name: msg.name, hue: msg.hue }, true);
    updateCount();
  } else if (msg.type === "leave") {
    onPeerLeft(msg.from);
  }
}

/* ---------- ফ্লো ---------- */
function buildWaiting(){
  $("waitingTile")?.remove();
  const el = document.createElement("div");
  el.className = "waiting"; el.id = "waitingTile";
  el.innerHTML = `<div><div class="radar">🔍</div>
    <h3>${MODE === "duo" ? "সঙ্গী খোঁজা হচ্ছে…" : "বন্ধুদের অপেক্ষায়…"}</h3>
    <p style="color:var(--muted);margin-top:.45rem;line-height:1.7">${MODE === "duo"
      ? "আরেকজন খুঁজলেই অটোমেটিক ম্যাচ হয়ে যাবে। একই বিষয়ের মানুষ আগে পাবেন।"
      : "একই বিষয়/কোড দিয়ে বন্ধুরা ঢুকলেই এখানে দেখা যাবে। সর্বোচ্চ ৮ জন।"}</p></div>`;
  $("grid")?.appendChild(el);
  updateCount();
}
async function startCall(){
  localStorage.setItem("adda-name", myName());
  await ensureMedia();
  leaving = false; inCall = true; partnerId = null;
  showScreen("call");
  $("grid").innerHTML = ""; tiles = {}; peers.clear();
  if ($("chatLog")) $("chatLog").innerHTML = "";
  makeTile("me", { name: myName(), hue: myHue }, true);
  buildWaiting(); startTimer();
  addChat(null, "আড্ডায় স্বাগতম! ভদ্রভাবে কথা বলুন।", false, true);
  setStatus("সার্ভারের সাথে সংযোগ হচ্ছে…");
  const ok = await connectMqtt();
  if (!ok) { setStatus("সার্ভারের সাথে সংযোগ হয়নি — ইন্টারনেট দেখে আবার চেষ্টা করুন।", "err"); return; }
  if (MODE === "duo") startSearching();
  else if (MODE === "group") joinRoom("topic-" + ([...interests][0] || "adda").replace(/\s+/g, "-").toLowerCase());
  else joinRoom("code-" + (($("codeInput")?.value || "").trim().toLowerCase() || "bondhu"));
}
function leaveCall(){
  if (!inCall && !mqttClient) return;
  leaving = true; inCall = false; searching = false;
  stopTimer(); stopPresence();
  if (partnerId) publish(`${NS}/inbox/${partnerId}`, { type: "bye", from: myId });
  if (roomKey) publish(`${NS}/room/${roomKey}`, { type: "leave", from: myId });
  [...peers.keys()].forEach(closePeer);
  partnerId = null; roomKey = ""; tiles = {};
  try { mqttClient?.end(true); } catch {} mqttClient = null;
  if ($("grid")) $("grid").innerHTML = "";
}
$("joinBtn")?.addEventListener("click", startCall);
$("btnLeave")?.addEventListener("click", () => { leaveCall(); showScreen("preview"); toast("আড্ডা ছেড়ে এসেছেন।"); });
addEventListener("beforeunload", () => {
  if (partnerId) publish(`${NS}/inbox/${partnerId}`, { type: "bye", from: myId });
  if (roomKey) publish(`${NS}/room/${roomKey}`, { type: "leave", from: myId });
});
if (MODE !== "home") { ensureMedia().then(syncMediaUI); }
