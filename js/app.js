"use strict";
/* ভাই ব্রাদার v4 — ম্যাচমেকিং MQTT দিয়ে, ভিডিও/অডিও কল Jitsi সার্ভার দিয়ে।
   সরাসরি P2P সংযোগ মোবাইল নেটওয়ার্কে আটকে যাচ্ছিল বলে সার্ভার-ভিত্তিক কল। */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const bn = n => String(n).replace(/\d/g, d => "০১২৩৪৫৬৭৮৯"[d]);
const uid = () => "u" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
function toast(msg){ const t = $("toast"); if (!t) return; t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add("hidden"), 3400); }
const MODE = document.body.dataset.mode || "home";
const BROKERS = ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt", "wss://test.mosquitto.org:8081/mqtt"];
const NS = "bhaibrother/chat-v1";
const JITSI_DOMAINS = ["jitsi.riot.im", "meet.opensuse.org", "jitsi.member.fsf.org", "meet.systemli.org"];

const DEFAULT_INTERESTS = ["আড্ডা","ক্রিকেট","ফুটবল","সিনেমা","গান","বই","ভ্রমণ","রান্না","গেমিং","পড়াশোনা","চাকরি","প্রযুক্তি","কবিতা"];
let interests = new Set(JSON.parse(localStorage.getItem("adda-interests") || "[]"));
let custom = JSON.parse(localStorage.getItem("adda-custom") || "[]");
const myName = () => (($("nameInput")?.value || localStorage.getItem("adda-name") || "").trim() || "অজানা ভাই").slice(0, 24);
const myHue = Math.floor(Math.random() * 360);
function renderInterests(){
  const box = $("interestChips"); if (!box) return;
  const all = [...new Set([...DEFAULT_INTERESTS, ...custom])];
  box.innerHTML = all.map(i => `<button type="button" class="${interests.has(i) ? "active" : ""}" data-i="${esc(i)}">${esc(i)}</button>`).join("");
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
  $("addInterestBtn")?.addEventListener("click", addCustom);
  $("customInterest")?.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); addCustom(); } });
}
if ($("nameInput")) $("nameInput").value = localStorage.getItem("adda-name") || "";
document.querySelectorAll("[data-save-name]").forEach(a => a.addEventListener("click", () => localStorage.setItem("adda-name", myName())));

$("backBtn")?.addEventListener("click", () => {
  if (inCall) { leaveCall(); showScreen("preview"); }
  else if (history.length > 1) history.back();
  else location.href = "index.html";
});
function showScreen(name){
  ["preview", "call"].forEach(s => $("screen-" + s)?.classList.toggle("hidden", s !== name));
  scrollTo({ top: 0, behavior: "smooth" });
}

let localStream = null, audioOnly = false;
async function ensureMedia(){
  // ভিডিও/অডিও বাদ — ক্যামেরা-মাইক একদমই নেওয়া হবে না
  const av = $("avatarPreview");
  if (av) av.textContent = [...myName()][0] || "ভ";
  return null;
}
function stopPreview(){
  localStream?.getTracks().forEach(t => t.stop()); localStream = null;
  if ($("previewVideo")) $("previewVideo").srcObject = null;
}
$("nameInput")?.addEventListener("input", () => ensureMedia());

const myId = uid();
let mqttClient = null, inCall = false, leaving = false, searching = false;
let partnerId = null, roomKey = "", presenceTimer = null, waitSince = 0;
let candidates = new Map(), jitsiApi = null, roomMembers = new Map();
let timerInt = null, startedAt = 0;
function setStatus(text, kind){
  if ($("statusText")) $("statusText").textContent = text;
  if ($("statusDot")) $("statusDot").className = "dot" + (kind === "ok" ? " ok" : kind === "err" ? " err" : "");
}
function updateCount(){
  if ($("peopleCount")) $("peopleCount").textContent = inCall ? bn(roomMembers.size + 1) + " জন আছেন" : "";
}
function startTimer(){
  stopTimer(); startedAt = Date.now();
  timerInt = setInterval(() => {
    const s = Math.floor((Date.now() - startedAt) / 1000);
    if ($("timer")) $("timer").textContent = "⏱️ " + bn(String(Math.floor(s / 60)).padStart(2, "0")) + ":" + bn(String(s % 60).padStart(2, "0"));
  }, 1000);
}
function stopTimer(){ clearInterval(timerInt); if ($("timer")) $("timer").textContent = ""; }

