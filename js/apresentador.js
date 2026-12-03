// Painel do apresentador: criar sala, montar perguntas e apresentar no telão
import { optAllowed,
  configOk, signIn, r, get, set, update, push, onValue, serverTimestamp, startClock, serverNow,
  esc, toArray, quizPoints, describeAnswer, toast, COLORS, TYPES, participantUrl, joinDisplay, CONFIG_MSG,
  subsOf, subAnswer, isTimed, REACTIONS, REACT_EMOJI, DEFAULT_CATEGORIES, CAT_COLORS, isChoiceLike, ABSTAIN_LABEL, isAbstain,
} from "./common.js";

const app = document.getElementById("app");
let user = null, code = "", room = null, mode = "home";
let selectedQid = null, draft = null, saveTimer = null;
let renderQueued = false, lastContentKey = "", timerInt = null, closingQuiz = false, idleTimer = null;
// pv = esta janela é a "visão do apresentador" (notebook); tela=1 abre só o telão (projetor)
const URLP = new URLSearchParams(location.search);
let pv = false, seenReactions = null, lastPvSideKey = "";
let pvFilter = ""; // filtro por obra na visão do apresentador ("" = todas)

const sortedLocais = () =>
  Object.entries(room?.locais || {}).map(([id, l]) => ({ id, ...l })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const localName = (id) => (id ? room?.locais?.[id]?.name || "(local removido)" : "");
const pName = (uid, fallback = "") => room?.participants?.[uid]?.n || fallback || "Sem nome";
const pLocal = (uid) => localName(room?.participants?.[uid]?.l);
/** Filtro ativo. No resumo final o filtro é compartilhado (telão e apresentador veem o mesmo);
 *  durante as perguntas, só a visão do apresentador filtra, e o telão mostra sempre todas as obras. */
function activeFilter() {
  if (room?.state?.view === "summary") return room?.state?.filter || "";
  return pv ? pvFilter : "";
}
const passes = (uid) => { const f = activeFilter(); return !f || room?.participants?.[uid]?.l === f; };
const respsOf = (qid) => Object.entries(room?.responses?.[qid] || {}).filter(([uid]) => passes(uid)).map(([, v]) => v);
const qaOf = (qid) => Object.entries(room?.qa?.[qid] || {}).filter(([, it]) => passes(it.uid));
const countFiltered = (qid, type) => (type === "qa" ? qaOf(qid).length : respsOf(qid).length);

const DEFAULTS = {
  choice:    { title: "Nova pergunta", options: ["Opção 1", "Opção 2", "Opção 3"], multi: false, live: true },
  wordcloud: { title: "Em uma palavra, como você está hoje?", maxWords: 3 },
  open:      { title: "Deixe sua mensagem" },
  scale:     { title: "De 1 a 5, quanto você concorda?", max: 5, minLabel: "Discordo", maxLabel: "Concordo" },
  quiz:      { title: "Pergunta do quiz", options: ["Resposta A", "Resposta B", "Resposta C", "Resposta D"], time: 20 },
  qa:        { title: "Mande sua pergunta para o palestrante" },
  slide:     { title: "Slide de texto" },
  classify:  { title: "Classificação", items: [{ text: "Ação 1" }, { text: "Ação 2" }, { text: "Ação 3" }], live: false },
  result:    { title: "Resultado do bloco", round: 1 },
};
const EDITABLE = ["title", "options", "multi", "time", "maxWords", "max", "minLabel", "maxLabel", "extra", "items", "live", "seq", "abstain", "confront", "note", "rtext", "allow"];

init();

async function init() {
  if (!configOk) { app.innerHTML = `<div class="wrap">${CONFIG_MSG}</div>`; return; }
  app.innerHTML = `<div class="wrap center"><div class="spinner"></div></div>`;
  try {
    user = await signIn();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="wrap"><div class="card center"><div class="big-icon">🔐</div><h2>Login anônimo desativado</h2>
      <p class="muted">No Firebase, vá em Authentication → Método de login e ative o provedor <b>Anônimo</b>.</p></div></div>`;
    return;
  }
  startClock();
  const c = (new URLSearchParams(location.search).get("c") || "").replace(/\D/g, "");
  if (c) openRoom(c);
  else showHome();
}

// ---------- Salas ----------
function myRooms() {
  try { return JSON.parse(localStorage.getItem("votaai-rooms") || "[]"); } catch { return []; }
}
function saveMyRoom(c, title) {
  const list = myRooms();
  if (list[0] && list[0].code === c && list[0].title === title) return;
  localStorage.setItem("votaai-rooms", JSON.stringify([{ code: c, title }, ...list.filter((x) => x.code !== c)].slice(0, 30)));
}

function showHome(err = "") {
  mode = "home";
  history.replaceState(null, "", location.pathname);
  const rooms = myRooms();
  app.innerHTML = `<div class="wrap">
    <div class="home-brand"><div class="brand-logos"><img class="milplan" src="img/milplan-branco.png" alt="Milplan Engenharia"><span class="sep-v"></span><img class="workshop" src="img/workshop.png" alt="Workshop SMS"></div></div>
    <header class="home-head">
      <h1>Painel do apresentador</h1>
      <p class="muted">Crie uma sala, monte as perguntas e projete. A plateia entra pelo celular, sem instalar nada.</p>
    </header>
    ${err ? `<p class="error">${esc(err)}</p>` : ""}
    <form id="newRoom" class="panel row">
      <input name="title" class="input" placeholder="Nome do evento (ex.: Encontro anual 2026)" maxlength="80" required>
      <button class="btn primary">+ Criar sala</button>
    </form>
    <h2 class="section-title">Minhas salas</h2>
    <div class="room-list">${rooms.length
      ? rooms.map((x) => `<a class="room-card" href="?c=${x.code}"><b>${esc(x.title || "Sem título")}</b><span class="code-pill">${x.code}</span></a>`).join("")
      : `<p class="muted">Nenhuma sala criada neste navegador ainda.</p>`}</div>
    <p class="muted small note">As salas ficam ligadas a este navegador. Crie e apresente sempre no mesmo computador.</p>
  </div>`;
  document.getElementById("newRoom").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true;
    try { await createRoom(e.target.title.value.trim()); }
    catch (err) { console.error(err); toast("Erro ao criar a sala. Confira as regras do banco."); btn.disabled = false; }
  };
}

async function createRoom(title) {
  for (let i = 0; i < 15; i++) {
    const c = String(Math.floor(10000 + Math.random() * 90000));
    if ((await get(r(`rooms/${c}/owner`))).exists()) continue;
    await set(r(`rooms/${c}`), { owner: user.uid, title, createdAt: serverTimestamp(), state: { view: "lobby" } });
    saveMyRoom(c, title);
    history.replaceState(null, "", `?c=${c}`);
    return openRoom(c);
  }
  throw new Error("Sem códigos livres");
}

async function openRoom(c) {
  code = c;
  let owner;
  try { owner = (await get(r(`rooms/${c}/owner`))).val(); }
  catch (e) { console.error(e); return showHome("Erro ao abrir a sala."); }
  if (!owner) return showHome(`A sala ${c} não existe.`);
  if (owner !== user.uid) return showHome(`A sala ${c} foi criada em outro navegador. Só quem criou pode editar e apresentar.`);
  pv = URLP.get("pv") === "1";
  mode = pv || URLP.get("tela") === "1" ? "present" : "edit";
  if (mode === "present") { clearInterval(timerInt); timerInt = setInterval(quizTick, 200); }
  app.innerHTML = "";
  let migrated = false;
  onValue(r(`rooms/${c}`), (s) => {
    room = s.val() || {};
    if (!migrated) { migrated = true; migrateClassify(); }
    saveMyRoom(c, room.title || "");
    queueRender();
  });
}

function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (!room) return;
    if (mode === "edit") renderEditor();
    else if (mode === "present") renderPresent();
  });
}

const sortedQs = () =>
  Object.entries(room?.questions || {}).map(([id, q]) => ({ id, ...q })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

function countResponses(qid, type) {
  return Object.keys((type === "qa" ? room.qa : room.responses)?.[qid] || {}).length;
}

// ---------- Editor ----------
function renderEditor() {
  if (!document.getElementById("editor")) buildEditor();
  renderLocais();
  renderSeqs();
  renderList();
  if (selectedQid && !room.questions?.[selectedQid]) { selectedQid = null; draft = null; renderForm(); }
  if (!selectedQid) {
    const first = sortedQs()[0];
    if (first) selectQ(first.id);
  }
}

function buildEditor() {
  app.innerHTML = `<div class="editor" id="editor">
    <header class="ed-head">
      <a class="btn ghost small" href="apresentador.html">← Salas</a>
      <img class="brand-mini" src="img/workshop-icone.png" alt="">
      <input id="roomTitle" class="title-input" maxlength="80" value="${esc(room.title || "")}" placeholder="Nome do evento">
      <span class="code-pill">Código <b>${code}</b></span>
      <div class="spacer"></div>
      <button class="btn ghost" id="copyLink">🔗 Copiar link</button>
      <button class="btn ghost" id="exportCsv">⬇ Exportar CSV</button>
      <button class="btn ghost" id="exportSeqCsv" title="Resultado dos blocos: votos, gabarito, divergência e por obra">⬇ CSV blocos</button>
      <button class="btn ghost danger" id="resetAll">↺ Zerar respostas</button>
      <button class="btn ghost" id="presentPvBtn" title="Notebook com a visão do apresentador + projetor com o telão">🖥 Duas telas</button>
      <button class="btn primary" id="presentBtn">▶ Apresentar</button>
    </header>
    <div class="ed-body">
      <aside class="ed-side">
        <div id="locBox" class="loc-box"></div>
        <div id="seqBox" class="loc-box seq-box"></div>
        <div id="qList" class="q-list"></div>
        <div class="add-box">
          <p class="muted small">Adicionar pergunta</p>
          ${Object.entries(TYPES).filter(([t]) => t !== "classify").map(([t, m]) => `<button class="add-btn" data-type="${t}"><span>${m.icon}</span> ${m.label}</button>`).join("")}
        </div>
      </aside>
      <section class="ed-main" id="qForm"></section>
    </div>
  </div>`;

  document.getElementById("roomTitle").onchange = (e) => update(r(`rooms/${code}`), { title: e.target.value.trim() });
  document.getElementById("copyLink").onclick = () =>
    navigator.clipboard.writeText(participantUrl(code)).then(() => toast("Link da plateia copiado!"));
  document.getElementById("exportCsv").onclick = exportCsv;
  document.getElementById("exportSeqCsv").onclick = exportSeqCsv;
  document.getElementById("resetAll").onclick = () => {
    if (!confirm("Apagar TODAS as respostas desta sala? As perguntas continuam.")) return;
    update(r(`rooms/${code}`), { responses: null, qa: null, runs: null, reactions: null, state: { view: "lobby" } }).then(() => toast("Respostas apagadas."));
  };
  document.getElementById("presentBtn").onclick = () => startPresent(null);
  document.getElementById("presentPvBtn").onclick = () => startPresent(null, true);

  document.querySelectorAll(".add-btn").forEach((b) => (b.onclick = () => addQuestion(b.dataset.type)));

  document.getElementById("qList").onclick = (e) => {
    const item = e.target.closest(".q-item");
    if (!item) return;
    const id = item.dataset.id;
    if (e.target.closest("[data-move]")) return moveQ(id, Number(e.target.closest("[data-move]").dataset.move));
    if (e.target.closest("[data-del]")) return deleteQ(id);
    if (e.target.closest("[data-dup]")) return duplicateQ(id);
    flushSave();
    selectQ(id);
  };
  renderForm();
}

// ----- cadastro de locais / obras (a plateia escolhe um ao entrar) -----
let lastLocKey = "";
function renderLocais() {
  const box = document.getElementById("locBox");
  if (!box) return;
  const locs = sortedLocais();
  const counts = {};
  Object.values(room.participants || {}).forEach((p) => { if (p.l) counts[p.l] = (counts[p.l] || 0) + 1; });
  const key = JSON.stringify([locs, counts, room.expected]);
  if (key === lastLocKey || document.activeElement?.matches?.("#locBox [data-loc], #expIn")) return;
  const addFocused = document.activeElement?.matches?.("#locAdd input");
  const addDraft = document.querySelector("#locAdd input")?.value || "";
  lastLocKey = key;
  box.innerHTML = `
    <div class="exp-row"><label for="expIn">👥 Público esperado</label>
      <input id="expIn" class="input small-in" type="number" min="0" max="5000" placeholder="ex.: 65" value="${Number(room.expected) || ""}"></div>
    <div class="loc-head"><b>📍 Locais / obras</b><span class="muted small">${locs.length}</span></div>
    ${locs.length ? "" : `<p class="loc-warn">Cadastre as obras: a plateia escolhe uma ao entrar (obrigatório).</p>`}
    <div class="loc-list">${locs.map((l) => `
      <div class="loc-row">
        <input class="input small-in" data-loc="${esc(l.id)}" value="${esc(l.name)}" maxlength="40">
        <span class="loc-count" title="pessoas que escolheram">👥 ${counts[l.id] || 0}</span>
        <button class="icon-btn" data-locdel="${esc(l.id)}" title="Remover">✕</button>
      </div>`).join("")}</div>
    <form class="loc-add" id="locAdd"><input class="input small-in" placeholder="Nova obra / local" maxlength="40"><button class="btn ghost small">+ Adicionar</button></form>`;
  document.getElementById("expIn").onchange = (e) => {
    const n = Math.max(0, Math.min(5000, Math.round(Number(e.target.value) || 0)));
    set(r(`rooms/${code}/expected`), n || null);
  };
  box.querySelectorAll("[data-loc]").forEach((inp) => (inp.onchange = () => {
    const v = inp.value.trim();
    if (!v) { inp.value = room.locais?.[inp.dataset.loc]?.name || ""; return; }
    update(r(`rooms/${code}/locais/${inp.dataset.loc}`), { name: v });
  }));
  box.querySelectorAll("[data-locdel]").forEach((b) => (b.onclick = () => {
    const id = b.dataset.locdel, n = counts[id] || 0;
    if (n && !confirm(`${n} ${n === 1 ? "pessoa já escolheu" : "pessoas já escolheram"} "${room.locais?.[id]?.name}". Remover mesmo assim? Elas aparecerão como "(local removido)".`)) return;
    set(r(`rooms/${code}/locais/${id}`), null);
  }));
  document.getElementById("locAdd").onsubmit = (e) => {
    e.preventDefault();
    const inp = e.target.querySelector("input");
    const v = inp.value.trim();
    if (!v) return;
    const cur = sortedLocais(); // sempre a lista atual
    if (cur.some((l) => l.name.toLowerCase() === v.toLowerCase())) return toast("Esse local já está cadastrado.");
    const order = cur.length ? Math.max(...cur.map((l) => l.order || 0)) + 1 : 1;
    set(push(r(`rooms/${code}/locais`)), { name: v, order });
    inp.value = "";
    lastLocKey = "";
  };
  const addIn = document.querySelector("#locAdd input");
  addIn.value = addDraft;
  if (addFocused) addIn.focus();
}

function renderList() {
  const el = document.getElementById("qList");
  if (!el) return;
  const qs = sortedQs();
  let lastSeq = null;
  el.innerHTML = qs.length
    ? qs.map((q, i) => {
      const sq = q.seq && room.seqs?.[q.seq] ? q.seq : null;
      const head = sq !== lastSeq ? (sq ? `<div class="seq-sep" style="--c:${seqColor(sq)}">📂 ${esc(room.seqs[sq].name)}</div>` : lastSeq ? `<div class="seq-sep none">Fora de bloco</div>` : "") : "";
      lastSeq = sq;
      return `${head}
      <div class="q-item ${q.id === selectedQid ? "active" : ""} ${sq ? "in-seq" : ""} ${q.auto ? "auto" : ""}" data-id="${q.id}" style="${sq ? `--c:${seqColor(sq)}` : ""}">
        <span class="q-num">${i + 1}</span>
        <span class="q-icon">${TYPES[q.type]?.icon || ""}</span>
        <span class="q-name">${esc(q.title || "(sem título)")}</span>
        <span class="q-count" title="respostas">${q.type === "slide" || q.type === "result" ? "" : countResponses(q.id, q.type)}</span>
        <span class="q-tools">
          <button data-move="-1" title="Subir">↑</button><button data-move="1" title="Descer">↓</button><button data-dup title="Duplicar">⧉</button><button data-del title="Excluir">🗑</button>
        </span>
      </div>`;
    }).join("")
    : `<p class="muted empty-list">Nenhuma pergunta ainda.<br>Adicione abaixo 👇</p>`;
}

function selectQ(id, data) {
  stopSlideEditing();
  selectedQid = id;
  const q = data || room.questions?.[id];
  draft = q ? JSON.parse(JSON.stringify(q)) : null;
  if (draft && (draft.type === "choice" || draft.type === "quiz")) draft.options = toArray(draft.options);
  if (draft && draft.type === "classify") draft.items = toArray(draft.items).map((it) => ({ text: it.text || "" }));
  if (draft && draft.type === "choice") draft.extra = toArray(draft.extra).map((x) => ({ title: x.title || "", options: toArray(x.options), multi: !!x.multi, confront: !!x.confront, ...(x.note ? { note: x.note } : {}), ...(x.rtext ? { rtext: x.rtext } : {}), ...(toArray(x.allow).length ? { allow: toArray(x.allow).map(Number) } : {}) }));
  renderForm();
  renderList();
}

async function addQuestion(type) {
  flushSave();
  const qs = sortedQs();
  const key = push(r(`rooms/${code}/questions`)).key;
  const data = { type, ...JSON.parse(JSON.stringify(DEFAULTS[type])) };
  const upd = {};
  // entra logo depois da pergunta selecionada (e herda a sequência dela)
  const selIdx = qs.findIndex((q) => q.id === selectedQid);
  const sel = qs[selIdx];
  if (sel?.seq && room.seqs?.[sel.seq]) data.seq = sel.seq;
  if (type === "result" && !data.seq) data.seq = firstSeqOrCreate(upd);
  if (type === "choice" && data.seq) data.options = [...seqCats(data.seq)];
  const list = [...qs];
  list.splice(selIdx >= 0 ? selIdx + 1 : list.length, 0, { id: key });
  list.forEach((q, k) => { if (q.id === key) data.order = k + 1; else if ((q.order ?? 0) !== k + 1) upd[`questions/${q.id}/order`] = k + 1; });
  upd[`questions/${key}`] = data;
  if (type === "classify") upd[`answers/${key}`] = [-1, -1, -1];
  if (type === "quiz") upd[`answers/${key}`] = 0;
  if (type === "slide") upd[`slides/${key}`] = defaultSlide();
  await update(r(`rooms/${code}`), upd);
  selectQ(key, data);
  document.getElementById("qTitle")?.select();
}

function moveQ(id, dir) {
  const qs = sortedQs();
  const i = qs.findIndex((q) => q.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= qs.length) return;
  [qs[i], qs[j]] = [qs[j], qs[i]];
  const upd = {};
  qs.forEach((q, k) => (upd[`questions/${q.id}/order`] = k + 1));
  update(r(`rooms/${code}`), upd);
}

/** Copia o item inteiro (sem votos) para logo abaixo do original. */
async function duplicateQ(id) {
  flushSave();
  if (sEditing) stopSlideEditing();
  const src = room.questions?.[id];
  if (!src) return;
  const qs = sortedQs();
  const key = push(r(`rooms/${code}/questions`)).key;
  const data = JSON.parse(JSON.stringify(src));
  delete data.auto; delete data.refs; // a cópia não fica presa à revotação de origem
  if (data.round === 2 && data.type !== "result") delete data.round;
  const upd = {};
  const list = [...qs];
  list.splice(qs.findIndex((q) => q.id === id) + 1, 0, { id: key });
  list.forEach((q, k) => { if (q.id === key) data.order = k + 1; else if ((q.order ?? 0) !== k + 1) upd[`questions/${q.id}/order`] = k + 1; });
  upd[`questions/${key}`] = data;
  for (const part of ["answers", "slides", "notes"]) {
    const v = room[part]?.[id];
    if (v !== undefined && v !== null) upd[`${part}/${key}`] = JSON.parse(JSON.stringify(v));
  }
  await update(r(`rooms/${code}`), upd);
  selectQ(key, data);
  toast("Item duplicado (sem os votos).");
}

function deleteQ(id) {
  if (!confirm("Excluir esta pergunta e as respostas dela?")) return;
  if (id === selectedQid) { clearTimeout(saveTimer); saveTimer = null; selectedQid = null; draft = null; renderForm(); }
  const upd = { [`questions/${id}`]: null, [`answers/${id}`]: null, [`responses/${id}`]: null, [`qa/${id}`]: null, [`runs/${id}`]: null, [`slides/${id}`]: null, [`notes/${id}`]: null };
  if (room.state?.qid === id) upd.state = { view: "lobby" };
  // apagar um resultado da 1ª rodada apaga também a revotação gerada por ele
  for (const [oid, oq] of Object.entries(room.questions || {})) if (oq.auto === id) {
    Object.assign(upd, { [`questions/${oid}`]: null, [`answers/${oid}`]: null, [`responses/${oid}`]: null, [`runs/${oid}`]: null, [`notes/${oid}`]: null });
  }
  update(r(`rooms/${code}`), upd);
}

let pendingSave = null;
function save(immediate = false) {
  const qid = selectedQid;
  const data = {};
  EDITABLE.forEach((k) => { if (draft[k] !== undefined) data[k] = draft[k]; });
  pendingSave = () => update(r(`rooms/${code}/questions/${qid}`), data);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, immediate ? 0 : 350);
}
function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (pendingSave) { const f = pendingSave; pendingSave = null; f(); }
}

function renderForm() {
  const el = document.getElementById("qForm");
  if (!el) return;
  if (!draft) { el.innerHTML = `<div class="empty">Selecione uma pergunta ou adicione uma nova.</div>`; return; }
  const t = draft.type;
  if (t === "choice") { renderChoiceForm(el); return bindNotes(); }
  if (t === "classify") { renderClassifyForm(el); return bindNotes(); }
  if (t === "result") { renderResultForm(el); return bindNotes(); }
  if (t === "slide") { renderSlideEditor(el); return bindNotes(); }
  let extra = "";
  if (t === "choice" || t === "quiz") {
    const correct = Number(room.answers?.[selectedQid] ?? 0);
    extra += `<label class="lbl">Opções ${t === "quiz" ? `<span class="muted small">(marque a correta)</span>` : ""}</label>
      <div class="opt-edit">${draft.options.map((o, i) => `
        <div class="opt-row">
          ${t === "quiz"
            ? `<input type="radio" name="correct" value="${i}" ${correct === i ? "checked" : ""} title="Resposta correta">`
            : `<span class="swatch" style="background:${COLORS[i % COLORS.length]}"></span>`}
          <input class="input" data-opt="${i}" value="${esc(o)}" maxlength="80">
          <button class="icon-btn" data-delopt="${i}" ${draft.options.length <= 2 ? "disabled" : ""} title="Remover">✕</button>
        </div>`).join("")}
      </div>
      ${draft.options.length < 8 ? `<button class="btn ghost small" id="addOpt">+ Opção</button>` : ""}`;
    if (t === "choice") extra += `<label class="check"><input type="checkbox" id="multi" ${draft.multi ? "checked" : ""}> Permitir escolher mais de uma opção</label>`;
    if (t === "quiz") extra += `<label class="lbl">Tempo para responder (segundos)</label>
      <input type="number" class="input short" id="time" min="5" max="120" value="${draft.time || 20}">`;
  }
  if (t === "wordcloud") {
    extra += `<label class="lbl">Palavras por pessoa</label>
      <select class="input short" id="maxWords">${[1, 2, 3, 4, 5].map((n) => `<option ${(draft.maxWords || 3) === n ? "selected" : ""}>${n}</option>`).join("")}</select>`;
  }
  if (t === "scale") {
    extra += `<label class="check"><input type="checkbox" id="qAbstain" ${draft.abstain ? "checked" : ""}> 🤐 Permitir "${ABSTAIN_LABEL}" <span class="muted small">(fica fora das porcentagens; aparece contada à parte)</span></label>`;
    extra += `<label class="lbl">Escala de 1 até</label>
      <select class="input short" id="max">${[3, 5, 7, 10].map((n) => `<option ${(draft.max || 5) === n ? "selected" : ""}>${n}</option>`).join("")}</select>
      <div class="two">
        <div><label class="lbl">Rótulo do 1</label><input class="input" id="minLabel" maxlength="30" value="${esc(draft.minLabel || "")}"></div>
        <div><label class="lbl">Rótulo do máximo</label><input class="input" id="maxLabel" maxlength="30" value="${esc(draft.maxLabel || "")}"></div>
      </div>`;
  }
  const hints = {
    choice: "Os resultados aparecem como colunas que crescem ao vivo.",
    wordcloud: "As palavras mais enviadas ficam maiores no centro.",
    open: "Cada pessoa envia um texto (até 280 caracteres). Aparecem como cartões na tela.",
    scale: "Mostra a média e a distribuição das notas.",
    quiz: "Acertar rende de 500 a 1000 pontos: quanto mais rápido, mais pontos. Use o botão 🏆 Ranking durante a apresentação.",
    qa: "A plateia envia perguntas e vota nas dos outros. As mais votadas sobem. No telão, você marca as respondidas.",
  };
  el.innerHTML = `<div class="panel form">
    <div class="type-tag">${TYPES[t].icon} ${TYPES[t].label}</div>
    <label class="lbl">Pergunta</label>
    <textarea class="input q-title-input" id="qTitle" rows="2" maxlength="200">${esc(draft.title || "")}</textarea>
    ${extra}
    ${notesField()}
    <p class="hint">💡 ${hints[t]}</p>
    <div class="form-foot"><button class="btn primary" id="presentThis">▶ Apresentar a partir desta</button></div>
  </div>`;

  const $ = (id) => document.getElementById(id);
  $("qTitle").oninput = (e) => { draft.title = e.target.value; save(); };
  el.querySelectorAll("[data-opt]").forEach((inp) => (inp.oninput = () => { draft.options[Number(inp.dataset.opt)] = inp.value; save(); }));
  el.querySelectorAll("[data-delopt]").forEach((b) => (b.onclick = () => {
    const i = Number(b.dataset.delopt);
    draft.options.splice(i, 1);
    if (t === "quiz") {
      const c = Number(room.answers?.[selectedQid] ?? 0);
      const nc = c === i ? 0 : c > i ? c - 1 : c;
      if (nc !== c) set(r(`rooms/${code}/answers/${selectedQid}`), nc);
    }
    save(true);
    renderForm();
  }));
  if ($("addOpt")) $("addOpt").onclick = () => { draft.options.push(`Opção ${draft.options.length + 1}`); save(true); renderForm(); };
  el.querySelectorAll('input[name="correct"]').forEach((rd) => (rd.onchange = () => set(r(`rooms/${code}/answers/${selectedQid}`), Number(rd.value))));
  if ($("multi")) $("multi").onchange = (e) => { draft.multi = e.target.checked; save(true); };
  if ($("time")) $("time").oninput = (e) => { draft.time = Math.min(120, Math.max(5, Number(e.target.value) || 20)); save(); };
  if ($("maxWords")) $("maxWords").onchange = (e) => { draft.maxWords = Number(e.target.value); save(true); };
  if ($("max")) $("max").onchange = (e) => { draft.max = Number(e.target.value); save(true); };
  if ($("minLabel")) $("minLabel").oninput = (e) => { draft.minLabel = e.target.value; save(); };
  if ($("maxLabel")) $("maxLabel").oninput = (e) => { draft.maxLabel = e.target.value; save(); };
  $("presentThis").onclick = () => startPresent(selectedQid);
  bindNotes();
}

function notesField() {
  return `<label class="lbl">📝 Notas do apresentador <span class="muted small">(aparecem só na visão do apresentador)</span></label>
    <textarea class="input notes-input" id="qNotes" rows="3" maxlength="2000" placeholder="Ex.: citar o acidente de março antes de abrir a votação">${esc(room.notes?.[selectedQid] || "")}</textarea>`;
}
function bindNotes() {
  const ab = document.getElementById("qAbstain");
  if (ab) ab.onchange = () => { draft.abstain = ab.checked; save(true); };
  const ta = document.getElementById("qNotes");
  if (!ta) return;
  const qid = selectedQid;
  let tm;
  ta.oninput = () => { clearTimeout(tm); tm = setTimeout(() => set(r(`rooms/${code}/notes/${qid}`), ta.value.trim() ? ta.value : null), 400); };
}

// ----- formulário da múltipla escolha (até 3 perguntas + cronômetro) -----
function renderChoiceForm(el) {
  const subs = [draft, ...draft.extra];
  const sub = (k) => (k === 0 ? draft : draft.extra[k - 1]);
  const timed = Number(draft.time) > 0;
  const off = toArray(room.answers?.[selectedQid]).map(Number);
  const inBlock = !!(draft.seq && room.seqs?.[draft.seq]);
  const col = (i) => (inBlock ? CAT_COLORS : COLORS)[i % COLORS.length];
  const isConf = (sq) => !!sq.confront && !sq.multi;
  const missing = subs.some((sq, k) => isConf(sq) && !(off[k] >= 0));
  el.innerHTML = `<div class="panel form">
    <div class="type-tag">${TYPES.choice.icon} ${TYPES.choice.label}${draft.round === 2 ? " · 2ª rodada (revotação)" : ""}</div>
    <label class="lbl">Bloco</label>
    ${seqSelect("cSeq", draft.seq || "", true)}
    ${subs.map((sq, k) => `
      <div class="sub-block ${isConf(sq) ? "conf" : ""}">
        <div class="sub-head"><b>${subs.length > 1 ? `Pergunta ${k + 1}` : "Pergunta"}</b>
          ${k > 0 ? `<button class="btn ghost small danger" data-sub-del="${k}">Remover pergunta</button>` : ""}</div>
        <textarea class="input q-title-input" ${k === 0 ? `id="qTitle"` : ""} data-sub-title="${k}" rows="2" maxlength="200">${esc(sq.title || "")}</textarea>
        <label class="lbl">Opções</label>
        <div class="opt-edit">${sq.options.map((o, i) => `
          <div class="opt-row">
            <span class="swatch" style="background:${col(i)}"></span>
            <input class="input" data-sub="${k}" data-opt="${i}" value="${esc(o)}" maxlength="80" ${draft.round === 2 && !optAllowed(sq, i) ? `style="opacity:.45"` : ""}>
            ${draft.round === 2 ? `<label class="check allow-chk" title="Aparece para votar na revotação"><input type="checkbox" data-allow="${k}-${i}" ${optAllowed(sq, i) ? "checked" : ""}> na revotação</label>` : ""}
            <button class="icon-btn" data-sub="${k}" data-delopt="${i}" ${sq.options.length <= 2 ? "disabled" : ""} title="Remover">✕</button>
          </div>`).join("")}
        </div>
        <div class="sub-foot">
          ${sq.options.length < 8 ? `<button class="btn ghost small" data-sub-addopt="${k}">+ Opção</button>` : "<span></span>"}
          <label class="check"><input type="checkbox" data-sub-multi="${k}" ${sq.multi ? "checked" : ""}> Permitir mais de uma resposta</label>
        </div>
        <div class="conf-box">
          <label class="check"><input type="checkbox" data-sub-conf="${k}" ${isConf(sq) ? "checked" : ""} ${sq.multi ? "disabled" : ""}> ✅ Confrontar com o gabarito
            ${sq.multi ? `<span class="muted small">(só em perguntas de resposta única)</span>` : isConf(sq) && !inBlock ? `<span class="muted small">(coloque o slide num bloco para ver o resultado)</span>` : ""}</label>
          ${isConf(sq) ? `<div class="lbl small-lbl">Resposta oficial <span class="muted small">(escondida da plateia até o resultado do bloco)</span></div>
          <div class="off-row">${sq.options.map((o, i) => `<label class="off-opt ${off[k] === i ? "on" : ""}" style="--c:${col(i)}">
            <input type="radio" name="off${k}" value="${i}" ${off[k] === i ? "checked" : ""}> ${esc(o)}</label>`).join("")}</div>
          <div class="lbl small-lbl">📝 ${draft.round === 2 ? "Texto exibido nesta revotação" : "Texto para a revotação"} <span class="muted small">(opcional · aparece no telão e no celular ${draft.round === 2 ? "abaixo da pergunta" : "só se esta pergunta for revotada"})</span></div>
          <textarea class="input rt-input" data-sub-rt="${k}" rows="2" maxlength="200" placeholder="Ex.: Hoje esta ação é definida como Mensal. Vocês querem que continue Mensal ou mude?">${esc((draft.round === 2 ? sq.note : sq.rtext) || "")}</textarea>` : ""}
        </div>
      </div>`).join("")}
    ${subs.length < 3 ? `<button class="btn ghost add-sub" id="addSub">+ Adicionar pergunta neste slide (${subs.length}/3)</button>` : ""}
    ${missing ? `<p class="warn-box">⚠️ Marque a resposta oficial de todas as perguntas confrontadas com o gabarito.</p>` : ""}
    <label class="check"><input type="checkbox" id="cLive" ${draft.live !== false ? "checked" : ""}> 📊 Mostrar votos ao vivo no telão <span class="muted small">(desmarcado: o resultado só aparece quando a votação for encerrada)</span></label>
    <label class="check"><input type="checkbox" id="qAbstain" ${draft.abstain ? "checked" : ""}> 🤐 Permitir "${ABSTAIN_LABEL}" <span class="muted small">(fica fora das porcentagens; aparece contada à parte)</span></label>
    <div class="timer-cfg">
      <label class="check"><input type="checkbox" id="useTimer" ${timed ? "checked" : ""}> ⏱️ Usar cronômetro</label>
      ${timed ? `<span class="row-inline"><input type="number" class="input short" id="time" min="5" max="600" value="${draft.time}"> segundos</span>` : ""}
    </div>
    ${notesField()}
    <p class="hint">💡 ${draft.round === 2 ? "Revotação: aparecem para votar só as opções marcadas \"na revotação\" (as mais votadas na 1ª rodada). " : ""}${subs.length > 1 ? "As perguntas aparecem juntas no telão e a pessoa precisa responder todas para enviar. " : ""}${subs.some(isConf) ? "As perguntas com ✅ entram no <b>📊 Resultado do bloco</b>: lá aparece a resposta oficial e são destacadas as que tiveram 50% ou mais de votos diferentes dela. " : ""}${timed ? "Com cronômetro: na apresentação você clica em ▶ Iniciar, a votação fecha sozinha no fim do tempo e o resultado só aparece depois." : ""}</p>
    <div class="form-foot"><button class="btn primary" id="presentThis">▶ Apresentar a partir desta</button></div>
  </div>`;

  const saveOff = (arr) => set(r(`rooms/${code}/answers/${selectedQid}`), arr.some((x) => x >= 0) ? arr : null);
  const offArr = () => subs.map((_, j) => (off[j] >= 0 ? off[j] : -1));
  document.getElementById("cSeq").onchange = (e) => {
    draft.seq = e.target.value || null;
    // pergunta ainda com as opções padrão: recebe o modelo de opções do bloco
    const isDefault = (o) => JSON.stringify(o) === JSON.stringify(["Opção 1", "Opção 2", "Opção 3"]);
    if (draft.seq && room.seqs?.[draft.seq]) [draft, ...draft.extra].forEach((sq) => { if (isDefault(sq.options)) sq.options = [...seqCats(draft.seq)]; });
    save(true); renderForm();
  };
  el.querySelectorAll("[data-sub-title]").forEach((t) => (t.oninput = () => { sub(Number(t.dataset.subTitle)).title = t.value; save(); }));
  el.querySelectorAll("[data-allow]").forEach((c) => (c.onchange = () => {
    const [k, i] = c.dataset.allow.split("-").map(Number);
    const sq = sub(k);
    let a = toArray(sq.allow).map(Number);
    if (!a.length) a = sq.options.map((_, j) => j);
    a = c.checked ? [...new Set([...a, i])].sort((x, y) => x - y) : a.filter((j) => j !== i);
    if (a.length < 2) { c.checked = true; return toast("A revotação precisa de pelo menos 2 opções."); }
    sq.allow = a.length === sq.options.length ? null : a;
    save(true); renderForm();
  }));
  el.querySelectorAll("[data-sub-rt]").forEach((t) => (t.oninput = () => { sub(Number(t.dataset.subRt))[draft.round === 2 ? "note" : "rtext"] = t.value.trim() ? t.value : null; save(); }));
  el.querySelectorAll("input[data-opt]").forEach((inp) => (inp.oninput = () => { sub(Number(inp.dataset.sub)).options[Number(inp.dataset.opt)] = inp.value; save(); }));
  el.querySelectorAll("[data-delopt]").forEach((b) => (b.onclick = () => {
    const k = Number(b.dataset.sub), i = Number(b.dataset.delopt);
    sub(k).options.splice(i, 1);
    const arr = offArr();
    if (arr[k] === i) arr[k] = -1; else if (arr[k] > i) arr[k]--;
    saveOff(arr); save(true); renderForm();
  }));
  el.querySelectorAll("[data-sub-addopt]").forEach((b) => (b.onclick = () => { const o = sub(Number(b.dataset.subAddopt)).options; o.push(`Opção ${o.length + 1}`); save(true); renderForm(); }));
  el.querySelectorAll("[data-sub-multi]").forEach((c) => (c.onchange = () => {
    const sq = sub(Number(c.dataset.subMulti));
    sq.multi = c.checked;
    if (c.checked) sq.confront = false; // gabarito só em resposta única
    save(true); renderForm();
  }));
  el.querySelectorAll("[data-sub-conf]").forEach((c) => (c.onchange = () => {
    const had = subs.some(isConf);
    sub(Number(c.dataset.subConf)).confront = c.checked;
    if (c.checked && !had && draft.live !== false) { draft.live = false; toast("Votos ao vivo desligados: pergunta com gabarito (pode religar abaixo)."); }
    save(true); renderForm();
  }));
  el.querySelectorAll(".off-row input").forEach((rd) => (rd.onchange = () => {
    const k = Number(rd.name.slice(3));
    const arr = offArr();
    arr[k] = Number(rd.value);
    off[k] = arr[k];
    saveOff(arr);
    rd.closest(".off-row").querySelectorAll(".off-opt").forEach((l) => l.classList.toggle("on", l.contains(rd)));
    if (!subs.some((sq, j) => isConf(sq) && !(arr[j] >= 0))) el.querySelector(".warn-box")?.remove();
  }));
  el.querySelectorAll("[data-sub-del]").forEach((b) => (b.onclick = () => {
    if (countResponses(selectedQid, "choice") && !confirm("Já existem respostas neste slide. Remover a pergunta mesmo assim?")) return;
    const k = Number(b.dataset.subDel);
    draft.extra.splice(k - 1, 1);
    const arr = offArr(); arr.splice(k, 1); saveOff(arr);
    save(true); renderForm();
  }));
  const addSub = document.getElementById("addSub");
  if (addSub) addSub.onclick = () => {
    draft.extra.push({ title: "Nova pergunta", options: inBlock ? [...seqCats(draft.seq)] : ["Opção 1", "Opção 2", "Opção 3"], multi: false, confront: subs.some(isConf) });
    save(true); renderForm();
  };
  document.getElementById("cLive").onchange = (e) => { draft.live = e.target.checked; save(true); };
  document.getElementById("useTimer").onchange = (e) => { draft.time = e.target.checked ? 30 : 0; save(true); renderForm(); };
  const time = document.getElementById("time");
  if (time) time.oninput = () => { draft.time = Math.min(600, Math.max(5, Number(time.value) || 30)); save(); };
  document.getElementById("presentThis").onclick = () => startPresent(selectedQid);
}

function exportCsv() {
  const rows = [["Pergunta", "Tipo", "Participante", "Local / obra", "Resposta", "Pontos (quiz)", "Votos (perguntas da plateia)"]];
  for (const q of sortedQs()) {
    if (q.type === "qa") {
      for (const it of Object.values(room.qa?.[q.id] || {}))
        rows.push([q.title, TYPES.qa.label, pName(it.uid, it.n), pLocal(it.uid), it.text, "", Object.keys(it.votes || {}).length]);
      continue;
    }
    if (q.type === "slide" || q.type === "result") continue;
    if (q.type === "classify") {
      const subs = subsOf(withOpts(q));
      const off = toArray(room.answers?.[q.id]);
      const label = `Classificação · ${room.seqs?.[q.seq]?.name || "sem sequência"} · ${q.round === 2 ? "2ª" : "1ª"} rodada`;
      for (const [uid, resp] of Object.entries(room.responses?.[q.id] || {})) {
        subs.forEach((sq, k) => {
          const v = subAnswer(resp, k);
          const o = Number(off[k]);
          rows.push([sq.title, label, pName(uid, resp.n), pLocal(uid), `${sq.options[v] ?? "?"}${o >= 0 ? ` (oficial: ${sq.options[o]})` : ""}`, "", ""]);
        });
      }
      continue;
    }
    if (q.type === "choice") {
      const subs = subsOf(q);
      for (const [uid, resp] of Object.entries(room.responses?.[q.id] || {})) {
        const nm = pName(uid, resp.n);
        subs.forEach((sq, k) => rows.push([sq.title, TYPES.choice.label, nm, pLocal(uid), describeAnswer(q, subAnswer(resp, k), sq.options), "", ""]));
      }
      continue;
    }
    for (const [uid, resp] of Object.entries(room.responses?.[q.id] || {})) {
      const nm = pName(uid, resp.n);
      const pts = q.type === "quiz" ? quizPoints(resp, room.runs?.[q.id], q.time, room.answers?.[q.id]) : "";
      rows.push([q.title, TYPES[q.type]?.label || q.type, nm, pLocal(uid), describeAnswer(q, resp.v), pts, ""]);
    }
  }
  const csv = "﻿" + rows.map((row) => row.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `respostas-${code}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Apresentação ----------
function startPresent(qid, asPv = false) {
  stopSlideEditing();
  flushSave();
  mode = "present";
  pv = asPv;
  history.replaceState(null, "", `?c=${code}${pv ? "&pv=1" : ""}`);
  app.innerHTML = "";
  lastContentKey = "";
  lastPvSideKey = "";
  clearInterval(timerInt);
  timerInt = setInterval(quizTick, 200);
  if (pv) openTelao();
  if (qid) goTo(qid);
  if (room) renderPresent();
}

function openTelao() {
  const w = window.open(`apresentador.html?c=${code}&tela=1`, "votacap-telao", "popup,width=1280,height=720");
  if (!w) toast("O navegador bloqueou a janela do telão. Permita pop-ups deste site e clique em 🖥 Abrir telão.");
}

function exitPresent() {
  pv = false;
  history.replaceState(null, "", `?c=${code}`);
  mode = "edit";
  clearInterval(timerInt);
  if (document.fullscreenElement) document.exitFullscreen();
  app.innerHTML = "";
  renderEditor();
}

function setState(st) {
  const keep = room.state?.reactions === false ? { reactions: false } : {};
  if (room.state?.filter) keep.filter = room.state.filter;
  return set(r(`rooms/${code}/state`), { ...st, ...keep });
}

function goTo(qid) {
  const q = room.questions?.[qid];
  if (!q) return;
  const showResults = room.state?.showResults !== false;
  if (q.type === "slide") {
    setState({ view: "question", qid, open: false, showResults });
  } else if (q.type === "result") {
    setState({ view: "question", qid, open: false, showResults, page: 0 });
  } else if (isTimed(q)) {
    const run = room.runs?.[qid] ?? null;
    const correct = q.type === "quiz" && run != null ? Number(room.answers?.[qid] ?? 0) : null;
    setState({ view: "question", qid, open: false, showResults, startedAt: run, correct });
  } else {
    setState({ view: "question", qid, open: true, showResults });
  }
}
const goLobby = () => setState({ view: "lobby", showResults: room.state?.showResults !== false });
const showLeaderboard = () => update(r(`rooms/${code}/state`), { view: "leaderboard", open: false });

const showSummary = () => update(r(`rooms/${code}/state`), { view: "summary", open: false });
const hasQuiz = () => sortedQs().some((q) => q.type === "quiz");

// Sequência: entrada → perguntas → ranking (se houver quiz) → resumo final
function navigate(dir) {
  const qs = sortedQs();
  const st = room.state || {};
  const idx = st.qid ? qs.findIndex((q) => q.id === st.qid) : -1;
  if (st.view === "summary") {
    if (dir > 0) return;
    if (hasQuiz()) return update(r(`rooms/${code}/state`), { view: "leaderboard", qid: qs.at(-1)?.id ?? null, open: false });
    return qs.length ? goTo(qs.at(-1).id) : goLobby();
  }
  if (st.view === "lobby" || idx === -1) {
    if (dir > 0) qs.length ? goTo(qs[0].id) : showSummary();
    return;
  }
  if (st.view === "leaderboard") {
    if (dir < 0) goTo(qs[idx].id);
    else if (qs[idx + 1]) goTo(qs[idx + 1].id);
    else showSummary();
    return;
  }
  // resultado da sequência: as setas passam as páginas da tabela antes de mudar de etapa
  const cur = qs[idx];
  if (cur?.type === "result") {
    const pages = resultPages(cur);
    const page = Number(st.page || 0);
    if (dir > 0 && page < pages - 1) return update(r(`rooms/${code}/state`), { page: page + 1 });
    if (dir < 0 && page > 0) return update(r(`rooms/${code}/state`), { page: page - 1 });
  }
  const ni = idx + dir;
  if (ni < 0) goLobby();
  else if (ni < qs.length) goTo(qs[ni].id);
  else if (hasQuiz()) showLeaderboard();
  else showSummary();
}

function startQuiz() {
  const qid = room.state?.qid;
  if (room.runs?.[qid] != null && countResponses(qid, "quiz") && !confirm("Refazer apaga as respostas deste slide. Continuar?")) return;
  closingQuiz = false;
  update(r(`rooms/${code}`), {
    [`responses/${qid}`]: null,
    [`runs/${qid}`]: serverTimestamp(),
    "state/open": true,
    "state/startedAt": serverTimestamp(),
    "state/correct": null,
  });
}

function closeQuiz() {
  if (closingQuiz) return;
  closingQuiz = true;
  const qid = room.state?.qid;
  const q = room.questions?.[qid];
  const upd = q?.type === "quiz" ? { open: false, correct: Number(room.answers?.[qid] ?? 0) } : { open: false };
  update(r(`rooms/${code}/state`), upd).finally(() => (closingQuiz = false));
}

function quizTick() {
  if (mode !== "present" || !room) return;
  const st = room.state || {};
  const q = st.view === "question" ? room.questions?.[st.qid] : null;
  if (!q) { const big = document.getElementById("bigTimer"); if (big) big.textContent = "—"; return; }
  const big = document.getElementById("bigTimer");
  if (!isTimed(q)) { if (big) big.textContent = "—"; return; }
  const fill = document.getElementById("pTimerFill");
  const txt = document.getElementById("pTimerText");
  if (!st.open || st.startedAt == null) {
    if (big) big.textContent = st.startedAt == null ? fmtTime((Number(q.time) || 20) * 1000) : "0";
    if (fill) fill.style.width = st.startedAt == null ? "100%" : "0%";
    if (txt) txt.textContent = st.startedAt == null ? (q.type === "quiz" ? "Clique em ▶ Iniciar quiz" : "Clique em ▶ Iniciar votação") : "Tempo esgotado";
    return;
  }
  const total = (Number(q.time) || 20) * 1000;
  const left = Math.max(0, Number(st.startedAt) + total - serverNow());
  if (fill) { fill.style.width = (left / total) * 100 + "%"; fill.classList.toggle("low", left < 5000); }
  if (txt) txt.textContent = `${Math.ceil(left / 1000)}s`;
  if (big) big.textContent = fmtTime(left);
  // encerra sozinho quando o tempo acaba ou quando todos os online já responderam
  const online = Object.values(room.participants || {}).filter((p) => p.on).length;
  const answered = countResponses(st.qid, q.type);
  if (left <= 0 || (online > 0 && answered >= online)) closeQuiz();
}

function fmtTime(ms) {
  const s = Math.ceil(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : String(s);
}

function renderPresent() {
  if (!document.getElementById("stage")) (pv ? buildPv() : buildStage());
  const online = Object.values(room.participants || {}).filter((p) => p.on).length;
  const expected = Number(room.expected) || 0;
  document.getElementById("pCount").textContent = `👥 ${online}${expected ? ` de ${expected}` : ""}`;
  renderContent();
  renderControls();
  handleReactions();
  if (pv) renderPvSide(online);
}

function makeQr(el, size) {
  if (!el || !window.QRCode) return;
  el.innerHTML = "";
  new window.QRCode(el, { text: participantUrl(code), width: size, height: size, colorDark: "#0e0f1a", colorLight: "#ffffff", correctLevel: window.QRCode.CorrectLevel.M });
}

function buildStage() {
  app.innerHTML = `<div class="stage" id="stage">
    <div class="topbar">
      <div class="brand-logos"><img class="milplan" src="img/milplan-branco.png" alt="Milplan Engenharia"><span class="sep-v"></span><img class="workshop" src="img/workshop.png" alt="Workshop SMS"></div>
      <div class="top-right"><span class="code-box">Código <b class="code-hl">${code}</b></span><span id="pCount" class="pcount">👥 0</span><div id="miniQr" class="mini-qr"></div></div>
    </div>
    <main id="content" class="content"></main>
    <div class="controls" id="controls"></div>
    <div class="react-layer" id="reactLayer"></div>
  </div>`;
  makeQr(document.getElementById("miniQr"), 76);
  // janela do projetor: começa com os botões escondidos (aparecem ao mexer o mouse)
  if (URLP.get("tela") === "1") document.getElementById("stage").classList.add("idle");
  bindStage();
}

function bindStage() {
  const stage = document.getElementById("stage");
  if (!pv) stage.onmousemove = () => {
    stage.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => stage.classList.add("idle"), 2500);
  };
  document.getElementById("controls").onclick = (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const st = room.state || {};
    ({
      prev: () => navigate(-1),
      next: () => navigate(1),
      lobby: goLobby,
      leaderboard: showLeaderboard,
      summary: showSummary,
      toggleOpen: () => update(r(`rooms/${code}/state`), { open: !st.open }),
      toggleResults: () => update(r(`rooms/${code}/state`), { showResults: st.showResults === false }),
      startQuiz,
      closeQuiz,
      fullscreen: toggleFullscreen,
      exit: exitPresent,
      revote: createRevote,
      toggleReact: () => update(r(`rooms/${code}/state`), { reactions: st.reactions === false }),
      openTelao,
    })[b.dataset.act]?.();
  };
  document.getElementById("content").onclick = (e) => {
    const done = e.target.closest("[data-qa-done]");
    const del = e.target.closest("[data-qa-del]");
    const qid = room.state?.qid;
    if (done) { const it = room.qa?.[qid]?.[done.dataset.qaDone]; update(r(`rooms/${code}/qa/${qid}/${done.dataset.qaDone}`), { done: !it?.done }); }
    if (del && confirm("Remover esta pergunta da plateia?")) set(r(`rooms/${code}/qa/${qid}/${del.dataset.qaDel}`), null);
  };
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}

document.addEventListener("keydown", (e) => {
  if (mode !== "present" || e.target.matches("input, textarea, select")) return;
  const k = e.key;
  if (k === "ArrowRight" || k === "PageDown" || k === " ") { e.preventDefault(); navigate(1); }
  else if (k === "ArrowLeft" || k === "PageUp") { e.preventDefault(); navigate(-1); }
  else if (k === "f" || k === "F") toggleFullscreen();
  else if (k === "q" || k === "Q") goLobby();
  else if (k === "r" || k === "R") update(r(`rooms/${code}/state`), { showResults: room.state?.showResults === false });
});

function renderControls() {
  const st = room.state || {};
  const q = st.view === "question" ? room.questions?.[st.qid] : null;
  const qs = sortedQs();
  const idx = qs.findIndex((x) => x.id === st.qid);
  let mid = "";
  if (q && q.type === "slide") {
    mid = "";
  } else if (q && q.type === "result") {
    const pages = resultPages(q);
    mid = pages > 1 ? `<span class="pos">Página ${Number(st.page || 0) + 1}/${pages}</span>` : "";
    if (Number(q.round || 1) === 1) {
      const n = seqStats(q.seq, { all: true }).revotable.length;
      mid += `<button data-act="revote" class="btn ${n ? "primary" : "ghost"}" ${n ? "" : "disabled"} title="Cria uma nova rodada só com as perguntas divergentes que podem ser revotadas (vale em qualquer página)">↻ Revotar divergentes (${n})</button>`;
    }
  } else if (q && isTimed(q)) {
    if (st.open) mid = `<button data-act="closeQuiz" class="btn warn">⏹ Encerrar agora</button>`;
    else if (st.startedAt == null) mid = `<button data-act="startQuiz" class="btn primary">▶ Iniciar ${q.type === "quiz" ? "quiz" : "votação"}</button>`;
    else mid = `<button data-act="startQuiz" class="btn ghost">↺ Refazer</button>`;
  } else if (q) {
    mid = `<button data-act="toggleOpen" class="btn ghost">${st.open ? "🔒 Encerrar votação" : "🔓 Reabrir votação"}</button>`;
    if (q.type !== "qa" && q.type !== "classify") mid += `<button data-act="toggleResults" class="btn ghost">${st.showResults === false ? "👁 Mostrar resultados" : "🙈 Ocultar resultados"}</button>`;
  }
  const pos = st.view === "leaderboard" ? "Ranking" : st.view === "summary" ? "Resumo" : st.view !== "question" ? "Início" : `${idx + 1} / ${qs.length}`;
  document.getElementById("controls").innerHTML = `
    <button data-act="prev" class="btn ghost" title="Anterior (←)">←</button>
    <span class="pos">${pos}</span>
    <button data-act="next" class="btn ghost" title="Próxima (→)">→</button>
    <span class="sep"></span>${mid}<span class="sep"></span>
    <button data-act="lobby" class="btn ghost" title="Tela de entrada (Q)">📱 QR code</button>
    <button data-act="leaderboard" class="btn ghost">🏆 Ranking</button>
    <button data-act="summary" class="btn ghost">📈 Resumo</button>
    <button data-act="toggleReact" class="btn ghost" title="Clique para ${st.reactions === false ? "ligar" : "desligar"} as reações da plateia">${st.reactions === false ? "😶 Reações desligadas" : "😀 Reações ligadas"}</button>
    ${pv ? `<button data-act="openTelao" class="btn ghost">🖥 Abrir telão</button>` : `<button data-act="fullscreen" class="btn ghost" title="Tela cheia (F)">⛶</button>`}
    <button data-act="exit" class="btn ghost">✕ Editar</button>`;
}

// ----- conteúdo do telão -----
function contentKey() {
  const st = room.state || {};
  const q = st.view === "question" ? room.questions?.[st.qid] : null;
  return JSON.stringify([
    st.view, st.qid, q?.type, q?.title, q ? toArray(q.options) : 0, q?.max, q?.minLabel, q?.maxLabel,
    st.showResults !== false, isTimed(q) ? [!!st.open, st.startedAt != null, st.correct ?? null, q.time] : 0,
    isChoiceLike(q) ? subsOf(withOpts(q)) : 0, q?.type === "slide" ? [room.slides?.[st.qid] ?? null, slideTokKey(room.slides?.[st.qid])] : 0,
    isChoiceLike(q) ? [q.live, !!st.open, q.seq || 0, pv ? room.answers?.[st.qid] ?? null : 0] : 0, q?.type === "result" ? [st.page || 0, q.seq, q.round] : 0,
  ]);
}

function renderContent() {
  const el = document.getElementById("content");
  const key = contentKey();
  if (key !== lastContentKey) {
    lastContentKey = key;
    el.innerHTML = skeleton();
    makeQr(document.getElementById("bigQr"), 340);
    const st = room.state || {};
    if (!pv) document.getElementById("stage").classList.toggle("slide-mode", st.view === "question" && room.questions?.[st.qid]?.type === "slide");
    fitSlides();
  }
  fill();
}

function skeleton() {
  const st = room.state || {};
  if (st.view === "leaderboard") return `<div class="lb"><h1>🏆 Ranking</h1><ol id="lbList" class="lb-list"></ol></div>`;
  if (st.view === "summary") return `<div class="dash" id="dash"></div>`;
  const q = st.view === "question" ? room.questions?.[st.qid] : null;
  if (!q) {
    return `<div class="lobby">
      <div class="lobby-qr" id="bigQr"></div>
      <div class="lobby-text">
        <img class="lobby-brand" src="img/workshop.png" alt="Workshop SMS · A vida é nosso maior valor">
        <p class="lead">Aponte a câmera do celular para o QR code<br>e participe com o código</p>
        <div class="lobby-code">${code}</div>
        <div id="lobbyNames" class="names"></div>
      </div>
    </div>`;
  }
  if (q.type === "slide") return slideStageHtml(room.slides?.[st.qid]);
  if (q.type === "result") return `<div class="res-view" id="resView"></div>`;
  if (q.type === "choice") return choiceSkeleton(q, st);
  if (q.type === "classify") return choiceSkeleton(withOpts(q), st);
  const hidden = !pv && st.showResults === false && q.type !== "qa" && q.type !== "quiz";
  const timer = q.type === "quiz" ? `<div class="ptimer"><div class="ptimer-fill" id="pTimerFill"></div><span id="pTimerText"></span></div>` : "";
  return `<div class="qview type-${q.type}">
    <h1 class="qtitle">${esc(q.title)}</h1>${timer}
    <div class="viz">${hidden ? `<div class="hidden-res">🙈<br>Resultados ocultos<small>As respostas continuam chegando</small></div>` : vizSkeleton(q, st)}</div>
    <div class="qfoot"><span id="respCount"></span></div>
  </div>`;
}

function optionsPreview(options, cls = false, sq = null) {
  return `<div class="opt-preview">${options.map((o, i) => !optAllowed(sq, i) ? "" : `<div class="optp" style="--c:${(cls ? CAT_COLORS : COLORS)[i % COLORS.length]}"><span class="dot"></span>${esc(o)}</div>`).join("")}</div>`;
}

function choiceSkeleton(q, st) {
  const subs = subsOf(q);
  const timed = isTimed(q);
  const cls = q.type === "classify";
  const catC = cls || !!(q.seq && room.seqs?.[q.seq]);
  const palette = catC ? CAT_COLORS : COLORS;
  // "ao vivo" desligado: o resultado só aparece quando a votação for encerrada (ou o tempo acabar)
  const live = cls ? !!q.live : q.live !== false;
  const closed = !st.open && (!timed || st.startedAt != null);
  const showRes = pv || closed || (live && !timed);
  const hidden = !pv && !cls && !timed && st.showResults === false;
  const timer = timed ? `<div class="ptimer"><div class="ptimer-fill" id="pTimerFill"></div><span id="pTimerText"></span></div>` : "";
  const off = pv ? toArray(room.answers?.[st.qid]).map(Number) : [];
  const offOf = (sq, k) => ((cls || (sq.confront && !sq.multi)) && off[k] >= 0 ? off[k] : null);
  const seqTag = q.seq && room.seqs?.[q.seq] ? `<div class="seq-tag" style="--c:${seqColor(q.seq)}">📂 ${esc(room.seqs[q.seq].name)}${q.round === 2 ? " · 2ª rodada" : ""}</div>` : "";
  let body;
  if (subs.length === 1 && !cls) {
    body = hidden ? `<div class="hidden-res">🙈<br>Resultados ocultos<small>As respostas continuam chegando</small></div>`
      : showRes ? colsSkeleton(subs[0].options, offOf(subs[0], 0), palette, subs[0]) : optionsPreview(subs[0].options, catC, subs[0]);
    return `<div class="qview type-choice">${seqTag}<h1 class="qtitle">${esc(subs[0].title)}</h1>${subs[0].note ? `<p class="q-note big">${esc(subs[0].note)}</p>` : ""}${timer}
      <div class="viz">${body}</div><div class="qfoot"><span id="respCount"></span></div></div>`;
  }
  body = hidden ? `<div class="hidden-res">🙈<br>Resultados ocultos<small>As respostas continuam chegando</small></div>`
    : `<div class="multi-q" style="--n:${subs.length}">${subs.map((sq, k) => `
      <div class="mq">
        <div class="mq-num">${k + 1}</div>
        <h2 class="mq-title">${esc(sq.title)}</h2>
        ${sq.note ? `<p class="q-note">${esc(sq.note)}</p>` : ""}
        ${showRes ? `<div class="hbars big">${sq.options.map((o, i) => !optAllowed(sq, i) ? "" : `
          <div class="hbar ${offOf(sq, k) === i ? "official" : ""}">
            <div class="hbar-top"><span>${offOf(sq, k) === i ? "✓ " : ""}${esc(o)}</span><b data-spct="${k}-${i}">0%</b></div>
            <div class="hbar-track"><div class="hbar-fill" data-sbar="${k}-${i}" style="width:0;background:${palette[i % palette.length]}"></div></div>
          </div>`).join("")}</div>` : optionsPreview(sq.options, catC, sq)}
      </div>`).join("")}</div>`;
  return `<div class="qview type-choice multi">${seqTag}${timer}<div class="viz">${body}</div><div class="qfoot"><span id="respCount"></span></div></div>`;
}

function colsSkeleton(labels, correctIdx = null, palette = COLORS, sq = null) {
  return `<div class="cols" style="--n:${labels.filter((_, i) => optAllowed(sq, i)).length}">${labels.map((l, i) => !optAllowed(sq, i) ? "" : `
    <div class="col ${correctIdx === i ? "correct" : ""} ${correctIdx != null && correctIdx !== i ? "dim" : ""}">
      <div class="col-val"><span data-val="${i}">0</span><small data-pct="${i}"></small></div>
      <div class="col-track"><div class="col-bar" data-bar="${i}" style="background:${palette[i % palette.length]}"></div></div>
      <div class="col-label">${correctIdx === i ? "✓ " : ""}${esc(l)}</div>
    </div>`).join("")}</div>`;
}

function vizSkeleton(q, st) {
  const opts = toArray(q.options);
  switch (q.type) {
    case "choice": return colsSkeleton(opts);
    case "quiz":
      if (pv) return colsSkeleton(opts, !st.open && st.startedAt != null ? Number(st.correct ?? room.answers?.[st.qid] ?? 0) : null);
      if (st.open || st.startedAt == null) {
        return `<div class="quiz-tiles">${opts.map((o, i) => `<div class="tile" style="--c:${COLORS[i % COLORS.length]}">${esc(o)}</div>`).join("")}</div>`;
      }
      return colsSkeleton(opts, Number(st.correct ?? room.answers?.[st.qid] ?? 0));
    case "scale": {
      const max = Number(q.max) || 5;
      return `<div class="scale-wrap">
        <div class="avg"><span id="avgVal">–</span><small>média (1 a ${max})</small></div>
        <div class="scale-cols">${colsSkeleton(Array.from({ length: max }, (_, k) => String(k + 1)))}
          <div class="scale-labels big"><span>${esc(q.minLabel || "")}</span><span>${esc(q.maxLabel || "")}</span></div>
        </div>
      </div>`;
    }
    case "wordcloud": return `<div class="cloud" id="cloud"></div>`;
    case "open": return `<div class="cards" id="cards"></div>`;
    case "qa": return `<div class="qa-board" id="qaBoard"></div>`;
  }
  return "";
}

/** Rodapé visível para todos: esperadas · na sala · responderam · faltam · abstenções */
function presenceHtml(q, st, extra = "") {
  const online = Object.entries(room.participants || {}).filter(([u, p]) => p.on && passes(u)).map(([u]) => u);
  const byUid = room.responses?.[st.qid] || {};
  const responded = Object.keys(byUid).filter(passes);
  const faltam = online.filter((u) => !byUid[u]).length;
  let abst = 0;
  for (const u of responded) { const rsp = byUid[u]; ["v", "v1", "v2"].forEach((k) => { if (rsp[k] !== undefined && isAbstain(rsp[k])) abst++; }); }
  const expected = !activeFilter() ? Number(room.expected) || 0 : 0;
  // fecha a conta: Na sala = Responderam + Faltam · Previsto = Na sala + Ausentes
  const respondedIn = online.filter((u) => byUid[u]).length;
  const ausentes = Math.max(0, expected - online.length);
  const chip = (label, val, cls = "", title = "") => `<span class="pchip ${cls}" title="${title}"><small>${label}</small><b>${val}</b></span>`;
  return `<div class="presence">
    ${chip("Na sala", online.length, "", "Pessoas conectadas agora")}
    ${expected ? chip("Ausentes", ausentes, ausentes ? "muted" : "ok", `Previstas (${expected}) que ainda não entraram`) : ""}
    <span class="psep"></span>
    ${chip("Responderam", respondedIn, "ok", "Na sala e já responderam")}
    ${chip("Faltam", faltam, faltam ? "warn" : "ok", "Na sala e ainda não responderam")}
    ${extra ? `<span class="pnote">${extra.replace(/^ · /, "")}</span>` : ""}
  </div>`;
}

function hashColor(s) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return COLORS[Math.abs(h) % COLORS.length];
}

function fill() {
  const st = room.state || {};
  if (st.view === "leaderboard") return fillLeaderboard();
  if (st.view === "summary") return fillSummary();
  const q = st.view === "question" ? room.questions?.[st.qid] : null;
  if (!q) {
    const el = document.getElementById("lobbyNames");
    if (el) {
      const ps = Object.values(room.participants || {}).filter((p) => p.on);
      const expected = Number(room.expected) || 0;
      if (!el.querySelector(".jp-head")) el.innerHTML = `<div class="jp-head"></div><div class="jp-names"></div>`;
      setHtml(el.querySelector(".jp-head"), expected
        ? `<div class="join-progress"><div class="jp-text"><b>${ps.length}</b> de <b>${expected}</b> já entraram</div><div class="jp-track"><div class="jp-fill" style="width:${Math.min(100, (ps.length / expected) * 100)}%"></div></div></div>`
        : `<div class="online">${ps.length} ${ps.length === 1 ? "pessoa conectada" : "pessoas conectadas"}</div>`);
      // nomes de quem entrou (só o nome; a obra aparece apenas na visão do apresentador), do mais recente para o mais antigo
      const box = el.querySelector(".jp-names");
      const people = Object.entries(room.participants || {}).filter(([, p]) => p.on && p.n).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(0, 60);
      const cur = new Map([...box.children].map((n) => [n.dataset.u, n]));
      const nodes = people.map(([u, p]) => {
        let n = cur.get(u);
        if (!n) {
          n = document.createElement("span");
          n.className = "chip new";
          n.dataset.u = u;
          n.innerHTML = `${esc(p.n)}${pv && p.l ? ` <small>· ${esc(localName(p.l))}</small>` : ""}`;
          setTimeout(() => n.classList.remove("new"), 600);
        }
        return n;
      });
      reconcile(box, nodes);
    }
    return;
  }
  const resps = respsOf(st.qid);
  const rc = document.getElementById("respCount");
  if (q.type === "qa") {
    const items = qaOf(st.qid);
    if (rc) rc.textContent = `${items.length} ${items.length === 1 ? "pergunta" : "perguntas"}`;
    return fillQa(items);
  }
  if (q.type === "slide") return;
  if (q.type === "result") return fillResult(q, st);
  const closedTxt = st.open || q.type === "quiz" || (isTimed(q) && st.startedAt == null) ? "" : " · votação encerrada";
  if (rc) setHtml(rc, presenceHtml(q, st, closedTxt));
  fitViz();
  if (!pv && st.showResults === false && !isTimed(q)) return;
  if (isChoiceLike(q) && !pv) {
    // telão: sem "ao vivo", o resultado só aparece depois de encerrar a votação
    const timedQ = isTimed(q), liveQ = q.type === "classify" ? !!q.live : q.live !== false;
    if (!((!st.open && (!timedQ || st.startedAt != null)) || (liveQ && !timedQ))) return;
  }
  if (isChoiceLike(q)) {
    if (!pv && q.type === "choice" && isTimed(q) && (st.open || st.startedAt == null)) return; // telão: resultado só no fim do tempo
    const subs = subsOf(withOpts(q));
    if (subs.length > 1 || q.type === "classify") {
      subs.forEach((sq, k) => {
        const counts = sq.options.map(() => 0);
        for (const rsp of resps) { const a = subAnswer(rsp, k); (Array.isArray(a) ? a : [a]).forEach((i) => { if (counts[i] != null) counts[i]++; }); }
        const max = Math.max(1, ...counts);
        const valid = resps.filter((rsp) => !isAbstain(subAnswer(rsp, k))).length;
        counts.forEach((c, i) => {
          const bar = document.querySelector(`[data-sbar="${k}-${i}"]`);
          if (bar) bar.style.width = `${(c / max) * 100}%`;
          const pct = document.querySelector(`[data-spct="${k}-${i}"]`);
          if (pct) pct.textContent = `${valid ? Math.round((c / valid) * 100) : 0}%  ·  ${c}`;
        });
      });
      return;
    }
  }

  if (q.type === "choice" || q.type === "quiz" || q.type === "scale") {
    const n = q.type === "scale" ? Number(q.max) || 5 : toArray(q.options).length;
    const counts = Array(n).fill(0);
    let sum = 0;
    for (const rsp of resps) {
      if (q.type === "scale") { const v = Number(rsp.v); if (v >= 1 && v <= n) { counts[v - 1]++; sum += v; } }
      else (Array.isArray(rsp.v) ? rsp.v : [rsp.v]).forEach((i) => { if (counts[i] != null) counts[i]++; });
    }
    const max = Math.max(1, ...counts);
    const valid = resps.filter((rsp) => !isAbstain(rsp.v)).length; // abstenção fica fora das %
    counts.forEach((c, i) => {
      const bar = document.querySelector(`[data-bar="${i}"]`);
      if (bar) bar.style.height = `${(c / max) * 100}%`;
      const val = document.querySelector(`[data-val="${i}"]`);
      if (val) val.textContent = c;
      const pct = document.querySelector(`[data-pct="${i}"]`);
      if (pct) pct.textContent = valid ? ` ${Math.round((c / valid) * 100)}%` : "";
    });
    const avg = document.getElementById("avgVal");
    if (avg) avg.textContent = valid ? (sum / valid).toFixed(1).replace(".", ",") : "–";
    return;
  }
  if (q.type === "wordcloud") {
    const freq = new Map();
    for (const rsp of resps) {
      for (const w of toArray(rsp.v)) {
        const k = String(w).trim().toLowerCase().replace(/\s+/g, " ");
        if (k) freq.set(k, (freq.get(k) || 0) + 1);
      }
    }
    const items = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60);
    const max = items[0]?.[1] || 1;
    const arranged = [];
    items.forEach((it, i) => (i % 2 ? arranged.push(it) : arranged.unshift(it)));
    const el = document.getElementById("cloud");
    if (el) {
      if (!arranged.length) setHtml(el, `<p class="waiting">Aguardando palavras…</p>`);
      else {
        // reaproveita as palavras já na tela: só as novas ganham animação (sem piscar com muita gente)
        const cur = new Map([...el.querySelectorAll(".word-item")].map((n) => [n.dataset.w, n]));
        const nodes = [];
        for (const [w, c] of arranged) {
          let n = cur.get(w);
          if (!n) {
            n = document.createElement("span");
            n.className = "word-item new";
            n.dataset.w = w;
            n.textContent = w;
            n.style.color = hashColor(w);
            setTimeout(() => n.classList.remove("new"), 700);
          }
          n.style.fontSize = `${1.1 + Math.pow(c / max, 0.75) * 4.6}rem`;
          n.title = String(c);
          nodes.push(n);
        }
        reconcile(el, nodes);
      }
    }
    return;
  }
  if (q.type === "open") {
    const el = document.getElementById("cards");
    const sorted = Object.entries(room.responses?.[st.qid] || {}).filter(([uid]) => passes(uid))
      .map(([uid, v]) => ({ ...v, uid })).sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 60);
    if (el) {
      if (!sorted.length) setHtml(el, `<p class="waiting">Aguardando respostas…</p>`);
      else {
        const cur = new Map([...el.querySelectorAll(".card-msg")].map((n) => [n.dataset.k, n]));
        const nodes = [];
        for (const rsp of sorted) {
          const k = `${rsp.uid}|${rsp.t}|${String(rsp.v).length}`;
          let n = cur.get(k);
          if (!n) {
            n = document.createElement("div");
            n.className = "card-msg new";
            n.dataset.k = k;
            n.style.setProperty("--c", hashColor(rsp.uid || k));
            n.innerHTML = `<p>${esc(rsp.v)}</p>${pv ? `<span>${esc(pName(rsp.uid, rsp.n))} · ${esc(pLocal(rsp.uid))}</span>` : ""}`;
            setTimeout(() => n.classList.remove("new"), 700);
          }
          nodes.push(n);
        }
        reconcile(el, nodes);
      }
    }
  }
}

