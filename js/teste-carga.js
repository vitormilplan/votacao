// Teste de carga: simula N participantes reais, cada um com login anônimo e conexão próprios.
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase, ref, onValue, get, set, update, push, serverTimestamp, onDisconnect, goOffline,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { getAuth, initializeAuth, inMemoryPersistence, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
$("room").value = (params.get("c") || "").replace(/\D/g, "");
if (params.get("n")) $("count").value = params.get("n");

const REACTS = ["like", "clap", "heart", "wow", "laugh", "q"];
const WORDS = ["Segurança", "Prevenção", "EPI", "Cuidado", "Atenção", "Equipe", "Vida", "Responsabilidade", "Saúde", "Foco", "Disciplina", "Respeito", "Comprometimento"];
const TEXTS = ["Mais treinamentos práticos na obra", "Reforçar o DDS diário", "Melhorar a sinalização das áreas de risco", "Mais pausas programadas",
  "Revisar os EPIs com a equipe", "Ouvir mais quem está na frente de serviço", "Campanhas de saúde mais frequentes", "Integração melhor dos terceiros"];
const QUESTIONS = ["Teremos treinamento de altura em 2027?", "Quando chegam os novos EPIs?", "Como reportar um quase-acidente?", "Vai ter campanha de vacinação?"];

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const toArray = (v) => (v == null ? [] : Array.isArray(v) ? v.filter((x) => x != null) : Object.values(v));

let code = "", bots = [], running = false, runId = "";
const stats = { joined: 0, answers: 0, reacts: 0, errors: 0, latSum: 0, latN: 0 };

function log(msg) {
  const el = $("log");
  const t = new Date().toLocaleTimeString("pt-BR");
  el.textContent += `[${t}] ${msg}\n`;
  el.scrollTop = el.scrollHeight;
}

let uiQueued = false;
function ui() {
  if (uiQueued) return;
  uiQueued = true;
  requestAnimationFrame(() => {
    uiQueued = false;
    $("kOn").textContent = bots.filter((b) => b.connected).length;
    $("kJoin").textContent = stats.joined;
    $("kAns").textContent = stats.answers;
    $("kReact").textContent = stats.reacts;
    $("kErr").textContent = stats.errors;
    $("kErrBox").classList.toggle("bad", stats.errors > 0);
    $("kLat").textContent = stats.latN ? `${Math.round(stats.latSum / stats.latN)} ms` : "–";
    bots.forEach((b) => { if (b.el) b.el.className = `bot ${b.error ? "err" : b.lastOk ? "ans" : b.connected ? "on" : ""}`; });
  });
}

/** Mede quanto tempo o Firebase leva para confirmar a gravação. */
async function timed(promise) {
  const t0 = performance.now();
  await promise;
  stats.latSum += performance.now() - t0;
  stats.latN++;
}

class Bot {
  constructor(i) {
    this.i = i;
    this.name = `Teste ${String(i).padStart(2, "0")}`;
    this.done = new Set();
    this.cache = {};
    this.st = {};
    this.off = 0;
    this.el = document.createElement("div");
    this.el.className = "bot";
    this.el.textContent = String(i).padStart(2, "0");
    this.el.title = this.name;
    $("grid").appendChild(this.el);
  }
  R(p) { return ref(this.db, p); }
  fail(where, e) {
    stats.errors++;
    this.error = true;
    log(`❌ ${this.name} · ${where}: ${e?.code || e?.message || e}`);
    ui();
  }
  async start() {
    try {
      this.app = initializeApp(firebaseConfig, `bot-${runId}-${this.i}`);
      this.auth = initializeAuth(this.app, { persistence: inMemoryPersistence });
      this.db = getDatabase(this.app);
      this.uid = (await signInAnonymously(this.auth)).user.uid;
      const locais = (await get(this.R(`rooms/${code}/locais`))).val() || {};
      const ids = Object.keys(locais);
      const data = { n: this.name, on: true, t: serverTimestamp() };
      if (ids.length) data.l = ids[this.i % ids.length];
      this.pref = this.R(`rooms/${code}/participants/${this.uid}`);
      await timed(set(this.pref, data));
      stats.joined++;
      onValue(this.R(".info/connected"), (s) => {
        this.connected = s.val() === true;
        if (this.connected) onDisconnect(this.pref).update({ on: false }).then(() => update(this.pref, { on: true })).catch((e) => this.fail("presença", e));
        ui();
      });
      onValue(this.R(".info/serverTimeOffset"), (s) => { this.off = s.val() || 0; });
      onValue(this.R(`rooms/${code}/state`), (s) => { this.st = s.val() || {}; this.consider(); });
      ui();
    } catch (e) { this.fail("entrada", e); }
  }
  async question(qid) {
    if (!this.cache[qid]) this.cache[qid] = get(this.R(`rooms/${code}/questions/${qid}`)).then((s) => s.val());
    return this.cache[qid];
  }
  async consider() {
    const st = this.st;
    if (!running || st.view !== "question" || !st.qid || !st.open) return;
    const q = await this.question(st.qid);
    if (!q || q.type === "slide" || q.type === "result") return;
    const key = `${st.qid}|${st.startedAt ?? ""}`;
    if (this.done.has(key) || this.pending === key) return;
    this.pending = key;
    // tempo de "pensar", como uma pessoa lendo a pergunta
    let delay = rnd(1500, 9000);
    const timed = q.type === "quiz" || ((q.type === "choice" || q.type === "classify") && Number(q.time) > 0);
    if (timed && st.startedAt) {
      const left = Number(st.startedAt) + (Number(q.time) || 20) * 1000 - (Date.now() + this.off);
      if (left < 2500) { this.pending = null; return; }
      delay = rnd(800, Math.min(9000, left - 1500));
    }
    setTimeout(() => this.answer(q, st.qid, key), delay);
  }
  async answer(q, qid, key) {
    this.pending = null;
    if (!running || this.st.qid !== qid || !this.st.open || this.done.has(key)) return;
    try {
      if (q.type === "qa") {
        const items = (await get(this.R(`rooms/${code}/qa/${qid}`))).val() || {};
        if (Math.random() < 0.25) await timed(push(this.R(`rooms/${code}/qa/${qid}`), { text: `${pick(QUESTIONS)} (${this.name})`, uid: this.uid, t: serverTimestamp() }));
        const ids = Object.keys(items);
        if (ids.length && Math.random() < 0.7) await timed(set(this.R(`rooms/${code}/qa/${qid}/${pick(ids)}/votes/${this.uid}`), true));
      } else {
        const payload = { t: serverTimestamp(), n: this.name };
        if (q.type === "classify") {
          const cats = toArray((await get(this.R(`rooms/${code}/seqs/${q.seq}/options`))).val()).length || 3;
          toArray(q.items).slice(0, 3).forEach((_, k) => { payload[k === 0 ? "v" : "v" + k] = q.abstain && Math.random() < 0.1 ? -1 : Math.floor(Math.random() * cats); });
        } else if (q.type === "choice") {
          const subs = [{ options: toArray(q.options), multi: !!q.multi }, ...toArray(q.extra).map((x) => ({ options: toArray(x.options), multi: !!x.multi }))].slice(0, 3);
          subs.forEach((s, k) => {
            const n = s.options.length;
            let v = Math.floor(Math.random() * n);
            if (s.multi) {
              const set2 = new Set([v]);
              if (n > 1 && Math.random() < 0.5) set2.add(Math.floor(Math.random() * n));
              v = [...set2].sort((a, b) => a - b);
            }
            payload[k === 0 ? "v" : "v" + k] = v;
          });
        } else if (q.type === "quiz") payload.v = Math.floor(Math.random() * toArray(q.options).length);
        else if (q.type === "scale") { const max = Number(q.max) || 5; payload.v = Math.max(1, Math.min(max, Math.round(rnd(max * 0.45, max + 0.4)))); }
        else if (q.type === "wordcloud") {
          const n = Math.max(1, Math.ceil(Math.random() * (Number(q.maxWords) || 3)));
          payload.v = [...new Set(Array.from({ length: n }, () => pick(WORDS)))];
        } else if (q.type === "open") payload.v = pick(TEXTS);
        await timed(set(this.R(`rooms/${code}/responses/${qid}/${this.uid}`), payload));
      }
      this.done.add(key);
      stats.answers++;
      this.lastOk = true;
      ui();
      if (Math.random() < 0.4 && this.st.reactions !== false) setTimeout(() => this.react(), rnd(500, 4000));
    } catch (e) {
      if (/PERMISSION_DENIED/i.test(e?.code || e?.message || "") && !this.st.open) return; // votação fechou no meio do caminho: normal
      this.fail(`resposta (${q.type})`, e);
    }
  }
  async react() {
    if (!running || Date.now() - (this.lastReact || 0) < 2000) return;
    this.lastReact = Date.now();
    const where = this.st.view === "question" && this.st.qid ? this.st.qid : this.st.view || "lobby";
    try {
      await timed(push(this.R(`rooms/${code}/reactions`), { e: pick(REACTS), t: serverTimestamp(), q: String(where).slice(0, 40) }));
      stats.reacts++;
      ui();
    } catch (e) { this.fail("reação", e); }
  }
  async stop() {
    try { if (this.db) goOffline(this.db); if (this.app) await deleteApp(this.app); } catch (e) { /* ignora */ }
    this.connected = false;
  }
}

$("start").onclick = async () => {
  code = $("room").value.replace(/\D/g, "");
  const n = Math.min(90, Math.max(1, Number($("count").value) || 60));
  const ramp = Math.max(0, Number($("ramp").value) || 0) * 1000;
  if (!code) return alert("Informe o código da sala.");
  if (firebaseConfig.apiKey.startsWith("COLE")) return alert("Configure js/firebase-config.js primeiro.");
  $("start").disabled = true;
  $("stop").disabled = false;
  running = true;
  runId = Date.now().toString(36);
  Object.assign(stats, { joined: 0, answers: 0, reacts: 0, errors: 0, latSum: 0, latN: 0 });
  $("grid").innerHTML = "";
  bots = Array.from({ length: n }, (_, k) => new Bot(k + 1));
  log(`▶ Iniciando ${n} participantes na sala ${code} (entrada espalhada em ${ramp / 1000}s)…`);
  await Promise.all(bots.map((b, k) => new Promise((res) => setTimeout(() => b.start().then(res), (ramp * k) / n))));
  log(`✅ ${stats.joined} de ${n} entraram. Agora apresente normalmente na outra aba.`);
};

$("stop").onclick = async () => {
  running = false;
  $("stop").disabled = true;
  await Promise.all(bots.map((b) => b.stop()));
  $("start").disabled = false;
  log("⏹ Todos desconectados (os dados continuam na sala até você apagar).");
  ui();
};

// Limpeza: usa o login deste navegador. Só funciona no navegador que criou a sala.
$("clean").onclick = async () => {
  const c = $("room").value.replace(/\D/g, "");
  if (!c) return alert("Informe o código da sala.");
  if (!confirm(`Apagar da sala ${c} todos os participantes "Teste NN", as respostas e perguntas deles, e todas as reações registradas?`)) return;
  try {
    const app = initializeApp(firebaseConfig);
    const auth = getAuth(app);
    await auth.authStateReady();
    const db = getDatabase(app);
    const me = auth.currentUser;
    const owner = (await get(ref(db, `rooms/${c}/owner`))).val();
    if (!me || me.uid !== owner) return log("⚠️ Para apagar, abra esta página no MESMO navegador em que a sala foi criada (o do apresentador).");
    const room = (await get(ref(db, `rooms/${c}`))).val() || {};
    const botUids = new Set(Object.entries(room.participants || {}).filter(([, p]) => /^Teste \d+$/.test(p.n || "")).map(([u]) => u));
    const upd = {};
    botUids.forEach((u) => { upd[`participants/${u}`] = null; });
    for (const [qid, byUid] of Object.entries(room.responses || {})) for (const u of Object.keys(byUid)) if (botUids.has(u)) upd[`responses/${qid}/${u}`] = null;
    for (const [qid, items] of Object.entries(room.qa || {})) for (const [id, it] of Object.entries(items)) {
      if (botUids.has(it.uid)) upd[`qa/${qid}/${id}`] = null;
      else for (const u of Object.keys(it.votes || {})) if (botUids.has(u)) upd[`qa/${qid}/${id}/votes/${u}`] = null;
    }
    upd.reactions = null;
    await update(ref(db, `rooms/${c}`), upd);
    log(`🧹 Apagados ${botUids.size} participantes de teste e os dados deles.`);
  } catch (e) {
    log(`❌ Erro ao apagar: ${e?.code || e?.message || e}`);
  }
};