let msgSeq = 0;
function addChat(name, text, me, sys, fx, msgId){
  const log = $("chatLog"); if (!log) return;
  const el = document.createElement("div");
  el.className = "msg" + (me ? " me" : "") + (sys ? " sys" : "") + (fx ? " fx-" + fx : "");
  el.dataset.msgId = msgId || ("m" + (++msgSeq));
  el.innerHTML = sys ? esc(text) : `<b>${esc(me ? "আপনি" : name)}</b>${esc(text)}`;
  if (!sys) {
    el.title = "ডাবল ক্লিক/লং প্রেসে রিঅ্যাকশন";
    el.addEventListener("dblclick", () => reactTo(el));
    let pressTimer;
    el.addEventListener("touchstart", () => pressTimer = setTimeout(() => reactTo(el), 550), { passive: true });
    el.addEventListener("touchend", () => clearTimeout(pressTimer));
  }
  log.appendChild(el); log.scrollTop = log.scrollHeight;
  if (fx === "confetti") launchConfetti();
  if (fx === "love") launchHearts();
  return el;
}
function reactTo(el){
  const emojis = ["❤️","😂","🔥","👍","😮","😢"];
  const pick = emojis[Math.floor(Math.random() * emojis.length)];
  applyReaction(el.dataset.msgId, pick);
  if (roomKey) publish(`${NS}/room/${roomKey}`, { type: "reaction", from: myId, msgId: el.dataset.msgId, emoji: pick });
}
function applyReaction(msgId, emoji){
  const el = document.querySelector(`[data-msg-id="${msgId}"]`);
  if (!el) return;
  let r = el.querySelector(".reactions");
  if (!r) { r = document.createElement("span"); r.className = "reactions"; el.appendChild(r); }
  r.textContent = (r.textContent || "") + emoji;
}
function launchConfetti(){
  const pieces = ["🎉","🎊","⭐","💫","🌈","✨"];
  for (let i = 0; i < 36; i++) {
    const el = document.createElement("span");
    el.className = "confetti-piece";
    el.textContent = pieces[Math.floor(Math.random() * pieces.length)];
    el.style.left = Math.random() * 100 + "vw";
    el.style.animationDuration = (2.2 + Math.random() * 2) + "s";
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4600);
  }
}
function launchHearts(){
  for (let i = 0; i < 14; i++) {
    const el = document.createElement("span");
    el.className = "float-heart";
    el.textContent = ["❤️","💖","💕","🫶"][Math.floor(Math.random() * 4)];
    el.style.left = (8 + Math.random() * 84) + "vw";
    el.style.bottom = "12vh";
    el.style.fontSize = (1.1 + Math.random() * 1.3) + "rem";
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }
}
$("chatForm")?.addEventListener("submit", e => {
  e.preventDefault();
  const text = $("chatInput").value.trim().slice(0, 500); if (!text) return;
  $("chatInput").value = "";
  const msgId = myId + "-" + Date.now();
  addChat(myName(), text, true, false, currentFx, msgId);
  if (roomKey) publish(`${NS}/room/${roomKey}`, { type: "chat", from: myId, name: myName(), text, fx: currentFx, msgId });
});