/** Coloca os nós na ordem pedida mexendo só no que mudou de lugar (não reinicia animações à toa). */
function reconcile(el, nodes) {
  nodes.forEach((n, i) => { if (el.children[i] !== n) el.insertBefore(n, el.children[i] || null); });
  while (el.children.length > nodes.length) el.lastElementChild.remove();
  el._h = null;
}

/** Só reescreve o elemento se o conteúdo mudou (evita redesenhar e piscar a cada reação). */
function setHtml(el, html) {
  if (!el || el._h === html) return false;
  el.innerHTML = html;
  el._h = html;
  return true;
}

function fillQa(entries) {
  const el = document.getElementById("qaBoard");
  if (!el) return;
  const items = entries
    .map(([id, it]) => ({ id, ...it, count: Object.keys(it.votes || {}).length }))
    .sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || b.count - a.count || (a.t || 0) - (b.t || 0));
  setHtml(el, items.length
    ? items.map((it) => `
      <div class="qa-row ${it.done ? "done" : ""}">
        <div class="qa-votes">👍<b>${it.count}</b></div>
        <div class="qa-body"><p>${esc(it.text)}</p>${pv ? `<span>${esc(pName(it.uid, it.n))} · ${esc(pLocal(it.uid))}</span>` : ""}</div>
        <div class="qa-actions">
          <button class="btn ghost small" data-qa-done="${it.id}">${it.done ? "↩ Reabrir" : "✓ Respondida"}</button>
          <button class="btn ghost small" data-qa-del="${it.id}" title="Remover">🗑</button>
        </div>
      </div>`).join("")
    : `<p class="waiting">Aguardando perguntas da plateia…</p>`);
}

function computeLeaderboard() {
  const scores = {};
  const st = room.state || {};
  for (const [qid, q] of Object.entries(room.questions || {})) {
    if (q.type !== "quiz") continue;
    const start = room.runs?.[qid];
    const correct = room.answers?.[qid];
    if (start == null || correct == null || (st.qid === qid && st.open)) continue;
    for (const [uid, resp] of Object.entries(room.responses?.[qid] || {})) {
      const s = (scores[uid] ||= { pts: 0, hits: 0, n: "" });
      const p = quizPoints(resp, start, q.time, correct);
      s.pts += p;
      if (p > 0) s.hits++;
      s.n = room.participants?.[uid]?.n || resp.n || s.n;
    }
  }
  return Object.values(scores).sort((a, b) => b.pts - a.pts);
}

function fillLeaderboard() {
  const el = document.getElementById("lbList");
  if (!el) return;
  const list = computeLeaderboard().slice(0, 10);
  const medals = ["🥇", "🥈", "🥉"];
  setHtml(el, list.length
    ? list.map((s, i) => `<li class="${i < 3 ? "top" : ""}"><span class="rank">${medals[i] || i + 1}</span><span class="lb-name">${esc(s.n || "Anônimo")}</span><span class="lb-hits">${s.hits} ✓</span><span class="lb-pts">${s.pts}</span></li>`).join("")
    : `<p class="waiting">Nenhum quiz respondido ainda.</p>`);
}