function addImage(name, dataUrl, me){
  const log = $("chatLog"); if (!log) return;
  const el = document.createElement("div");
  el.className = "msg" + (me ? " me" : "");
  el.innerHTML = `<b>${esc(me ? "আপনি" : name)}</b><img src="${dataUrl}" alt="ছবি" style="max-width:100%;border-radius:14px;display:block;margin-top:.3rem;cursor:pointer">`;
  el.querySelector("img").onclick = () => window.open(dataUrl, "_blank");
  log.appendChild(el); log.scrollTop = log.scrollHeight;
}
let typingTimer = null;
function showTyping(name){
  const t = $("typingText"); if (!t) return;
  t.textContent = name + " লিখছেন…";
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => t.textContent = "", 2500);
}
$("chatInput")?.addEventListener("input", () => {
  if (roomKey) publish(`${NS}/room/${roomKey}`, { type: "typing", from: myId, name: myName() });
});
$("imgBtn")?.addEventListener("click", () => $("imgInput")?.click());
$("imgInput")?.addEventListener("change", async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  if (!roomKey) { toast("আগে আড্ডায় ঢুকুন"); return; }
  toast("ছবি পাঠানো হচ্ছে…");
  const dataUrl = await compressImage(file);
  if (!dataUrl) { toast("ছবিটা পড়া যায়নি"); return; }
  addImage(myName(), dataUrl, true);
  publish(`${NS}/room/${roomKey}`, { type: "image", from: myId, name: myName(), data: dataUrl });
});
function compressImage(file){
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const max = 900;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL("image/jpeg", 0.72));
    };
    img.onerror = () => resolve(null);
    img.src = URL.createObjectURL(file);
  });
}
function publish(topic, obj){ try { mqttClient?.publish(topic, JSON.stringify(obj), { qos: 0 }); } catch {} }
function connectMqtt(){
  return new Promise(resolve => {
    let idx = 0, done = false;
    const attempt = () => {
      if (done) return;
      const client = mqtt.connect(BROKERS[idx % BROKERS.length], {
        clientId: "bb-" + myId, clean: true, connectTimeout: 8000, reconnectPeriod: 3000 });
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
function onInbox(msg){
  if (msg.type === "match") {
    if (!searching || partnerId) return;
    partnerId = msg.from; searching = false; stopPresence();
    mqttClient?.unsubscribe(`${NS}/lobby`);
    onMatched(msg.name, msg.room);
  } else if (msg.type === "bye" && msg.from === partnerId) onPartnerLeft();
}
function onRoom(msg){
  if (msg.type === "presence") {
    const isNew = !roomMembers.has(msg.from);
    roomMembers.set(msg.from, { name: msg.name, seen: Date.now() });
    if (isNew) addChat(null, msg.name + " আড্ডায় যোগ দিলেন", false, true);
    updateCount();
  } else if (msg.type === "chat") {
    addChat(msg.name || "অজানা", String(msg.text || "").slice(0, 500), false, false, msg.fx, msg.msgId);
  } else if (msg.type === "image") {
    if (typeof msg.data === "string" && msg.data.startsWith("data:image/")) addImage(msg.name || "অজানা", msg.data, false);
  } else if (msg.type === "reaction") {
    applyReaction(msg.msgId, msg.emoji);
  } else if (msg.type === "typing") {
    showTyping(msg.name);
  } else if (msg.type === "leave") {
    const m = roomMembers.get(msg.from);
    roomMembers.delete(msg.from);
    if (m) addChat(null, m.name + " আড্ডা ছেড়ে গেছেন", false, true);
    updateCount();
    if (MODE === "duo" && msg.from === partnerId) onPartnerLeft();
  }
}
function announcePresence(){
  if (roomKey) publish(`${NS}/room/${roomKey}`, { type: "presence", from: myId, name: myName() });
  const now = Date.now();
  for (const [id, m] of roomMembers) if (now - m.seen > 12000) roomMembers.delete(id);
  updateCount();
}

function startJitsi(roomName){
  // কল বাদ — শুধু চ্যাট। রুমে ঢুকলেই চ্যাট চালু।
  stopPreview();
  $("waitingBox")?.classList.add("hidden");
  $("chatBox")?.classList.remove("hidden");
  setStatus("সংযুক্ত আছেন — চ্যাট করুন 💬", "ok");
  $("chatInput")?.focus();
}
function stopJitsi(){
  $("chatBox")?.classList.add("hidden");
  $("waitingBox")?.classList.remove("hidden");
}
function startSearching(){
  searching = true; partnerId = null; waitSince = Date.now(); candidates.clear();
  setStatus("সঙ্গী খোঁজা হচ্ছে…");
  stopJitsi(); updateCount();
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
  const iAmOlder = waitSince < partner.at || (waitSince === partner.at && myId < partner.from);
  if (!iAmOlder && now - waitSince < 6000) return;
  partnerId = partner.from; searching = false; stopPresence();
  mqttClient?.unsubscribe(`${NS}/lobby`);
  const room = "BhaiBrotherDuo" + [myId, partner.from].sort().join("").replace(/[^a-z0-9]/gi, "").slice(0, 24);
  publish(`${NS}/inbox/${partner.from}`, { type: "match", from: myId, name: myName(), room });
  onMatched(partner.name, room);
}
function onMatched(partnerName, room){
  setStatus(partnerName + " এর সাথে ম্যাচ হয়েছে — কল সংযোগ হচ্ছে…", "ok");
  addChat(null, partnerName + " এর সাথে ম্যাচ হয়েছে 🎉", false, true);
  toast(partnerName + " এর সাথে ম্যাচ হয়েছে 🎉");
  $("btnNext")?.classList.remove("hidden");
  joinRoomChannel(room);
  startJitsi(room);
}
function onPartnerLeft(){
  partnerId = null;
  addChat(null, "সঙ্গী আড্ডা ছেড়ে গেছেন। নতুন সঙ্গী খোঁজা হচ্ছে…", false, true);
  leaveRoomChannel();
  if (inCall && !leaving && MODE === "duo") startSearching();
}
$("btnNext")?.addEventListener("click", () => {
  if (partnerId) publish(`${NS}/inbox/${partnerId}`, { type: "bye", from: myId });
  partnerId = null;
  addChat(null, "পরের জনের জন্য খোঁজা হচ্ছে…", false, true);
  leaveRoomChannel();
  startSearching();
});

function joinRoomChannel(key){
  roomKey = key; roomMembers.clear();
  mqttClient?.subscribe(`${NS}/room/${key}`);
  stopPresence(); announcePresence();
  presenceTimer = setInterval(announcePresence, 4000);
  updateCount();
}
function leaveRoomChannel(){
  if (roomKey) {
    publish(`${NS}/room/${roomKey}`, { type: "leave", from: myId });
    mqttClient?.unsubscribe(`${NS}/room/${roomKey}`);
  }
  roomKey = ""; roomMembers.clear(); stopPresence(); stopJitsi(); updateCount();
}

let friendsCode = "";
$("createCodeBtn")?.addEventListener("click", () => {
  friendsCode = "bb-" + Math.random().toString(36).slice(2, 8);
  if ($("createdCode")) $("createdCode").textContent = friendsCode;
  $("createdBox")?.classList.remove("hidden");
  toast("কোড তৈরি হয়েছে — বন্ধুদের পাঠিয়ে দিন ✓");
});
$("copyCodeBtn")?.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(friendsCode); toast("কোড কপি হয়েছে ✓"); }
  catch { toast("কোডটা হাতে লিখে পাঠান: " + friendsCode); }
});
$("joinCodeBtn")?.addEventListener("click", () => {
  const code = ($("joinCodeInput")?.value || "").trim().toLowerCase();
  if (!code) { toast("আগে কোডটা লিখুন"); return; }
  friendsCode = code; startCall();
});
$("createJoinBtn")?.addEventListener("click", () => {
  if (!friendsCode) { toast("আগে কোড বানান"); return; }
  startCall();
});

async function startCall(){
  localStorage.setItem("adda-name", myName());
  leaving = false; inCall = true; partnerId = null;
  showScreen("call");
  if ($("chatLog")) $("chatLog").innerHTML = "";
  roomMembers.clear(); updateCount(); startTimer();
  addChat(null, "আড্ডায় স্বাগতম! ভদ্রভাবে কথা বলুন।", false, true);
  setStatus("সার্ভারের সাথে সংযোগ হচ্ছে…");
  const ok = await connectMqtt();
  if (!ok) { setStatus("সার্ভারের সাথে সংযোগ হয়নি — ইন্টারনেট দেখে আবার চেষ্টা করুন।", "err"); return; }
  if (MODE === "duo") startSearching();
  else {
    const room = "BhaiBrotherRoom" + friendsCode.replace(/[^a-z0-9]/gi, "");
    setStatus("রুমে সংযোগ হচ্ছে… কোড: " + friendsCode);
    joinRoomChannel(room);
    startJitsi(room);
  }
}
function leaveCall(){
  if (!inCall && !mqttClient) return;
  leaving = true; inCall = false; searching = false;
  stopTimer();
  if (partnerId) publish(`${NS}/inbox/${partnerId}`, { type: "bye", from: myId });
  leaveRoomChannel();
  partnerId = null;
  try { mqttClient?.end(true); } catch {} mqttClient = null;
  ensureMedia();
}
$("joinBtn")?.addEventListener("click", startCall);
$("btnLeave")?.addEventListener("click", () => { leaveCall(); showScreen("preview"); toast("আড্ডা ছেড়ে এসেছেন।"); });
addEventListener("beforeunload", () => {
  if (partnerId) publish(`${NS}/inbox/${partnerId}`, { type: "bye", from: myId });
  if (roomKey) publish(`${NS}/room/${roomKey}`, { type: "leave", from: myId });
});
if (MODE !== "home") ensureMedia();

/* ---------- ইমোজি পিকার ও ইফেক্ট ---------- */
let currentFx = "";
const EMOJIS = "😀 😁 😂 🤣 😊 😍 🥰 😘 😎 🤩 🥳 😴 🤔 😏 😌 🙄 😬 🤐 😷 🤒 🥴 😵 🤯 🥺 😢 😭 😤 😡 🤬 👻 💀 👽 🤖 🎃 😺 🙈 🙉 🙊 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💖 💕 💞 🫶 👍 👎 👏 🙏 💪 ✌️ 🤞 👌 🤙 👋 🖐️ ✋ 🤚 🫡 🔥 ✨ ⭐ 🌟 💫 ⚡ 🌈 ☀️ 🌙 ☁️ ❄️ 🌧️ 🎉 🎊 🎈 🎁 🏆 ⚽ 🏏 🎮 🎵 🎧 📚 ☕ 🍵 🍔 🍕 🍗 🥭 🍌 🌹 🌸 🌻 🐱 🐶 🐦 🦋 🚀 ✈️ 🚗 🏠 💯 ✅ ❌ ❓ ❗ 💬 👀 🙌".split(" ");
(function initPicker(){
  const picker = $("emojiPicker"); if (!picker) return;
  picker.innerHTML = EMOJIS.map(e => `<button type="button">${e}</button>`).join("");
  picker.querySelectorAll("button").forEach(b => b.onclick = () => {
    const input = $("chatInput");
    input.value += b.textContent;
    input.focus();
  });
  $("emojiBtn")?.addEventListener("click", () => picker.classList.toggle("open"));
  document.querySelectorAll("#fxBar button").forEach(b => b.onclick = () => {
    currentFx = b.dataset.fx;
    document.querySelectorAll("#fxBar button").forEach(x => x.classList.toggle("active", x === b));
    if (currentFx) toast("ইফেক্ট চালু: " + b.textContent.trim());
  });
})();
/* ---------- অ্যানিমেটেড ফেভিকন ---------- */
(function animatedFavicon(){
  const frames = ["💬","🫶","🔥","❤️","🎉","😊"];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  let link = document.querySelector("link[rel~='icon']");
  if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
  let i = 0;
  setInterval(() => {
    ctx.clearRect(0, 0, 64, 64);
    const g = ctx.createLinearGradient(0, 0, 64, 64);
    g.addColorStop(0, "#0d9488"); g.addColorStop(.55, "#0284c7"); g.addColorStop(1, "#7c3aed");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.roundRect(2, 2, 60, 60, 16); ctx.fill();
    ctx.font = "38px serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(frames[i++ % frames.length], 32, 36);
    link.href = canvas.toDataURL("image/png");
  }, 900);
})();