// ----- resumo final (dashboard) -----
function tally(q, resps) {
  const n = q.type === "scale" ? Number(q.max) || 5 : toArray(q.options).length;
  const counts = Array(n).fill(0);
  let sum = 0;
  for (const rsp of resps) {
    if (q.type === "scale") { const v = Number(rsp.v); if (v >= 1 && v <= n) { counts[v - 1]++; sum += v; } }
    else (Array.isArray(rsp.v) ? rsp.v : [rsp.v]).forEach((i) => { if (counts[i] != null) counts[i]++; });
  }
  return { counts, sum };
}

function wordFreq(resps) {
  const freq = new Map();
  for (const rsp of resps) for (const w of toArray(rsp.v)) {
    const k = String(w).trim().toLowerCase().replace(/\s+/g, " ");
    if (k) freq.set(k, (freq.get(k) || 0) + 1);
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]);
}

function hbars(labels, counts, total, correct = null) {
  const max = Math.max(1, ...counts);
  return `<div class="hbars">${labels.map((l, i) => {
    const pct = total ? Math.round((counts[i] / total) * 100) : 0;
    return `<div class="hbar ${correct === i ? "correct" : ""} ${correct != null && correct !== i ? "dim" : ""}">
      <div class="hbar-top"><span>${correct === i ? "✓ " : ""}${esc(l)}</span><b>${pct}%</b></div>
      <div class="hbar-track"><div class="hbar-fill" style="width:${(counts[i] / max) * 100}%;background:${COLORS[i % COLORS.length]}"></div></div>
    </div>`;
  }).join("")}</div>`;
}

function dashCard(q, i) {
  const resps = respsOf(q.id);
  let n = resps.length, unit = n === 1 ? "resposta" : "respostas", body = "", wide = false;
  const empty = `<p class="muted dempty">Sem respostas</p>`;
  if (q.type === "choice") {
    const subs = subsOf(q);
    wide = subs.length > 1;
    body = !n ? empty : `<div class="dsubs" style="--n:${subs.length}">${subs.map((sq, k) => {
      const counts = sq.options.map(() => 0);
      for (const rsp of resps) { const a = subAnswer(rsp, k); (Array.isArray(a) ? a : [a]).forEach((x) => { if (counts[x] != null) counts[x]++; }); }
      const valid = resps.filter((rsp) => !isAbstain(subAnswer(rsp, k))).length;
      const ab = n - valid;
      return `<div>${subs.length > 1 ? `<h4 class="dsub-title">${k + 1}. ${esc(sq.title)}</h4>` : ""}${hbars(sq.options, counts, valid)}${ab ? `<p class="muted small abst-note">${ab} ${ab === 1 ? "abstenção" : "abstenções"} (fora das %)</p>` : ""}</div>`;
    }).join("")}</div>`;
  } else if (q.type === "quiz") {
    const { counts } = tally(q, resps);
    const c = room.runs?.[q.id] != null ? Number(room.answers?.[q.id] ?? 0) : null;
    const hits = c == null ? 0 : counts[c] || 0;
    body = n ? `<div class="dstat"><b>${Math.round((hits / n) * 100)}%</b> acertaram</div>${hbars(toArray(q.options), counts, n, c)}` : empty;
  } else if (q.type === "scale") {
    const { counts, sum } = tally(q, resps);
    const max = Math.max(1, ...counts);
    const valid = resps.filter((rsp) => !isAbstain(rsp.v)).length;
    body = n ? `<div class="dscale">
        <div class="davg"><b>${valid ? (sum / valid).toFixed(1).replace(".", ",") : "–"}</b><span>média de 1 a ${counts.length}</span></div>
        <div class="mini-cols">${counts.map((c, k) => `<div class="mcol"><div class="mcol-track"><div class="mcol-bar" style="height:${(c / max) * 100}%;background:${COLORS[k % COLORS.length]}"></div></div><span>${k + 1}</span></div>`).join("")}</div>
      </div>` : empty;
  } else if (q.type === "wordcloud") {
    const words = wordFreq(resps).slice(0, 18);
    const top = words[0]?.[1] || 1;
    wide = true;
    body = words.length ? `<div class="mini-cloud">${words.map(([w, c]) => `<span style="font-size:${0.9 + Math.pow(c / top, 0.75) * 1.9}rem;color:${hashColor(w)}">${esc(w)}</span>`).join("")}</div>` : empty;
  } else if (q.type === "open") {
    const last = [...resps].sort((a, b) => (b.t || 0) - (a.t || 0));
    wide = true;
    body = n ? `<div class="dquotes">${last.slice(0, 4).map((rsp, k) => `<blockquote style="--c:${COLORS[k % COLORS.length]}">${esc(rsp.v)}</blockquote>`).join("")}</div>
      ${n > 4 ? `<p class="muted small">+ ${n - 4} respostas no CSV</p>` : ""}` : empty;
  } else if (q.type === "qa") {
    const items = qaOf(q.id).map(([, it]) => it).map((it) => ({ ...it, v: Object.keys(it.votes || {}).length })).sort((a, b) => b.v - a.v);
    n = items.length; unit = n === 1 ? "pergunta" : "perguntas";
    body = n ? `<ol class="dqa">${items.slice(0, 4).map((it) => `<li><span class="dvotes">👍 ${it.v}</span>${esc(it.text)}${it.done ? ` <span class="muted">✓</span>` : ""}</li>`).join("")}</ol>` : empty;
  }
  return `<div class="dcard ${wide ? "wide" : ""}">
    <div class="dcard-head"><span class="q-num">${i + 1}</span><h3>${q.type === "choice" && subsOf(q).length > 1 ? `${subsOf(q).length} perguntas de múltipla escolha` : esc(q.title)}</h3><span class="dcount">${n} ${unit}</span></div>
    ${body}
  </div>`;
}

function fillSummary() {
  const el = document.getElementById("dash");
  if (!el) return;
  const qs = sortedQs().filter((q) => q.type !== "slide" && q.type !== "result" && q.type !== "classify");
  const f = activeFilter();
  const people = Object.values(room.participants || {}).filter((p) => !f || p.l === f).length;
  const total = qs.reduce((a, q) => a + countFiltered(q.id, q.type), 0)
    + sortedQs().filter((q) => q.type === "classify").reduce((a, q) => a + countFiltered(q.id, q.type), 0);
  let hits = 0, tries = 0;
  qs.filter((q) => q.type === "quiz" && room.runs?.[q.id] != null).forEach((q) => {
    const c = Number(room.answers?.[q.id] ?? 0);
    respsOf(q.id).forEach((rsp) => { tries++; if (Number(rsp.v) === c) hits++; });
  });
  // participação conta perguntas e slides de classificação (não conta slides de texto, resultados e perguntas da plateia)
  const partQs = sortedQs().filter((q) => !["slide", "result", "qa"].includes(q.type));
  const engaged = people && partQs.length ? Math.round((partQs.reduce((a, q) => a + countFiltered(q.id, q.type), 0) / (people * partQs.length)) * 100) : 0;
  const kpis = [
    [people, "participantes"],
    [total, "respostas"],
    [qs.reduce((a, q) => a + subsOf(q).length, 0) + sortedQs().filter((q) => q.type === "classify" && q.round !== 2).reduce((a, q) => a + toArray(q.items).length, 0), "perguntas e ações"],
    [`${Math.min(100, engaged)}%`, "de participação média"],
  ];
  if (tries) kpis.push([`${Math.round((hits / tries) * 100)}%`, "de acertos no quiz"]);
  const scrollTop = el.scrollTop;
  const locs = sortedLocais();
  // participação por obra (sempre com todas as obras, para comparar)
  let byLocal = "";
  if (locs.length) {
    const nonQa = partQs;
    const rows = locs.map((l) => {
      const uids = Object.entries(room.participants || {}).filter(([, p]) => p.l === l.id).map(([u]) => u);
      const answered = nonQa.reduce((a, q) => a + uids.filter((u) => room.responses?.[q.id]?.[u]).length, 0);
      const rate = uids.length && nonQa.length ? Math.round((answered / (uids.length * nonQa.length)) * 100) : 0;
      return { l, people: uids.length, rate };
    });
    const maxP = Math.max(1, ...rows.map((x) => x.people));
    byLocal = `<div class="dcard wide by-local">
      <div class="dcard-head"><span class="q-num">📍</span><h3>Participação por obra</h3><span class="dcount">${Object.keys(room.participants || {}).length} pessoas</span></div>
      <div class="hbars">${rows.map((x, i) => `<div class="hbar ${f && f !== x.l.id ? "dim" : ""}">
        <div class="hbar-top"><span>${esc(x.l.name)}</span><b>${x.people} ${x.people === 1 ? "pessoa" : "pessoas"} · ${x.rate}% de participação</b></div>
        <div class="hbar-track"><div class="hbar-fill" style="width:${(x.people / maxP) * 100}%;background:${COLORS[i % COLORS.length]}"></div></div>
      </div>`).join("")}</div>
    </div>`;
  }
  const picker = locs.length && !pv && URLP.get("tela") !== "1"
    ? `<select class="input dash-filter" id="dashFilter"><option value="">Todas as obras</option>${locs.map((l) => `<option value="${esc(l.id)}" ${f === l.id ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select>`
    : "";
  const changed = setHtml(el, `
    <div class="dash-head">
      <div><h1>Resumo · ${esc(room.title || "")}</h1>${f ? `<div class="filter-tag">📍 ${esc(localName(f))}</div>` : ""}</div>
      <div class="kpis">${picker}${kpis.map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join("")}</div>
    </div>
    <div class="dash-grid">${byLocal}${seqSummaryCards()}${qs.map(dashCard).join("") || (sortedSeqs().length ? "" : `<p class="waiting">Nenhuma pergunta.</p>`)}</div>`);
  if (!changed) return;
  el.scrollTop = scrollTop;
  const df = document.getElementById("dashFilter");
  if (df) df.onchange = () => update(r(`rooms/${code}/state`), { filter: df.value || null });
}

// =====================================================================
//  SLIDE DE TEXTO (estilo PowerPoint): caixas de texto e imagens livres
//  O slide tem 1600×900 "pixels de slide" e é escalado para caber na tela.
// =====================================================================
const SLIDE_W = 1600, SLIDE_H = 900;
const SLIDE_BGS = {
  dark:   { label: "Carvão",   css: "#231f20", text: "#ffffff", light: false },
  light:  { label: "Branco",   css: "#ffffff", text: "#231f20", light: true },
  yellow: { label: "Amarelo",  css: "#fab32a", text: "#231f20", light: true },
  green:  { label: "Verde",    css: "#2d7d69", text: "#ffffff", light: false },
  blue:   { label: "Azul",     css: "#3468b9", text: "#ffffff", light: false },
  red:    { label: "Vermelho", css: "#c31d29", text: "#ffffff", light: false },
  // fundos ilustrados (slides 6 a 9 da apresentação oficial, recoloridos para o carvão do evento)
  ilDupla:      { label: "Ilustração · dupla", css: "#231f20", img: "img/fundos/fundo-dupla.jpg", text: "#ffffff", light: false },
  ilJoinha:     { label: "Ilustração · joinha", css: "#231f20", img: "img/fundos/fundo-joinha.jpg", text: "#ffffff", light: false },
  ilEngenheira: { label: "Ilustração · engenheira", css: "#231f20", img: "img/fundos/fundo-engenheira.jpg", text: "#ffffff", light: false },
  ilCabecalho:  { label: "Cabeçalho com logo", css: "#231f20", img: "img/fundos/fundo-cabecalho.jpg", text: "#ffffff", light: false },
};
const TEXT_COLORS = ["#ffffff", "#231f20", "#fab32a", "#2d7d69", "#3468b9", "#c31d29", "#9aa0a6"];
const FONT_SIZES = [20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 72, 88, 104, 120, 144, 180];
const ICONS = {
  left: '<svg viewBox="0 0 20 20" width="18" height="18"><path d="M3 4h14M3 8h9M3 12h14M3 16h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  center: '<svg viewBox="0 0 20 20" width="18" height="18"><path d="M3 4h14M5.5 8h9M3 12h14M5.5 16h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  right: '<svg viewBox="0 0 20 20" width="18" height="18"><path d="M3 4h14M8 8h9M3 12h14M8 16h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  ul: '<svg viewBox="0 0 20 20" width="18" height="18"><circle cx="4" cy="5" r="1.6" fill="currentColor"/><circle cx="4" cy="10" r="1.6" fill="currentColor"/><circle cx="4" cy="15" r="1.6" fill="currentColor"/><path d="M8 5h9M8 10h9M8 15h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  ol: '<svg viewBox="0 0 20 20" width="18" height="18"><text x="1" y="7" font-size="6" fill="currentColor" font-weight="700">1</text><text x="1" y="12.5" font-size="6" fill="currentColor" font-weight="700">2</text><text x="1" y="18" font-size="6" fill="currentColor" font-weight="700">3</text><path d="M8 5h9M8 10h9M8 15h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

function defaultSlide() {
  return {
    bg: "dark", stripe: true, logos: true,
    els: {
      e1: { type: "text", x: 120, y: 150, w: 1360, h: 150, z: 1, size: 88, align: "left", color: "#fab32a", html: "<b><i>Título do slide</i></b>" },
      e2: { type: "text", x: 120, y: 350, w: 1360, h: 360, z: 2, size: 44, align: "left", html: "Clique duas vezes para escrever o seu texto." },
    },
  };
}

function slideLogos(bg) {
  return bg.light
    ? `<img class="lg-milplan" src="img/milplan-cor.png" alt="">`
    : `<img class="lg-milplan" src="img/milplan-branco.png" alt=""><span class="lg-sep"></span><img class="lg-ws" src="img/workshop.png" alt="">`;
}

const SHAPES = {
  rect:     { label: "Retângulo", icon: "▬" },
  round:    { label: "Retângulo arredondado", icon: "▢" },
  ellipse:  { label: "Círculo / elipse", icon: "●" },
  triangle: { label: "Triângulo", icon: "▲" },
  line:     { label: "Linha", icon: "─" },
  arrow:    { label: "Seta", icon: "➜" },
  check:    { label: "Selo de visto", icon: "✔" },
  star:     { label: "Estrela", icon: "★" },
};
const isLineShape = (e) => e.kind === "line" || e.kind === "arrow";

/** Desenha a forma em SVG no tamanho real da caixa (não distorce o contorno). */
function shapeSvg(e) {
  const w = e.w, h = e.h, sw = e.sw || 0;
  const fill = e.fill || "none";
  const stroke = e.stroke && sw ? e.stroke : "none";
  const a = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"`;
  const i = sw / 2;
  let body;
  switch (e.kind) {
    case "round": { const rr = Math.min(w, h) * 0.18; body = `<rect x="${i}" y="${i}" width="${Math.max(0, w - sw)}" height="${Math.max(0, h - sw)}" rx="${rr}" ${a}/>`; break; }
    case "ellipse": body = `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(0, w / 2 - i)}" ry="${Math.max(0, h / 2 - i)}" ${a}/>`; break;
    case "triangle": body = `<polygon points="${w / 2},${i} ${w - i},${h - i} ${i},${h - i}" ${a}/>`; break;
    case "star": {
      const pts = [];
      for (let k = 0; k < 10; k++) {
        const ang = -Math.PI / 2 + (k * Math.PI) / 5, rad = k % 2 ? 0.4 : 1;
        pts.push(`${(w / 2 + Math.cos(ang) * rad * (w / 2 - i)).toFixed(1)},${(h / 2 + 0.06 * h + Math.sin(ang) * rad * (h / 2 - i)).toFixed(1)}`);
      }
      body = `<polygon points="${pts.join(" ")}" ${a}/>`; break;
    }
    case "check": {
      const lw = Math.max(4, Math.min(w, h) * 0.12);
      body = `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(0, w / 2 - i)}" ry="${Math.max(0, h / 2 - i)}" ${a}/>
        <polyline points="${w * 0.28},${h * 0.52} ${w * 0.44},${h * 0.68} ${w * 0.74},${h * 0.36}" fill="none" stroke="${e.mark || "#ffffff"}" stroke-width="${lw}" stroke-linecap="round" stroke-linejoin="round"/>`;
      break;
    }
    case "line": case "arrow": {
      const c = e.stroke || "#ffffff", t = Math.max(2, sw || 8), y = h / 2;
      const head = e.kind === "arrow" ? Math.min(w * 0.4, t * 3.2) : 0;
      body = `<line x1="${t / 2}" y1="${y}" x2="${w - head - (head ? 0 : t / 2)}" y2="${y}" stroke="${c}" stroke-width="${t}" stroke-linecap="${head ? "butt" : "round"}"/>`;
      if (head) body += `<polygon points="${w - head},${y - head * 0.75} ${w},${y} ${w - head},${y + head * 0.75}" fill="${c}"/>`;
      break;
    }
    default: body = `<rect x="${i}" y="${i}" width="${Math.max(0, w - sw)}" height="${Math.max(0, h - sw)}" ${a}/>`;
  }
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="opacity:${e.op ?? 1}">${body}</svg>`;
}

function slideElHtml(id, e, editable) {
  const pos = `left:${e.x}px;top:${e.y}px;width:${e.w}px;height:${e.h}px;z-index:${(e.z || 0) + 2};${e.rot ? `transform:rotate(${e.rot}deg);` : ""}`;
  const cls = `sel ${editable ? "ed" : ""}`;
  if (e.type === "shape") return `<div class="${cls} sshape" data-el="${id}" style="${pos}">${shapeSvg(e)}</div>`;
  if (e.type === "image") return `<div class="${cls} simg" data-el="${id}" style="${pos}"><img src="${e.src}" draggable="false" alt=""></div>`;
  return `<div class="${cls} stext" data-el="${id}" style="${pos}font-size:${e.size || 40}px;text-align:${e.align || "left"};${e.color ? `color:${e.color};` : ""}"><div class="stext-in">${renderTokens(e.html)}</div></div>`;
}

function slideInnerHtml(sl, editable = false) {
  sl = sl || {};
  const bg = SLIDE_BGS[sl.bg] || SLIDE_BGS.dark;
  const els = Object.entries(sl.els || {}).sort((a, b) => (a[1].z || 0) - (b[1].z || 0));
  const bgCss = bg.img ? `${bg.css} url('${bg.img}') center / cover no-repeat` : bg.css;
  return `<div class="slide" style="background:${bgCss};color:${bg.text}">
    ${sl.stripe !== false ? `<div class="slide-stripe"></div>` : ""}
    ${els.map(([id, e]) => slideElHtml(id, e, editable)).join("")}
    ${sl.logos ? `<div class="slide-logos">${slideLogos(bg)}</div>` : ""}
  </div>`;
}

function slideStageHtml(sl) {
  return `<div class="slide-stage"><div class="slide-fit">${slideInnerHtml(sl)}</div></div>`;
}

/** Escala cada slide para caber no espaço disponível, mantendo 16:9. */
function fitSlides() {
  document.querySelectorAll(".res-box").forEach((box) => {
    const p = box.parentElement.getBoundingClientRect();
    const k = Math.max(0.05, Math.min(p.width / RES_W, p.height / RES_H));
    box.style.width = `${RES_W * k}px`;
    box.style.height = `${RES_H * k}px`;
    const c = box.querySelector(".res-canvas");
    if (c) c.style.transform = `scale(${k})`;
  });
  fitViz();
  document.querySelectorAll(".slide-fit").forEach((fit) => {
    const box = fit.parentElement.getBoundingClientRect();
    const k = Math.max(0.05, Math.min(box.width / SLIDE_W, box.height / SLIDE_H));
    fit.style.width = `${SLIDE_W * k}px`;
    fit.style.height = `${SLIDE_H * k}px`;
    fit.dataset.k = k;
    const s = fit.querySelector(".slide");
    if (s) s.style.transform = `scale(${k})`;
  });
}
window.addEventListener("resize", fitSlides);
document.addEventListener("fullscreenchange", () => setTimeout(fitSlides, 50));

// ----- editor do slide -----
let sdraft = null, sQid = null, sSel = null, sEditing = null, sHtmlTimer = null, sObserver = null;

function renderSlideEditor(el) {
  stopSlideEditing();
  sQid = selectedQid;
  sdraft = JSON.parse(JSON.stringify(room.slides?.[sQid] || defaultSlide()));
  sdraft.els = sdraft.els || {};
  sSel = null;
  el.innerHTML = `<div class="slide-editor">
    <div class="se-top">
      <div class="type-tag">${TYPES.slide.icon} ${TYPES.slide.label}</div>
      <span class="se-seq"><span class="muted small">Bloco</span> ${seqSelect("sSeq", room.questions?.[sQid]?.seq || "", true)}</span>
      <button class="btn primary" id="presentThis">▶ Apresentar a partir deste</button>
    </div>
    <div class="s-toolbar" id="sToolbar">
      <button class="tb" data-cmd="addText" title="Nova caixa de texto">＋ Texto</button>
      <label class="tb" title="Inserir imagem">🖼 Imagem<input type="file" accept="image/*" id="sImg" hidden></label>
      <span class="tok-wrap"><button class="tb" data-cmd="shapemenu" title="Inserir forma">⬛ Forma ▾</button><div id="shapeMenu" class="tok-pop shape-pop" hidden>${Object.entries(SHAPES).map(([k, v]) => `<button class="tok-item" data-shape="${k}"><span class="shp-ic">${v.icon}</span> ${v.label}</button>`).join("")}</div></span>
      <span class="tb-sep"></span>
      <button class="tb" data-cmd="bold" title="Negrito (Ctrl+B)"><b>B</b></button>
      <button class="tb" data-cmd="italic" title="Itálico (Ctrl+I)"><i>I</i></button>
      <button class="tb" data-cmd="underline" title="Sublinhado (Ctrl+U)"><u>U</u></button>
      <select class="tb-select" id="sSize" title="Tamanho do texto">${FONT_SIZES.map((n) => `<option value="${n}">${n}</option>`).join("")}</select>
      <span class="tb-sep"></span>
      ${TEXT_COLORS.map((c) => `<button class="sw" data-color="${c}" style="background:${c}" title="Cor do texto"></button>`).join("")}
      <label class="sw sw-custom" title="Outra cor"><input type="color" id="sColor" value="#fab32a"></label>
      <span class="tb-sep"></span>
      <button class="tb" data-cmd="left" title="Alinhar à esquerda">${ICONS.left}</button>
      <button class="tb" data-cmd="center" title="Centralizar">${ICONS.center}</button>
      <button class="tb" data-cmd="right" title="Alinhar à direita">${ICONS.right}</button>
      <button class="tb" data-cmd="ul" title="Lista com marcadores">${ICONS.ul}</button>
      <button class="tb" data-cmd="ol" title="Lista numerada">${ICONS.ol}</button>
      <span class="tok-wrap"><button class="tb tok-btn" data-cmd="tokmenu" title="Inserir um número que se atualiza sozinho (resultado das sequências)">🔢 Valor automático ▾</button><div id="tokMenu" class="tok-pop" hidden></div></span>
      <span class="tb-sep"></span>
      <button class="tb" data-cmd="front" title="Trazer para a frente">⬆ Frente</button>
      <button class="tb" data-cmd="back" title="Enviar para trás">⬇ Trás</button>
      <button class="tb" data-cmd="rot" title="Girar 45° (formas)">↻ Girar</button>
      <button class="tb" data-cmd="dup" title="Duplicar">⧉ Duplicar</button>
      <button class="tb" data-cmd="fill" title="A imagem selecionada ocupa o slide inteiro">⛶ Encher slide</button>
      <button class="tb danger" data-cmd="del" title="Apagar (Delete)">🗑</button>
    </div>
    <div class="shape-bar" id="shapeBar" hidden></div>
    <div class="s-wrap" id="sWrap"><div class="slide-fit" id="sFit"></div></div>
    <div class="s-bottom">
      <span class="muted small">Fundo:</span>
      ${Object.entries(SLIDE_BGS).map(([k, b]) => `<button class="bg-sw ${b.img ? "il" : ""} ${sdraft.bg === k || (!sdraft.bg && k === "dark") ? "on" : ""}" data-bg="${k}" style="background:${b.img ? `${b.css} url('${b.img}') center / cover no-repeat` : b.css}" title="${b.label}"></button>`).join("")}
      <label class="check"><input type="checkbox" id="sStripe" ${sdraft.stripe !== false ? "checked" : ""}> Faixa colorida</label>
      <label class="check"><input type="checkbox" id="sLogos" ${sdraft.logos ? "checked" : ""}> Logos no rodapé</label>
    </div>
    <p class="hint">💡 Clique numa caixa para selecionar e arrastar · puxe o quadradinho amarelo para redimensionar · <b>clique duas vezes</b> para escrever · Delete apaga a caixa selecionada.</p>
    ${notesField()}
  </div>`;

  document.getElementById("presentThis").onclick = () => { stopSlideEditing(); startPresent(selectedQid); };
  document.getElementById("sSeq").onchange = (e) => {
    const v = e.target.value || null;
    if (draft) draft.seq = v;
    update(r(`rooms/${code}/questions/${sQid}`), { seq: v });
  };
  const tb = document.getElementById("sToolbar");
  tb.onmousedown = (e) => { if (e.target.closest("button")) e.preventDefault(); }; // mantém a seleção do texto
  tb.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.color) return applyColor(b.dataset.color);
    if (b.dataset.tok) return insertToken(b.dataset.tok);
    if (b.dataset.shape) { document.getElementById("shapeMenu").hidden = true; return addShape(b.dataset.shape); }
    if (b.dataset.cmd === "shapemenu") { const m = document.getElementById("shapeMenu"); m.hidden = !m.hidden; return; }
    if (b.dataset.cmd === "tokmenu") {
      const m = document.getElementById("tokMenu");
      m.hidden = !m.hidden;
      if (!m.hidden) m.innerHTML = tokMenuHtml();
      return;
    }
    slideCmd(b.dataset.cmd);
  };
  document.getElementById("sSize").onchange = (e) => { const it = selEl(); if (it && it.type === "text") { it.size = Number(e.target.value); saveSlideEl(sSel, { size: it.size }); styleEl(sSel); } };
  document.getElementById("sColor").oninput = (e) => applyColor(e.target.value);
  document.getElementById("sImg").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) addImage(f); };
  el.querySelectorAll("[data-bg]").forEach((b) => (b.onclick = () => {
    sdraft.bg = b.dataset.bg;
    saveSlide({ bg: sdraft.bg });
    el.querySelectorAll("[data-bg]").forEach((x) => x.classList.toggle("on", x === b));
    renderCanvas();
  }));
  document.getElementById("sStripe").onchange = (e) => { sdraft.stripe = e.target.checked; saveSlide({ stripe: sdraft.stripe }); renderCanvas(); };
  document.getElementById("sLogos").onchange = (e) => { sdraft.logos = e.target.checked; saveSlide({ logos: sdraft.logos }); renderCanvas(); };

  const wrap = document.getElementById("sWrap");
  wrap.onpointerdown = (e) => { document.getElementById("shapeMenu").hidden = true; onCanvasPointerDown(e); };
  wrap.ondblclick = (e) => { const d = e.target.closest(".stext"); if (d) startSlideEditing(d.dataset.el, e); };
  if (sObserver) sObserver.disconnect();
  sObserver = new ResizeObserver(fitSlides);
  sObserver.observe(wrap);
  if (!room.slides?.[sQid]) set(r(`rooms/${code}/slides/${sQid}`), sdraft);
  renderCanvas();
}

const selEl = () => (sSel ? sdraft.els[sSel] : null);
const elDiv = (id) => document.querySelector(`#sFit [data-el="${id}"]`);
const maxZ = () => Math.max(0, ...Object.values(sdraft.els).map((e) => e.z || 0));
const minZ = () => Math.min(0, ...Object.values(sdraft.els).map((e) => e.z || 0));
const newId = () => "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

function saveSlide(fields) { return update(r(`rooms/${code}/slides/${sQid}`), fields); }
function saveSlideEl(id, fields) {
  if (fields === null) return set(r(`rooms/${code}/slides/${sQid}/els/${id}`), null);
  return update(r(`rooms/${code}/slides/${sQid}/els/${id}`), fields);
}

function renderCanvas() {
  const fit = document.getElementById("sFit");
  if (!fit) return;
  fit.innerHTML = slideInnerHtml(sdraft, true);
  fitSlides();
  if (sSel && !sdraft.els[sSel]) sSel = null;
  markSelection();
}

function markSelection() {
  document.querySelectorAll("#sFit .sel").forEach((d) => {
    d.classList.toggle("selected", d.dataset.el === sSel);
    d.querySelector(".rh")?.remove();
    if (d.dataset.el === sSel) d.insertAdjacentHTML("beforeend", `<div class="rh" title="Redimensionar"></div>`);
  });
  const it = selEl();
  const size = document.getElementById("sSize");
  if (size && it && it.type === "text") size.value = String(it.size || 40);
  document.getElementById("sToolbar")?.classList.toggle("no-sel", !it);
  renderShapeBar();
}

function styleEl(id) {
  const d = elDiv(id), e = sdraft.els[id];
  if (!d || !e) return;
  Object.assign(d.style, { left: `${e.x}px`, top: `${e.y}px`, width: `${e.w}px`, height: `${e.h}px`, zIndex: (e.z || 0) + 2 });
  if (e.type === "text") Object.assign(d.style, { fontSize: `${e.size || 40}px`, textAlign: e.align || "left", color: e.color || "" });
  if (e.type === "shape") { d.style.transform = e.rot ? `rotate(${e.rot}deg)` : ""; d.innerHTML = shapeSvg(e) + (id === sSel ? `<div class="rh" title="Redimensionar"></div>` : ""); }
}

function onCanvasPointerDown(e) {
  const k = Number(document.getElementById("sFit").dataset.k) || 1;
  const handle = e.target.closest(".rh");
  const d = e.target.closest("[data-el]");
  if (!d) { stopSlideEditing(); sSel = null; markSelection(); return; }
  const id = d.dataset.el;
  if (sEditing === id && !handle) return; // editando texto: deixa selecionar letras
  if (sEditing && sEditing !== id) stopSlideEditing();
  if (sSel !== id) { sSel = id; markSelection(); }
  const it = sdraft.els[id];
  const start = { x: e.clientX, y: e.clientY, ex: it.x, ey: it.y, w: it.w, h: it.h };
  let moved = false;
  e.preventDefault();
  const move = (ev) => {
    const dx = (ev.clientX - start.x) / k, dy = (ev.clientY - start.y) / k;
    if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
    if (handle) {
      const minW = it.type === "shape" ? 20 : 60;
      it.w = Math.round(Math.max(minW, start.w + dx));
      it.h = it.type === "image" || (it.type === "shape" && ev.shiftKey) ? Math.round(it.w * (start.h / start.w)) : Math.round(Math.max(it.type === "shape" ? 16 : 40, start.h + dy));
    } else {
      it.x = Math.round(Math.min(SLIDE_W - 40, Math.max(-it.w + 40, start.ex + dx)));
      it.y = Math.round(Math.min(SLIDE_H - 40, Math.max(-it.h + 40, start.ey + dy)));
    }
    styleEl(id);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    if (moved) saveSlideEl(id, { x: it.x, y: it.y, w: it.w, h: it.h });
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function startSlideEditing(id, clickEvent) {
  const it = sdraft.els[id];
  if (!it || it.type !== "text") return;
  if (sEditing && sEditing !== id) stopSlideEditing();
  sSel = id;
  markSelection();
  const d = elDiv(id);
  const inner = d.querySelector(".stext-in");
  sEditing = id;
  d.classList.add("editing");
  inner.contentEditable = "true";
  inner.focus();
  if (clickEvent && document.caretRangeFromPoint) {
    const rg = document.caretRangeFromPoint(clickEvent.clientX, clickEvent.clientY);
    if (rg) { const s = getSelection(); s.removeAllRanges(); s.addRange(rg); }
  }
  inner.oninput = () => { clearTimeout(sHtmlTimer); sHtmlTimer = setTimeout(() => commitHtml(id), 500); };
  inner.onpaste = (ev) => { ev.preventDefault(); document.execCommand("insertText", false, ev.clipboardData.getData("text/plain")); };
  inner.onblur = () => setTimeout(() => { if (sEditing === id && !document.activeElement?.closest?.("#sToolbar")) stopSlideEditing(); }, 0);
}

function commitHtml(id) {
  const d = elDiv(id), it = sdraft.els[id];
  if (!d || !it) return;
  it.html = d.querySelector(".stext-in").innerHTML;
  saveSlideEl(id, { html: it.html });
  updateSlideTitle();
}

function stopSlideEditing() {
  if (!sEditing) return;
  const id = sEditing;
  sEditing = null;
  clearTimeout(sHtmlTimer);
  commitHtml(id);
  const d = elDiv(id);
  if (d) { d.classList.remove("editing"); const inner = d.querySelector(".stext-in"); inner.contentEditable = "false"; inner.onblur = null; }
}

/** O nome do slide na lista é o texto mais alto do slide. */
function updateSlideTitle() {
  const texts = Object.values(sdraft.els).filter((e) => e.type === "text").sort((a, b) => a.y - b.y);
  const tmp = document.createElement("div");
  tmp.innerHTML = texts[0]?.html || "";
  const title = (tmp.textContent || "Slide de texto").trim().slice(0, 80) || "Slide de texto";
  if (room.questions?.[sQid] && room.questions[sQid].title !== title) update(r(`rooms/${code}/questions/${sQid}`), { title });
}

/** Garante que a caixa selecionada está em edição; se não estava, seleciona todo o texto. */
function ensureEditing() {
  const it = selEl();
  if (!it || it.type !== "text") return false;
  if (sEditing !== sSel) {
    startSlideEditing(sSel);
    const inner = elDiv(sSel).querySelector(".stext-in");
    const rg = document.createRange();
    rg.selectNodeContents(inner);
    const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
  }
  return true;
}

function hasTextSelection() {
  if (!sEditing) return false;
  const s = getSelection();
  return s.rangeCount && !s.isCollapsed && elDiv(sEditing)?.contains(s.anchorNode);
}

function applyColor(c) {
  const it = selEl();
  if (it && it.type === "shape") return setShape(isLineShape(it) ? { stroke: c } : { fill: c });
  if (!it || it.type !== "text") return toast("Selecione uma caixa de texto.");
  if (hasTextSelection()) {
    document.execCommand("styleWithCSS", false, true);
    document.execCommand("foreColor", false, c);
    commitHtml(sEditing);
  } else {
    it.color = c;
    styleEl(sSel);
    saveSlideEl(sSel, { color: c });
  }
}

function slideCmd(cmd) {
  const it = selEl();
  const needText = ["bold", "italic", "underline", "ul", "ol", "left", "center", "right"];
  if (cmd === "addText") {
    stopSlideEditing();
    const id = newId();
    sdraft.els[id] = { type: "text", x: 200, y: 360, w: 1200, h: 140, z: maxZ() + 1, size: 48, align: "left", html: "Novo texto" };
    saveSlideEl(id, sdraft.els[id]);
    sSel = id;
    renderCanvas();
    startSlideEditing(id);
    ensureEditingSelectAll(id);
    return;
  }
  if (!it) return toast("Selecione uma caixa primeiro.");
  if (needText.includes(cmd) && it.type !== "text") return toast("Essa opção é para caixas de texto.");
  if (["left", "center", "right"].includes(cmd)) { it.align = cmd; styleEl(sSel); saveSlideEl(sSel, { align: cmd }); return; }
  if (["bold", "italic", "underline", "ul", "ol"].includes(cmd)) {
    ensureEditing();
    document.execCommand("styleWithCSS", false, false);
    document.execCommand({ ul: "insertUnorderedList", ol: "insertOrderedList" }[cmd] || cmd);
    commitHtml(sSel);
    return;
  }
  stopSlideEditing();
  if (cmd === "rot") {
    if (it.type !== "shape") return toast("Girar vale para formas.");
    return setShape({ rot: ((it.rot || 0) + 45) % 360 });
  }
  if (cmd === "front") { it.z = maxZ() + 1; saveSlideEl(sSel, { z: it.z }); renderCanvas(); }
  if (cmd === "back") { it.z = minZ() - 1; saveSlideEl(sSel, { z: it.z }); renderCanvas(); }
  if (cmd === "fill") {
    if (it.type !== "image") return toast("Selecione uma imagem.");
    // encaixa a imagem no slide inteiro, sem distorcer, centralizada
    const ratio = it.h / it.w;
    let w = SLIDE_W, h = Math.round(SLIDE_W * ratio);
    if (h > SLIDE_H) { h = SLIDE_H; w = Math.round(SLIDE_H / ratio); }
    Object.assign(it, { w, h, x: Math.round((SLIDE_W - w) / 2), y: Math.round((SLIDE_H - h) / 2), z: minZ() - 1 });
    saveSlideEl(sSel, { x: it.x, y: it.y, w: it.w, h: it.h, z: it.z });
    renderCanvas();
    return;
  }
  if (cmd === "dup") {
    const id = newId();
    sdraft.els[id] = { ...JSON.parse(JSON.stringify(it)), x: it.x + 40, y: it.y + 40, z: maxZ() + 1 };
    saveSlideEl(id, sdraft.els[id]);
    sSel = id;
    renderCanvas();
  }
  if (cmd === "del") deleteSlideEl();
}

function insertToken(tok) {
  document.getElementById("tokMenu").hidden = true;
  const it = selEl();
  if (!it || it.type !== "text") return toast("Selecione uma caixa de texto e depois escolha o valor.");
  if (sEditing !== sSel) {
    startSlideEditing(sSel);
    const inner = elDiv(sSel).querySelector(".stext-in");
    const rg = document.createRange();
    rg.selectNodeContents(inner);
    rg.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg);
  }
  document.execCommand("insertHTML", false, `<span class="tok" data-tok="${esc(tok)}" contenteditable="false">${tokValue(tok)}</span>&nbsp;`);
  commitHtml(sEditing);
  toast(`Inserido: ${tokLabel(tok)}`);
}

function ensureEditingSelectAll(id) {
  const inner = elDiv(id)?.querySelector(".stext-in");
  if (!inner) return;
  const rg = document.createRange();
  rg.selectNodeContents(inner);
  const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
}

function deleteSlideEl() {
  if (!sSel) return;
  delete sdraft.els[sSel];
  saveSlideEl(sSel, null);
  sSel = null;
  renderCanvas();
  updateSlideTitle();
}

function addImage(file) {
  if (!file.type.startsWith("image/")) return toast("Escolha um arquivo de imagem.");
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    URL.revokeObjectURL(url);
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const cw = Math.round(img.width * scale), ch = Math.round(img.height * scale);
    const cv = document.createElement("canvas");
    cv.width = cw; cv.height = ch;
    cv.getContext("2d").drawImage(img, 0, 0, cw, ch);
    const keepPng = file.type === "image/png" || file.type === "image/svg+xml" || file.type === "image/gif";
    let src = cv.toDataURL(keepPng ? "image/png" : "image/jpeg", 0.85);
    if (src.length > 2_500_000) src = cv.toDataURL("image/jpeg", 0.8); // PNG muito grande: comprime
    stopSlideEditing();
    const w = Math.min(800, cw), h = Math.round(w * (ch / cw));
    const id = newId();
    sdraft.els[id] = { type: "image", x: Math.round((SLIDE_W - w) / 2), y: Math.round((SLIDE_H - Math.min(h, 700)) / 2), w, h, z: maxZ() + 1, src };
    saveSlideEl(id, sdraft.els[id]).catch(() => toast("Imagem grande demais. Tente uma menor."));
    sSel = id;
    renderCanvas();
  };
  img.onerror = () => toast("Não foi possível abrir essa imagem.");
  img.src = url;
}

document.addEventListener("keydown", (e) => {
  if (mode !== "edit" || !document.getElementById("sWrap")) return;
  if (e.key === "Escape" && sEditing) { stopSlideEditing(); return; }
  if (sEditing || e.target.matches("input, textarea, select, [contenteditable=true]")) return;
  if ((e.key === "Delete" || e.key === "Backspace") && sSel) { e.preventDefault(); deleteSlideEl(); }
});

// =====================================================================
//  VISÃO DO APRESENTADOR (notebook) — sempre mostra as respostas ao vivo
// =====================================================================
function buildPv() {
  app.innerHTML = `<div class="stage pv" id="stage">
    <header class="pv-top">
      <div class="brand-logos"><img class="milplan" src="img/milplan-branco.png" alt="Milplan"><span class="sep-v"></span><img class="workshop" src="img/workshop.png" alt="Workshop SMS"></div>
      <div class="pv-chips">
        <span class="pv-badge">VISÃO DO APRESENTADOR</span>
        <span class="pcount">Código <b class="code-hl">${code}</b></span>
        <span id="pCount" class="pcount">👥 0</span>
        <span id="pvResp" class="pcount"></span>
      </div>
      <div class="pv-timer"><small>Cronômetro</small><b id="bigTimer">—</b></div>
    </header>
    <div class="pv-body">
      <section class="pv-main">
        <div class="pv-label"><span class="live-dot"></span> Ao vivo · você sempre vê as respostas
          <select id="pvFilter" class="pv-filter" title="Ver respostas de uma obra"></select>
          <span id="pvStatus" class="pv-status"></span></div>
        <main id="content" class="content"></main>
      </section>
      <aside class="pv-side">
        <div class="pv-card"><h4>A seguir</h4><div id="pvNext"></div></div>
        <div class="pv-card pv-notes-card"><h4>📝 Notas</h4><div id="pvNotes" class="pv-notes"></div></div>
        <div class="pv-card"><h4>Reações nesta tela</h4><div id="pvReacts" class="pv-reacts"></div></div>
      </aside>
    </div>
    <div class="controls" id="controls"></div>
  </div>`;
  bindStage();
}

function pvNextItem() {
  const st = room.state || {};
  const qs = sortedQs();
  const idx = st.qid ? qs.findIndex((q) => q.id === st.qid) : -1;
  const end = hasQuiz() ? { label: "🏆 Ranking" } : { label: "📈 Resumo final" };
  if (st.view === "summary") return { label: "Fim da apresentação" };
  if (st.view === "lobby" || idx === -1) return qs[0] ? { q: qs[0], n: 1 } : { label: "📈 Resumo final" };
  if (st.view === "leaderboard") return qs[idx + 1] ? { q: qs[idx + 1], n: idx + 2 } : { label: "📈 Resumo final" };
  return qs[idx + 1] ? { q: qs[idx + 1], n: idx + 2 } : end;
}

function telaoStatus() {
  const st = room.state || {};
  if (st.view === "lobby" || !st.view) return "No telão: QR code de entrada";
  if (st.view === "leaderboard") return "No telão: ranking";
  if (st.view === "summary") return "No telão: resumo final";
  const q = room.questions?.[st.qid];
  if (!q) return "";
  if (q.type === "slide") return "No telão: slide de texto";
  if (isTimed(q)) {
    if (st.startedAt == null) return "⏸ Aguardando você clicar em ▶ Iniciar";
    if (st.open) return "⏱ Cronômetro rodando · resultados OCULTOS no telão";
    return "✅ Tempo encerrado · resultado visível no telão";
  }
  if (q.type === "qa") return st.open ? "Envio de perguntas aberto" : "Envio de perguntas encerrado";
  return `${st.open ? "Votação aberta" : "Votação encerrada"} · resultados ${st.showResults === false ? "OCULTOS" : "visíveis"} no telão`;
}

function renderPvFilter() {
  const sel = document.getElementById("pvFilter");
  if (!sel) return;
  const locs = sortedLocais();
  sel.style.display = locs.length ? "" : "none";
  const html = `<option value="">📍 Todas as obras</option>${locs.map((l) => `<option value="${esc(l.id)}">📍 ${esc(l.name)}</option>`).join("")}`;
  if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
  if (pvFilter && !room.locais?.[pvFilter]) pvFilter = "";
  const inSummary = room.state?.view === "summary";
  sel.value = inSummary ? room.state?.filter || "" : pvFilter;
  sel.title = inSummary ? "Filtra o resumo no telão também" : "Filtra só a sua tela; o telão mostra todas as obras";
  sel.onchange = () => {
    if (inSummary) update(r(`rooms/${code}/state`), { filter: sel.value || null });
    else { pvFilter = sel.value; queueRender(); }
  };
}

function renderPvSide(online) {
  renderPvFilter();
  const st = room.state || {};
  const q = st.view === "question" ? room.questions?.[st.qid] : null;
  const status = document.getElementById("pvStatus");
  if (status) {
    status.textContent = telaoStatus();
    status.classList.toggle("warn", /OCULTOS|Aguardando/.test(status.textContent));
  }
  const resp = document.getElementById("pvResp");
  if (resp) {
    const n = q && q.type !== "slide" ? countFiltered(st.qid, q.type) : null;
    const base = pvFilter ? Object.values(room.participants || {}).filter((p) => p.on && p.l === pvFilter).length : online;
    resp.textContent = n == null ? "" : q.type === "qa" ? `🙋 ${n} perguntas` : `✍️ ${n} de ${base} responderam${pvFilter ? " (obra filtrada)" : ""}`;
    resp.style.display = n == null ? "none" : "";
  }
  // reações da tela atual
  const where = st.view === "question" && st.qid ? st.qid : st.view || "lobby";
  const counts = Object.fromEntries(REACTIONS.map(([k]) => [k, 0]));
  for (const rc of Object.values(room.reactions || {})) if (rc.q === where && counts[rc.e] != null) counts[rc.e]++;
  const rEl = document.getElementById("pvReacts");
  if (rEl) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    setHtml(rEl, `${REACTIONS.map(([k, e]) => `<span class="pv-react ${counts[k] ? "" : "zero"}">${e}<b>${counts[k]}</b></span>`).join("")}
      ${st.reactions === false ? `<div class="muted small">Reações desligadas no telão</div>` : total ? "" : `<div class="muted small">Nenhuma reação ainda</div>`}`);
  }
  // "a seguir" e notas só mudam quando muda a tela
  const nx = pvNextItem();
  const key = JSON.stringify([st.view, st.qid, nx.q?.id, nx.q?.title, nx.q?.type === "slide" ? room.slides?.[nx.q.id] : 0, room.notes?.[st.qid], nx.label]);
  if (key === lastPvSideKey) return;
  lastPvSideKey = key;
  const nEl = document.getElementById("pvNext");
  if (nEl) {
    if (nx.q) {
      const subs = subsOf(nx.q);
      nEl.innerHTML = `<div class="pv-next-type">${nx.n}. ${TYPES[nx.q.type]?.icon || ""} ${TYPES[nx.q.type]?.label || ""}${isTimed(nx.q) ? ` · ⏱ ${nx.q.time}s` : ""}</div>
        ${nx.q.type === "slide"
          ? `<div class="pv-thumb"><div class="slide-fit">${slideInnerHtml(room.slides?.[nx.q.id])}</div></div>`
          : subs.map((sq) => `<div class="pv-next-title">${esc(sq.title)}</div>`).join("")}`;
    } else nEl.innerHTML = `<div class="pv-next-title">${nx.label}</div>`;
  }
  const notesEl = document.getElementById("pvNotes");
  if (notesEl) {
    const txt = st.view === "question" ? room.notes?.[st.qid] : "";
    notesEl.innerHTML = txt ? esc(txt).replace(/\n/g, "<br>") : `<span class="muted">Sem notas para esta tela. Escreva no editor, no campo "Notas do apresentador".</span>`;
  }
  fitSlides();
}

// =====================================================================
//  REAÇÕES AO VIVO — emojis flutuando no telão
// =====================================================================
function handleReactions() {
  const all = room.reactions || {};
  if (!seenReactions) { seenReactions = new Set(Object.keys(all)); return; }
  for (const [id, rc] of Object.entries(all)) {
    if (seenReactions.has(id)) continue;
    seenReactions.add(id);
    if (!pv && room.state?.reactions !== false && Math.abs(serverNow() - Number(rc.t || 0)) < 15000) floatReaction(REACT_EMOJI[rc.e]);
  }
}

function floatReaction(emoji) {
  const layer = document.getElementById("reactLayer");
  if (!layer || !emoji || layer.childElementCount > 45) return;
  const el = document.createElement("span");
  el.className = "react-float";
  el.textContent = emoji;
  el.style.left = `${82 + Math.random() * 14}%`;
  el.style.setProperty("--dx", `${Math.round((Math.random() - 0.5) * 160)}px`);
  el.style.setProperty("--d", `${3.6 + Math.random() * 1.6}s`);
  el.style.fontSize = `${2.6 + Math.random() * 1.4}rem`;
  el.addEventListener("animationend", () => el.remove());
  layer.appendChild(el);
}

// =====================================================================
//  SEQUÊNCIAS + CLASSIFICAÇÃO COM GABARITO + RESULTADO/REVOTAÇÃO
// =====================================================================
const DIV_LIMIT = 0.5; // 50% ou mais de votos diferentes do gabarito = divergência
const sortedSeqs = () => Object.entries(room?.seqs || {}).map(([id, s]) => ({ id, ...s })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const seqCats = (sid) => { const o = toArray(room?.seqs?.[sid]?.options).filter(Boolean); return o.length ? o : DEFAULT_CATEGORIES; };
const seqColor = (sid) => { const i = sortedSeqs().findIndex((s) => s.id === sid); return COLORS[(i < 0 ? 0 : i + 4) % COLORS.length]; };
const withOpts = (q) => (q && q.type === "classify" ? { ...q, _opts: seqCats(q.seq) } : q);
const pct = (x) => `${Math.round(x * 100)}%`;

function firstSeqOrCreate(upd) {
  const first = sortedSeqs()[0];
  if (first) return first.id;
  const id = push(r(`rooms/${code}/seqs`)).key;
  upd[`seqs/${id}`] = { name: "Bloco 1", order: 1, options: DEFAULT_CATEGORIES };
  return id;
}

// ----- caixa "Sequências" no editor -----
let lastSeqKey = "";
function renderSeqs() {
  const box = document.getElementById("seqBox");
  if (!box) return;
  const seqs = sortedSeqs();
  const counts = {};
  Object.values(room.questions || {}).forEach((q) => { if (q.seq) counts[q.seq] = (counts[q.seq] || 0) + 1; });
  const key = JSON.stringify([seqs, counts]);
  if (key === lastSeqKey || document.activeElement?.matches?.("#seqBox .seq-in")) return;
  lastSeqKey = key;
  const draftName = document.querySelector("#seqAdd input")?.value || "";
  box.innerHTML = `
    <div class="loc-head"><b>📂 Blocos</b><span class="muted small">${seqs.length}</span></div>
    <p class="loc-note">Grupos de perguntas com resultado próprio (ex.: "Ações menos aderentes"). A 2ª linha é o modelo de opções: já vem preenchido nas perguntas novas do bloco.</p>
    <div class="loc-list">${seqs.map((s) => `
      <div class="seq-row" style="--c:${seqColor(s.id)}">
        <div class="loc-row">
          <input class="input small-in seq-in" data-seqname="${esc(s.id)}" value="${esc(s.name)}" maxlength="50" title="Nome do bloco">
          <span class="loc-count" title="itens neste bloco">${counts[s.id] || 0} ${(counts[s.id] || 0) === 1 ? "item" : "itens"}</span>
          <button class="icon-btn" data-seqdel="${esc(s.id)}" title="Remover bloco">✕</button>
        </div>
        <input class="input small-in seq-in seq-cats" data-seqopts="${esc(s.id)}" value="${esc(seqCats(s.id).join("; "))}" title="Modelo de opções, separadas por ponto e vírgula">
        <div class="norev-row"><span class="muted small" title="Pergunta divergente com este gabarito aparece em vermelho, mas não vai para a revotação">🚫 Não revota:</span>${seqCats(s.id).map((c) => `<button class="norev-chip ${seqNorev(s.id).includes(normTxt(c)) ? "on" : ""}" data-norev="${esc(s.id)}" data-opt="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      </div>`).join("")}</div>
    <form class="loc-add" id="seqAdd"><input class="input small-in" placeholder="Novo bloco" maxlength="50" value="${esc(draftName)}"><button class="btn ghost small">+ Criar</button></form>`;
  box.querySelectorAll("[data-seqname]").forEach((inp) => (inp.onchange = () => {
    const v = inp.value.trim();
    if (v) update(r(`rooms/${code}/seqs/${inp.dataset.seqname}`), { name: v }); else inp.value = room.seqs?.[inp.dataset.seqname]?.name || "";
  }));
  box.querySelectorAll("[data-seqopts]").forEach((inp) => (inp.onchange = () => {
    const sid = inp.dataset.seqopts;
    const opts = inp.value.split(/[;\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 8);
    if (opts.length < 2) { toast("Use pelo menos 2 opções, separadas por ponto e vírgula."); inp.value = seqCats(sid).join("; "); return; }
    set(r(`rooms/${code}/seqs/${sid}/options`), opts);
    toast("Modelo salvo: vale para as próximas perguntas criadas neste bloco.");
  }));
  box.onfocusout = (e) => { if (e.target.matches?.(".seq-in")) setTimeout(renderSeqs, 150); }; // atualiza o que ficou pendente enquanto digitava
  box.querySelectorAll("[data-norev]").forEach((b) => (b.onclick = () => {
    const sid = b.dataset.norev, t = normTxt(b.dataset.opt);
    const cur = seqNorev(sid);
    const next = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t];
    update(r(`rooms/${code}/seqs/${sid}`), { norevSet: true, norev: next.length ? next : null });
  }));
  box.querySelectorAll("[data-seqdel]").forEach((b) => (b.onclick = () => {
    const sid = b.dataset.seqdel;
    if (!confirm(`Remover o bloco "${room.seqs?.[sid]?.name}"? As perguntas dele continuam, mas ficam fora de bloco.`)) return;
    const upd = { [`seqs/${sid}`]: null };
    Object.entries(room.questions || {}).forEach(([id, q]) => { if (q.seq === sid) upd[`questions/${id}/seq`] = null; });
    update(r(`rooms/${code}`), upd);
  }));
  document.getElementById("seqAdd").onsubmit = (e) => {
    e.preventDefault();
    const inp = e.target.querySelector("input");
    const v = inp.value.trim();
    if (!v) return;
    const cur = sortedSeqs();
    const order = cur.length ? Math.max(...cur.map((s) => s.order || 0)) + 1 : 1;
    set(push(r(`rooms/${code}/seqs`)), { name: v, order, options: DEFAULT_CATEGORIES });
    inp.value = "";
    lastSeqKey = "";
  };
}

function seqSelect(id, current, allowNone) {
  const seqs = sortedSeqs();
  return `<select class="input" id="${id}">${allowNone ? `<option value="">— Fora de bloco —</option>` : ""}${seqs.map((s) => `<option value="${esc(s.id)}" ${s.id === current ? "selected" : ""}>📂 ${esc(s.name)}</option>`).join("")}</select>`;
}

// ----- formulário: classificação (até 3 ações + gabarito oficial) -----
function renderClassifyForm(el) {
  const cats = seqCats(draft.seq);
  const off = toArray(room.answers?.[selectedQid]);
  const timed = Number(draft.time) > 0;
  const missing = draft.items.some((_, k) => !(Number(off[k]) >= 0));
  el.innerHTML = `<div class="panel form">
    <div class="type-tag">${TYPES.classify.icon} ${TYPES.classify.label}${draft.round === 2 ? " · 2ª rodada (revotação)" : ""}</div>
    <label class="lbl">Sequência</label>
    ${seqSelect("cSeq", draft.seq, false)}
    <div class="cat-chips">${cats.map((c, i) => `<span class="cat-chip" style="--c:${CAT_COLORS[i % CAT_COLORS.length]}">${esc(c)}</span>`).join("")}<span class="muted small">← categorias da sequência (edite na caixa 📂 Sequências)</span></div>
    ${draft.items.map((it, k) => `
      <div class="sub-block">
        <div class="sub-head"><b>Ação ${k + 1}</b>${draft.items.length > 1 ? `<button class="btn ghost small danger" data-idel="${k}">Remover</button>` : ""}</div>
        <textarea class="input q-title-input" ${k === 0 ? `id="qTitle"` : ""} data-item="${k}" rows="2" maxlength="200">${esc(it.text)}</textarea>
        <label class="lbl">Gabarito oficial <span class="muted small">(escondido da plateia até o resultado)</span></label>
        <div class="off-row">${cats.map((c, i) => `<label class="off-opt ${Number(off[k]) === i ? "on" : ""}" style="--c:${CAT_COLORS[i % CAT_COLORS.length]}">
          <input type="radio" name="off${k}" value="${i}" ${Number(off[k]) === i ? "checked" : ""}> ${esc(c)}</label>`).join("")}</div>
      </div>`).join("")}
    ${draft.items.length < 3 ? `<button class="btn ghost add-sub" id="addItem">+ Adicionar ação neste slide (${draft.items.length}/3)</button>` : ""}
    ${missing ? `<p class="warn-box">⚠️ Marque o gabarito oficial de todas as ações, senão elas ficam fora do cálculo de divergência.</p>` : ""}
    <label class="check"><input type="checkbox" id="cLive" ${draft.live ? "checked" : ""}> 📊 Mostrar os votos ao vivo no telão <span class="muted small">(desmarcado: o telão mostra só quantos já responderam)</span></label>
    <label class="check"><input type="checkbox" id="qAbstain" ${draft.abstain ? "checked" : ""}> 🤐 Permitir "${ABSTAIN_LABEL}" <span class="muted small">(fica fora das porcentagens; aparece contada à parte)</span></label>
    <div class="timer-cfg">
      <label class="check"><input type="checkbox" id="useTimer" ${timed ? "checked" : ""}> ⏱️ Usar cronômetro</label>
      ${timed ? `<span class="row-inline"><input type="number" class="input short" id="time" min="5" max="600" value="${draft.time}"> segundos</span>` : ""}
    </div>
    ${notesField()}
    <p class="hint">💡 A plateia classifica as ${draft.items.length} ações (todas obrigatórias). O gabarito só aparece no item <b>📊 Resultado da sequência</b>, onde ações com <b>50% ou mais</b> de votos diferentes do oficial ficam destacadas e podem ser revotadas.</p>
    <div class="form-foot"><button class="btn primary" id="presentThis">▶ Apresentar a partir desta</button></div>
  </div>`;
  const syncTitle = () => { draft.title = draft.items.map((it) => it.text.trim()).filter(Boolean).join(" · ").slice(0, 200) || "Classificação"; };
  document.getElementById("cSeq").onchange = (e) => { draft.seq = e.target.value; save(true); renderForm(); };
  el.querySelectorAll("[data-item]").forEach((t) => (t.oninput = () => { draft.items[Number(t.dataset.item)].text = t.value; syncTitle(); save(); }));
  el.querySelectorAll(".off-row input").forEach((rd) => (rd.onchange = () => {
    const k = Number(rd.name.slice(3));
    const arr = draft.items.map((_, j) => (Number(off[j]) >= 0 ? Number(off[j]) : -1));
    arr[k] = Number(rd.value);
    off[k] = arr[k];
    set(r(`rooms/${code}/answers/${selectedQid}`), arr);
    rd.closest(".off-row").querySelectorAll(".off-opt").forEach((l) => l.classList.toggle("on", l.contains(rd)));
    if (!draft.items.some((_, j) => !(Number(arr[j]) >= 0))) el.querySelector(".warn-box")?.remove();
  }));
  el.querySelectorAll("[data-idel]").forEach((b) => (b.onclick = () => {
    const k = Number(b.dataset.idel);
    draft.items.splice(k, 1);
    const arr = toArray(room.answers?.[selectedQid]).map(Number);
    arr.splice(k, 1);
    set(r(`rooms/${code}/answers/${selectedQid}`), arr.length ? arr : null);
    syncTitle(); save(true); renderForm();
  }));
  const add = document.getElementById("addItem");
  if (add) add.onclick = () => {
    draft.items.push({ text: `Ação ${draft.items.length + 1}` });
    const arr = draft.items.map((_, j) => (Number(off[j]) >= 0 ? Number(off[j]) : -1));
    set(r(`rooms/${code}/answers/${selectedQid}`), arr);
    syncTitle(); save(true); renderForm();
  };
  document.getElementById("cLive").onchange = (e) => { draft.live = e.target.checked; save(true); };
  document.getElementById("useTimer").onchange = (e) => { draft.time = e.target.checked ? 60 : 0; save(true); renderForm(); };
  const time = document.getElementById("time");
  if (time) time.oninput = () => { draft.time = Math.min(600, Math.max(5, Number(time.value) || 60)); save(); };
  document.getElementById("presentThis").onclick = () => startPresent(selectedQid);
}

// ----- formulário: resultado da sequência -----
function renderResultForm(el) {
  const st = draft.seq ? seqStats(draft.seq, { all: true }) : null;
  const round = Number(draft.round || 1);
  el.innerHTML = `<div class="panel form">
    <div class="type-tag">${TYPES.result.icon} ${TYPES.result.label} · ${round === 2 ? "2ª rodada" : "1ª rodada"}</div>
    <label class="lbl">Bloco</label>
    ${seqSelect("rSeq", draft.seq, false)}
    ${st ? `<div class="res-preview">
      <span><b>${st.rows.length}</b> perguntas com gabarito</span><span><b>${st.voters}</b> votantes</span>
      <span><b>${st.div1.length}</b> com divergência até agora</span>
      ${round === 2 ? `<span><b>${st.semConsenso.length}</b> mantêm o definido</span>` : ""}
    </div>` : ""}
    ${st && !st.rows.length ? `<p class="warn-box">⚠️ Nenhuma pergunta deste bloco está marcada "✅ Confrontar com o gabarito".</p>` : ""}
    ${notesField()}
    <p class="hint">💡 ${round === 2
      ? "Mostra as perguntas revotadas com a divergência da 1ª e da 2ª rodada. As que continuarem com 50% ou mais de divergência ficam em vermelho como <b>mantém como definido</b>."
      : "Entram só as perguntas do bloco marcadas <b>✅ Confrontar com o gabarito</b>. No telão: a resposta oficial e a % de votos; as que tiverem <b>50% ou mais</b> de votos diferentes da oficial ficam em vermelho (10 por página, passe com as setas). O botão <b>↻ Revotar divergentes</b> cria a 2ª rodada logo depois deste item."}</p>
    <div class="form-foot"><button class="btn primary" id="presentThis">▶ Apresentar a partir deste</button></div>
  </div>`;
  document.getElementById("rSeq").onchange = (e) => { draft.seq = e.target.value; save(true); renderForm(); };
  document.getElementById("presentThis").onclick = () => startPresent(selectedQid);
}

// ----- cálculo da divergência -----
/** Estatísticas de uma sequência. opts.all ignora o filtro de obra; opts.local calcula só para uma obra. */
const normTxt = (t) => String(t || "").trim().toLowerCase();
/** Respostas oficiais que não vão para revotação (padrão: as que contêm "anual"). */
function seqNorev(sid) {
  const s = room.seqs?.[sid];
  if (s?.norevSet) return toArray(s.norev).map(normTxt);
  return seqCats(sid).filter((t) => /anual/i.test(t)).map(normTxt);
}

function seqStats(sid, opts = {}) {
  const filt = opts.local !== undefined ? opts.local : opts.all ? "" : activeFilter();
  const pass = (uid) => !filt || room.participants?.[uid]?.l === filt;
  const qs = sortedQs().filter((q) => isChoiceLike(q) && q.seq === sid);
  const r1 = [], r2map = {};
  const voters1 = new Set();
  const norevList = seqNorev(sid);
  for (const q of qs) {
    const subs = subsOf(withOpts(q));
    const off = toArray(room.answers?.[q.id]);
    const resps = Object.entries(room.responses?.[q.id] || {}).filter(([u]) => pass(u));
    subs.forEach((sq, k) => {
      if (q.type !== "classify" && !(sq.confront && !sq.multi)) return; // só as perguntas confrontadas
      const options = sq.options;
      const counts = options.map(() => 0);
      let voters = 0, abst = 0;
      for (const [u, rsp] of resps) {
        const v = Number(subAnswer(rsp, k));
        if (v === -1) { abst++; if (q.round !== 2) voters1.add(u); continue; }
        if (!(v >= 0) || counts[v] == null) continue;
        counts[v]++; voters++;
        if (q.round !== 2) voters1.add(u);
      }
      const o = Number(off[k]);
      const valid = o >= 0 && o < options.length;
      const div = voters && valid ? (voters - counts[o]) / voters : 0;
      const row = { qid: q.id, k, text: sq.title || "", rtext: sq.rtext || "", options, official: valid ? o : -1, counts, voters, abst, div, divergent: voters > 0 && valid && div >= DIV_LIMIT,
        norev: valid && norevList.includes(normTxt(options[o])) };
      if (q.round === 2) { const ref = toArray(q.refs)[k]; if (ref) r2map[ref] = row; }
      else r1.push({ ...row, ref: `${q.id}:${k}` });
    });
  }
  r1.forEach((row, i) => { row.n = i + 1; row.r2 = r2map[row.ref] || null; });
  const div1 = r1.filter((x) => x.divergent);
  const revotable = div1.filter((x) => !x.norev);
  const revoted = div1.filter((x) => x.r2 && x.r2.voters > 0);
  const same = r1.length && r1.every((x) => JSON.stringify(x.options) === JSON.stringify(r1[0].options));
  return {
    cats: same ? r1[0].options : seqCats(sid), sharedCats: !!same, rows: r1, div1, revotable, revoted,
    semConsenso: revoted.filter((x) => x.r2.divergent),
    resolved: revoted.filter((x) => !x.r2.divergent),
    voters: voters1.size,
    voted: r1.filter((x) => x.voters > 0 && x.official >= 0),
  };
}

const resPageCount = {};
const RES_W = 1640, RES_H = 800;
/** Nº de páginas do resultado: calculado ao desenhar, pelo que cabe de verdade na tela. */
function resultPages(q) {
  return resPageCount[q?.id ?? room.state?.qid] || 1;
}
/** Não repete a numeração quando o título já começa com número ("01 - …"). */
const rowNum = (x) => (/^\s*\d/.test(x.text || "") ? "" : String(x.n).padStart(2, "0"));

function stackBar(row, cats) {
  if (!row.voters) return `<div class="votebar empty">sem votos</div>`;
  return `<div class="votebar">${row.counts.map((c, i) => c ? `<span style="width:${(c / row.voters) * 100}%;background:${CAT_COLORS[i % CAT_COLORS.length]}" title="${esc(cats[i])}: ${c} (${pct(c / row.voters)})">${c / row.voters >= 0.12 ? pct(c / row.voters) : ""}</span>` : "").join("")}</div>`;
}
const offChip = (o, cats) => (o >= 0 ? `<span class="off-chip" style="--c:${CAT_COLORS[o % CAT_COLORS.length]}">${esc(cats[o])}</span>` : `<span class="muted small">sem gabarito</span>`);

// ----- telão: resultado -----
function fillResult(q, st) {
  const el = document.getElementById("resView");
  if (!el) return;
  const round = Number(q.round || 1);
  const S = seqStats(q.seq);
  const name = room.seqs?.[q.seq]?.name || "Bloco";
  const legend = `<div class="res-legend">${S.sharedCats ? S.cats.map((c, i) => `<span><i style="background:${CAT_COLORS[i % CAT_COLORS.length]}"></i>${esc(c)}</span>`).join("") : ""}<span class="res-rule">Divergência = votos diferentes do gabarito · destaque a partir de 50% · abstenções ficam fora do cálculo</span></div>`;
  const f = activeFilter();
  const ftag = f ? `<span class="filter-tag">📍 ${esc(localName(f))}</span>` : "";
  const abstTxt = (x) => (x.abst ? `<div class="abst-mini">${x.voters} votos · ${x.abst} ${x.abst === 1 ? "abstenção" : "abstenções"}</div>` : "");
  const grp = (cls, label, n, cols) => ({ head: true, label, html: (cont) => `<tr class="grp ${cls}"><td colspan="${cols}">${label} <span class="grp-n">${n}</span>${cont ? ` <span class="grp-cont">(continuação)</span>` : ""}</td></tr>` });
  let head, thead, items = [], tcls = "res-table", cols;
  if (round === 1) {
    cols = 5;
    const consenso = S.voted.length ? 1 - S.voted.filter((x) => x.divergent).length / S.voted.length : 0;
    head = `<div><div class="seq-tag" style="--c:${seqColor(q.seq)}">📂 ${esc(name)}</div><h1 class="qtitle">Gabarito oficial × votação ${ftag}</h1></div>
      <div class="kpis">
        <div class="kpi"><b>${S.voters}</b><span>votantes</span></div>
        <div class="kpi"><b>${S.rows.length}</b><span>perguntas</span></div>
        <div class="kpi bad"><b>${S.div1.length}</b><span>com divergência</span></div>
        <div class="kpi"><b>${pct(consenso)}</b><span>de consenso</span></div>
      </div>`;
    thead = `<thead><tr><th></th><th class="l">Pergunta</th><th>Gabarito oficial</th><th class="l">Votos da sala</th><th>Divergência</th></tr></thead>`;
    const row = (x) => `<tr class="${x.divergent ? "div" : ""}">
        <td class="n">${rowNum(x)}</td>
        <td class="a">${esc(x.text)}</td>
        <td class="c">${offChip(x.official, x.options)}</td>
        <td class="v">${stackBar(x, x.options)}${abstTxt(x)}</td>
        <td class="d">${x.voters && x.official >= 0 ? `<b>${pct(x.div)}</b>${x.divergent ? `<span class="div-badge">⚠ divergência${x.norev ? " · não revota" : ""}</span>` : ""}` : "–"}</td>
      </tr>`;
    const g = [
      ["bad", "⚠ Com divergência", S.rows.filter((x) => x.divergent)],
      ["ok", "✓ Com consenso", S.rows.filter((x) => !x.divergent && x.voters > 0 && x.official >= 0)],
      ["wait", "Aguardando votos", S.rows.filter((x) => !x.divergent && !(x.voters > 0 && x.official >= 0))],
    ];
    for (const [cls, label, list] of g) if (list.length) { items.push(grp(cls, label, list.length, cols)); list.forEach((x) => items.push({ html: () => row(x) })); }
    if (!items.length) items.push({ html: () => `<tr><td colspan="5" class="waiting">Nenhuma pergunta marcada "Confrontar com o gabarito" neste bloco.</td></tr>` });
  } else {
    cols = 7; tcls += " r2";
    head = `<div><div class="seq-tag" style="--c:${seqColor(q.seq)}">📂 ${esc(name)} · 2ª rodada</div><h1 class="qtitle">Resultado da revotação ${ftag}</h1></div>
      <div class="kpis">
        <div class="kpi"><b>${S.revotable.length}</b><span>revotadas</span></div>
        <div class="kpi ok"><b>${S.resolved.length}</b><span>chegaram a consenso</span></div>
        <div class="kpi bad"><b>${S.semConsenso.length}</b><span>mantêm o definido</span></div>
      </div>`;
    thead = `<thead><tr><th></th><th class="l">Pergunta</th><th>Gabarito oficial</th><th>1ª rodada</th><th class="l">Votos na 2ª rodada</th><th>2ª rodada</th><th>Situação</th></tr></thead>`;
    const row = (x) => {
      const r2 = x.r2;
      const sit = x.norev ? `<span class="sit bad">⚠ Não revotada</span>` : !r2 || !r2.voters ? `<span class="muted">aguardando</span>` : r2.divergent ? `<span class="sit bad">⚠ Mantém como definido</span>` : `<span class="sit ok">✅ Consenso</span>`;
      return `<tr class="${x.norev || (r2 && r2.voters && r2.divergent) ? "div" : ""}">
        <td class="n">${rowNum(x)}</td><td class="a">${esc(x.text)}</td>
        <td class="c">${offChip(x.official, x.options)}</td><td class="d">${pct(x.div)}</td>
        <td class="v">${r2 ? stackBar(r2, x.options) : `<div class="votebar empty">—</div>`}${r2 ? abstTxt(r2) : ""}</td>
        <td class="d"><b>${r2 && r2.voters ? pct(r2.div) : "–"}</b></td><td class="c">${sit}</td></tr>`;
    };
    const voted = (x) => x.r2 && x.r2.voters > 0;
    const g = [
      ["bad", "⚠ Mantém como definido", S.revotable.filter((x) => voted(x) && x.r2.divergent)],
      ["ok", "✓ Chegaram a consenso", S.revotable.filter((x) => voted(x) && !x.r2.divergent)],
      ["bad", "⚠ Divergente · não revota", S.div1.filter((x) => x.norev)],
      ["wait", "Aguardando votos", S.revotable.filter((x) => !voted(x))],
    ];
    for (const [cls, label, list] of g) if (list.length) { items.push(grp(cls, label, list.length, cols)); list.forEach((x) => items.push({ html: () => row(x) })); }
    if (!items.length) items.push({ html: () => `<tr><td colspan="7" class="waiting">Nenhuma pergunta com divergência na 1ª rodada.</td></tr>` });
  }

  // tela de tamanho fixo (igual no notebook e no projetor), ajustada ao espaço disponível
  if (!el.querySelector(".res-canvas")) {
    el.innerHTML = `<div class="res-fit"><div class="res-box"><div class="res-canvas">
      <div class="res-head" id="resHead"></div>
      <div class="res-body" id="resBody"></div>
      <div class="res-foot" id="resFoot"></div></div></div></div>`;
    fitSlides();
  }
  setHtml(document.getElementById("resHead"), head);
  const foot = (pageTxt) => `${legend}${pageTxt}`;
  const footEl = document.getElementById("resFoot");
  setHtml(footEl, foot(`<span class="res-page">Página 1 de 1</span>`));

  // mede cada linha e monta as páginas com o que cabe de verdade
  const body = document.getElementById("resBody");
  const m = document.createElement("div");
  m.className = "res-measure";
  m.innerHTML = `<table class="${tcls}">${thead}<tbody>${items.map((it) => it.html(false)).join("")}</tbody></table>`;
  body.appendChild(m);
  const SP = 6; // espaço entre linhas (border-spacing)
  const hs = [...m.querySelectorAll("tbody > tr")].map((tr) => tr.offsetHeight + SP);
  const avail = body.clientHeight - m.querySelector("thead").offsetHeight - SP * 2;
  m.remove();
  const pages = [];
  let cur = [], used = 0, lastHead = null;
  const flush = () => { if (cur.length) pages.push(cur); cur = []; used = 0; };
  items.forEach((it, i) => {
    const h = hs[i] || 40;
    if (it.head) {
      lastHead = { it, h };
      if (cur.length) flush(); // divergentes e consenso nunca dividem a mesma página
      cur.push(it.html(false)); used += h;
      return;
    }
    if (cur.length && used + h > avail && cur.some((x) => !x.startsWith('<tr class="grp'))) {
      flush();
      if (lastHead) { cur.push(lastHead.it.html(true)); used += lastHead.h; }
    }
    cur.push(it.html(false)); used += h;
  });
  flush();
  const total = Math.max(1, pages.length);
  const page = Math.min(Number(st.page || 0), total - 1);
  setHtml(body, `<table class="${tcls}">${thead}<tbody>${(pages[page] || []).join("")}</tbody></table>`);
  setHtml(footEl, foot(total > 1 ? `<span class="res-page">Página ${page + 1} de ${total}</span>` : ""));
  if (resPageCount[st.qid] !== total) { resPageCount[st.qid] = total; renderControls(); }
}

// ----- revotação: cria a 2ª rodada logo depois do resultado -----
async function createRevote() {
  const st = room.state || {};
  const res = room.questions?.[st.qid];
  if (!res || res.type !== "result") return;
  const S = seqStats(res.seq, { all: true });
  if (!S.revotable.length) return toast(S.div1.length ? "As divergentes têm gabarito que não vai para revotação." : "Nenhuma pergunta com divergência para revotar.");
  const existing = Object.entries(room.questions || {}).filter(([, q]) => q.auto === st.qid).map(([id]) => id);
  if (existing.length && !confirm("Já existe uma revotação deste bloco. Refazer apaga os votos dela. Continuar?")) return;
  const upd = {};
  existing.forEach((id) => Object.assign(upd, { [`questions/${id}`]: null, [`answers/${id}`]: null, [`responses/${id}`]: null, [`runs/${id}`]: null, [`notes/${id}`]: null }));
  const chunks = [];
  for (let i = 0; i < S.revotable.length; i += 3) chunks.push(S.revotable.slice(i, i + 3));
  // opções da revotação: as mais votadas, no mínimo 2 (empates entram juntos)
  const topOpts = (x) => {
    const idx = x.options.map((_, i) => i).sort((a, b) => x.counts[b] - x.counts[a] || a - b);
    const second = x.counts[idx[1]] || 0;
    let a = second > 0 ? idx.filter((i) => x.counts[i] >= second) : [idx[0], x.official >= 0 && x.official !== idx[0] ? x.official : idx.find((i) => i !== idx[0])];
    a = [...new Set(a)].filter((i) => i != null).sort((p, q) => p - q);
    return a.length >= x.options.length ? null : a;
  };
  const withAllow = (obj, x) => { const a = topOpts(x); if (a) obj.allow = a; return obj; };
  const created = chunks.map((chunk) => {
    const id = push(r(`rooms/${code}/questions`)).key;
    upd[`answers/${id}`] = chunk.map((x) => x.official);
    const [first, ...rest] = chunk;
    const data = withAllow({
      type: "choice", seq: res.seq, round: 2, auto: st.qid, live: false, multi: false, confront: true,
      title: first.text, options: [...first.options],
      ...(first.rtext ? { note: first.rtext } : {}),
      extra: rest.map((x) => withAllow({ title: x.text, options: [...x.options], multi: false, confront: true, ...(x.rtext ? { note: x.rtext } : {}) }, x)),
      refs: chunk.map((x) => x.ref),
    }, first);
    if (chunk.some((x) => room.questions?.[x.qid]?.abstain)) data.abstain = true;
    return { id, data };
  });
  const r2id = push(r(`rooms/${code}/questions`)).key;
  created.push({ id: r2id, data: { type: "result", seq: res.seq, round: 2, auto: st.qid, title: "Resultado da revotação" } });
  const list = sortedQs().filter((q) => !existing.includes(q.id));
  const at = list.findIndex((q) => q.id === st.qid);
  list.splice(at + 1, 0, ...created.map((c) => ({ id: c.id, _new: c.data })));
  list.forEach((q, k) => {
    if (q._new) upd[`questions/${q.id}`] = { ...q._new, order: k + 1 };
    else if ((q.order ?? 0) !== k + 1) upd[`questions/${q.id}/order`] = k + 1;
  });
  await update(r(`rooms/${code}`), upd);
  toast(`2ª rodada criada: ${S.revotable.length} pergunta(s) em ${chunks.length} slide(s).`);
  setState({ view: "question", qid: created[0].id, open: true, showResults: room.state?.showResults !== false });
}

// ----- resumo final: um cartão por sequência -----
function seqSummaryCards() {
  return sortedSeqs().map((s) => {
    const S = seqStats(s.id);
    if (!S.rows.length) return "";
    const locs = sortedLocais();
    const byLocal = locs.map((l) => {
      const L = seqStats(s.id, { local: l.id });
      return { name: l.name, div: L.div1.length, base: L.voted.length };
    }).filter((x) => x.base > 0).sort((a, b) => b.div / b.base - a.div / a.base);
    const list = (S.revoted.length ? S.semConsenso : S.div1).slice(0, 8);
    return `<div class="dcard wide seq-card" style="--c:${seqColor(s.id)}">
      <div class="dcard-head"><span class="q-num">📂</span><h3>${esc(s.name)}</h3><span class="dcount">${S.voters} votantes</span></div>
      <div class="seq-kpis">
        <div><b>${S.rows.length}</b><span>perguntas com gabarito</span></div>
        <div class="bad"><b>${S.div1.length}</b><span>divergentes na 1ª rodada</span></div>
        <div class="ok"><b>${S.resolved.length}</b><span>resolvidas na 2ª rodada</span></div>
        <div class="bad"><b>${S.semConsenso.length}</b><span>mantêm o definido</span></div>
      </div>
      ${list.length ? `<div class="seq-list"><h4>${S.revoted.length ? "Mantêm como definido (divergência na revotação)" : "Com divergência"}</h4><ul>${list.map((x) => `<li>${rowNum(x) ? `<b>${rowNum(x)}</b> ` : ""}${esc(x.text)} <span class="muted">· oficial: ${esc(x.options[x.official] || "–")}</span></li>`).join("")}</ul></div>` : `<p class="muted">Nenhuma divergência. 🎉</p>`}
      ${byLocal.length ? `<div class="seq-list"><h4>Divergência por obra (1ª rodada)</h4><div class="hbars">${byLocal.map((x, i) => `<div class="hbar"><div class="hbar-top"><span>${esc(x.name)}</span><b>${x.div} de ${x.base} perguntas (${pct(x.div / x.base)})</b></div><div class="hbar-track"><div class="hbar-fill" style="width:${(x.div / x.base) * 100}%;background:${COLORS[i % COLORS.length]}"></div></div></div>`).join("")}</div></div>` : ""}
    </div>`;
  }).join("");
}

// ----- CSV das sequências (uma linha por ação e rodada, com divergência por obra) -----
function exportSeqCsv() {
  const locs = sortedLocais();
  const rows = [["Bloco", "Rodada", "Nº", "Pergunta", "Gabarito oficial", "Votantes", "Abstenções", "Votos por categoria", "% divergência", "Situação", ...locs.map((l) => `% divergência · ${l.name}`)]];
  for (const s of sortedSeqs()) {
    const S = seqStats(s.id, { all: true });
    const L = Object.fromEntries(locs.map((l) => [l.id, seqStats(s.id, { local: l.id })]));
    const votes = (x) => x.options.map((c, i) => `${c}: ${x.counts[i]}`).join(" | ");
    for (const x of S.rows) {
      const sit = !x.voters || x.official < 0 ? "" : x.divergent ? (x.norev ? `Divergente, não revotada (${x.options[x.official]})` : x.r2 && x.r2.voters ? "Divergente → revotada" : "Divergente") : "Consenso";
      rows.push([s.name, "1ª", x.n, x.text, x.options[x.official] || "", x.voters, x.abst, votes(x), x.voters && x.official >= 0 ? pct(x.div) : "", sit,
        ...locs.map((l) => { const y = L[l.id].rows.find((z) => z.ref === x.ref); return y && y.voters && y.official >= 0 ? pct(y.div) : ""; })]);
    }
    for (const x of S.div1) {
      const r2 = x.r2;
      if (!r2) continue;
      rows.push([s.name, "2ª", x.n, x.text, x.options[x.official] || "", r2.voters, r2.abst, votes(r2), r2.voters ? pct(r2.div) : "", r2.voters ? (r2.divergent ? "Mantém como definido" : "Consenso") : "",
        ...locs.map((l) => { const y = L[l.id].rows.find((z) => z.ref === x.ref)?.r2; return y && y.voters ? pct(y.div) : ""; })]);
    }
  }
  const csv = "﻿" + rows.map((row) => row.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `blocos-${code}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// =====================================================================
//  VALORES AUTOMÁTICOS NOS SLIDES DE TEXTO
// =====================================================================
const TOKENS = [
  ["participantes", "Participantes que votaram"],
  ["acoes", "Perguntas com gabarito"],
  ["div1", "Divergências na 1ª rodada"],
  ["consenso1", "% de consenso na 1ª rodada"],
  ["resolvidas", "Resolvidas na 2ª rodada"],
  ["semconsenso", "Mantêm como definido (após a revotação)"],
  ["lista_div1", "Lista com divergência (1ª rodada)"],
  ["lista_sem", "Lista que mantém como definido"],
  ["obra_mais", "Obra com mais divergência"],
  ["cont_gab", "Contagem pelo gabarito (ex.: 5 Rotina · 3 Estratégico)"],
  ["cont_sala", "Contagem pela votação da sala (resposta mais votada)"],
  ["cont_div", "Contagem das divergentes pelo gabarito"],
  ["lista_norev", "Lista divergente que não revota"],
];
/** "5 Rotina · 3 Estratégico" a partir de uma lista de respostas (rótulos). */
function countLabels(labels) {
  const m = new Map();
  labels.filter(Boolean).forEach((l) => m.set(l, (m.get(l) || 0) + 1));
  if (!m.size) return "nenhuma";
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${n} ${esc(l)}`).join(" · ");
}
function tokLabel(tok) {
  const [, sid, key] = tok.split(":");
  return `${room?.seqs?.[sid]?.name || "Bloco removido"} · ${(TOKENS.find((t) => t[0] === key) || [, key])[1]}`;
}
/** Valor (HTML seguro) de um token "s:<sequência>:<métrica>". */
function tokValue(tok) {
  const [, sid, key] = tok.split(":");
  if (!room?.seqs?.[sid]) return "—";
  const S = seqStats(sid, { all: true });
  const list = (arr) => (arr.length ? arr.map((x) => `${rowNum(x) ? `${rowNum(x)}. ` : ""}${esc(x.text)}`).join("<br>") : "nenhuma");
  switch (key) {
    case "participantes": return String(S.voters);
    case "acoes": return String(S.rows.length);
    case "div1": return String(S.div1.length);
    case "consenso1": return S.voted.length ? pct(1 - S.voted.filter((x) => x.divergent).length / S.voted.length) : "—";
    case "resolvidas": return String(S.resolved.length);
    case "semconsenso": return String(S.semConsenso.length);
    case "lista_div1": return list(S.div1);
    case "lista_sem": return list(S.semConsenso);
    case "lista_norev": return list(S.div1.filter((x) => x.norev));
    case "cont_gab": return countLabels(S.rows.map((x) => x.options[x.official]));
    case "cont_div": return countLabels(S.div1.map((x) => x.options[x.official]));
    case "cont_sala": return countLabels(S.rows.filter((x) => x.voters > 0).map((x) => {
      const top = Math.max(...x.counts);
      return x.options[x.counts.indexOf(top)];
    }));
    case "obra_mais": {
      const best = sortedLocais().map((l) => { const L = seqStats(sid, { local: l.id }); return { n: l.name, p: L.voted.length ? L.div1.length / L.voted.length : -1 }; })
        .filter((x) => x.p >= 0).sort((a, b) => b.p - a.p)[0];
      return best ? `${esc(best.n)} (${pct(best.p)})` : "—";
    }
  }
  return "—";
}
const TOK_RE = /<span class="tok" data-tok="([^"]+)"[^>]*>[\s\S]*?<\/span>/g;
function renderTokens(html) {
  return String(html || "").replace(TOK_RE, (m, t) => `<span class="tok" data-tok="${esc(t)}" contenteditable="false">${tokValue(t)}</span>`);
}
function slideTokKey(sl) {
  const toks = [...JSON.stringify(sl || {}).matchAll(/data-tok=\\"([^"\\]+)\\"/g)].map((m) => m[1]);
  return toks.length ? toks.map(tokValue).join("|") : "";
}
function tokMenuHtml() {
  const seqs = sortedSeqs();
  if (!seqs.length) return `<div class="tok-menu"><p class="muted small">Crie um bloco primeiro (caixa 📂 Blocos).</p></div>`;
  return `<div class="tok-menu">${seqs.map((s) => `<div class="tok-group"><div class="tok-gh">📂 ${esc(s.name)}</div>${TOKENS.map(([k, l]) =>
    `<button class="tb tok-opt" data-tok="s:${esc(s.id)}:${k}">${l}</button>`).join("")}</div>`).join("")}</div>`;
}

/** Converte slides do tipo antigo "Classificação" em múltipla escolha com gabarito (mesmo texto, opções e gabarito). */
function migrateClassify() {
  const upd = {};
  let n = 0;
  for (const [id, q] of Object.entries(room.questions || {})) {
    if (q.type !== "classify") continue;
    const items = toArray(q.items);
    if (!items.length) continue;
    const cats = [...seqCats(q.seq)];
    const data = {
      type: "choice", title: items[0].text || "", options: cats, multi: false, confront: true, live: !!q.live, order: q.order ?? 0,
      extra: items.slice(1).map((it) => ({ title: it.text || "", options: [...cats], multi: false, confront: true })),
    };
    for (const k of ["seq", "round", "auto", "refs", "time", "abstain"]) if (q[k] !== undefined && q[k] !== null) data[k] = q[k];
    upd[`questions/${id}`] = data;
    n++;
  }
  if (n) update(r(`rooms/${code}`), upd).then(() => toast(`${n} slide(s) de Classificação convertidos em múltipla escolha com gabarito.`));
}

// ----- formas no slide -----
const SHAPE_COLORS = ["#fab32a", "#2e9a7e", "#3d7bd9", "#d6303c", "#ffffff", "#2e2a2b", "#231f20", "#9aa0a6"];

function addShape(kind) {
  stopSlideEditing();
  const id = newId();
  const line = kind === "line" || kind === "arrow";
  const sq = kind === "ellipse" || kind === "check" || kind === "star";
  const w = line ? 420 : sq ? 260 : 460, h = line ? 60 : sq ? 260 : 260;
  sdraft.els[id] = line
    ? { type: "shape", kind, x: Math.round((SLIDE_W - w) / 2), y: Math.round((SLIDE_H - h) / 2), w, h, z: maxZ() + 1, stroke: "#fab32a", sw: 10, op: 1 }
    : { type: "shape", kind, x: Math.round((SLIDE_W - w) / 2), y: Math.round((SLIDE_H - h) / 2), w, h, z: maxZ() + 1, fill: kind === "check" ? "#2e9a7e" : "#fab32a", stroke: "#ffffff", sw: 0, op: 1 };
  saveSlideEl(id, sdraft.els[id]);
  sSel = id;
  renderCanvas();
}

function setShape(fields) {
  const it = selEl();
  if (!it || it.type !== "shape") return;
  Object.assign(it, fields);
  styleEl(sSel);
  saveSlideEl(sSel, fields);
  renderShapeBar();
}

function renderShapeBar() {
  const bar = document.getElementById("shapeBar");
  if (!bar) return;
  const it = selEl();
  if (!it || it.type !== "shape") { bar.hidden = true; bar.innerHTML = ""; return; }
  bar.hidden = false;
  const line = isLineShape(it);
  const sws = (prop, none) => `${none ? `<button class="sw sw-none ${!it[prop] || it[prop] === "none" ? "on" : ""}" data-sp="${prop}" data-v="none" title="Sem cor">⌀</button>` : ""}${SHAPE_COLORS.map((c) => `<button class="sw ${it[prop] === c ? "on" : ""}" data-sp="${prop}" data-v="${c}" style="background:${c}"></button>`).join("")}<label class="sw sw-custom" title="Outra cor"><input type="color" data-sp="${prop}" value="${/^#/.test(it[prop] || "") ? it[prop] : "#fab32a"}"></label>`;
  bar.innerHTML = `
    <span class="muted small">${SHAPES[it.kind]?.icon || ""} ${SHAPES[it.kind]?.label || "Forma"}</span>
    ${line ? `<span class="sb-grp"><span class="small">Cor</span>${sws("stroke", false)}</span>
      <span class="sb-grp"><span class="small">Espessura</span><select class="tb-select" data-spsel="sw">${[4, 6, 10, 16, 24, 32].map((n) => `<option ${Number(it.sw) === n ? "selected" : ""}>${n}</option>`).join("")}</select></span>`
    : `<span class="sb-grp"><span class="small">Preenchimento</span>${sws("fill", true)}</span>
      <span class="sb-grp"><span class="small">Contorno</span>${sws("stroke", false)}<select class="tb-select" data-spsel="sw">${[0, 4, 8, 12, 20].map((n) => `<option value="${n}" ${Number(it.sw || 0) === n ? "selected" : ""}>${n ? n : "sem"}</option>`).join("")}</select></span>`}
    <span class="sb-grp"><span class="small">Transparência</span><select class="tb-select" data-spsel="op">${[[1, "0%"], [0.8, "20%"], [0.6, "40%"], [0.4, "60%"], [0.2, "80%"]].map(([v, l]) => `<option value="${v}" ${Number(it.op ?? 1) === v ? "selected" : ""}>${l}</option>`).join("")}</select></span>
    <span class="muted small">Shift + puxar o canto mantém a proporção</span>`;
  bar.onmousedown = (e) => { if (e.target.closest("button")) e.preventDefault(); };
  bar.querySelectorAll("button[data-sp]").forEach((b) => (b.onclick = () => setShape({ [b.dataset.sp]: b.dataset.v === "none" ? "none" : b.dataset.v })));
  bar.querySelectorAll("input[data-sp]").forEach((inp) => (inp.onchange = () => setShape({ [inp.dataset.sp]: inp.value })));
  bar.querySelectorAll("[data-spsel]").forEach((sel) => (sel.onchange = () => {
    const v = Number(sel.value);
    const f = { [sel.dataset.spsel]: v };
    if (sel.dataset.spsel === "sw" && v > 0 && (!it.stroke || it.stroke === "none")) f.stroke = "#ffffff";
    setShape(f);
  }));
}

/** Se a enquete não couber acima da faixa do rodapé, reduz o conteúdo em vez de sobrepor. */
function fitViz() {
  document.querySelectorAll(".qview .viz").forEach((v) => {
    const c = v.firstElementChild;
    if (!c) return;
    c.style.zoom = "";
    const need = c.scrollHeight, have = v.clientHeight;
    if (have > 0 && need > have + 2) c.style.zoom = Math.max(0.5, have / need).toFixed(3);
  });
}
if (document.fonts?.ready) document.fonts.ready.then(() => { fitSlides(); if (typeof fill === "function" && room?.state) try { fill(); } catch (e) {} });
