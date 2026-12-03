// Funções compartilhadas entre a tela do participante e a do apresentador.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase, ref, onValue, get, set, update, push, remove, serverTimestamp, onDisconnect,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

export { onValue, get, set, update, push, remove, serverTimestamp, onDisconnect };

export const configOk = !!(firebaseConfig && firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith("COLE"));

let db = null, auth = null;
if (configOk) {
  const app = initializeApp(firebaseConfig);
  db = getDatabase(app);
  auth = getAuth(app);
}

/** Login anônimo: cada navegador ganha um ID próprio (1 voto por pessoa). */
export async function signIn() {
  await auth.authStateReady();
  if (!auth.currentUser) await signInAnonymously(auth);
  return auth.currentUser;
}

export const r = (path) => ref(db, path);

// Relógio sincronizado com o servidor (para o cronômetro do quiz)
let offset = 0;
export function startClock() {
  onValue(r(".info/serverTimeOffset"), (s) => { offset = s.val() || 0; });
}
export const serverNow = () => Date.now() + offset;

export const TYPES = {
  choice:    { label: "Múltipla escolha",     icon: "📊" },
  wordcloud: { label: "Nuvem de palavras",    icon: "☁️" },
  open:      { label: "Resposta aberta",      icon: "💬" },
  scale:     { label: "Escala / nota",        icon: "🎚️" },
  quiz:      { label: "Quiz com ranking",     icon: "🏆" },
  qa:        { label: "Perguntas da plateia", icon: "🙋" },
  slide:     { label: "Slide de texto",       icon: "📝" },
  classify:  { label: "Classificação (gabarito)", icon: "📋" },
  result:    { label: "Resultado do bloco",     icon: "📊" },
};

// Sequências: categorias padrão da classificação e suas cores
export const DEFAULT_CATEGORIES = ["Estratégico", "Rotina", "Não aplicável"];
export const CAT_COLORS = ["#fab32a", "#3d7bd9", "#9aa0a6", "#2e9a7e", "#d6303c", "#b48cff", "#ff8a5b", "#4fd1e8"];
/** Escolha única por item, como na múltipla escolha (classificação e múltipla escolha usam a mesma tela). */
export const isChoiceLike = (q) => !!q && (q.type === "choice" || q.type === "classify");

/** Sub-perguntas de um slide de múltipla escolha (1 a 3). A 1ª usa os campos do próprio slide. */
export function subsOf(q) {
  const first = { title: q.title || "", options: toArray(q.options), multi: !!q.multi, confront: !!q.confront, note: q.note || "", rtext: q.rtext || "", allow: toArray(q.allow).map(Number) };
  if (q.type === "classify") {
    const opts = toArray(q._opts).length ? toArray(q._opts) : DEFAULT_CATEGORIES;
    return toArray(q.items).slice(0, 3).map((it) => ({ title: it.text || "", options: opts, multi: false }));
  }
  if (q.type !== "choice") return [first];
  return [first, ...toArray(q.extra).map((x) => ({ title: x.title || "", options: toArray(x.options), multi: !!x.multi, confront: !!x.confront, note: x.note || "", rtext: x.rtext || "", allow: toArray(x.allow).map(Number) }))].slice(0, 3);
}
/** Opção i aparece para votar? (na revotação, só as mais votadas ficam liberadas) */
export function optAllowed(sq, i) {
  return !sq?.allow?.length || sq.allow.includes(i);
}
/** Resposta da sub-pergunta k (v, v1, v2). */
export const subAnswer = (resp, k) => (resp ? resp[k === 0 ? "v" : "v" + k] : undefined);
/** Pergunta com cronômetro? (quiz sempre; múltipla escolha se tiver tempo definido) */
export const isTimed = (q) => !!q && (q.type === "quiz" || (isChoiceLike(q) && Number(q.time) > 0));

// Cores dos balões do logo do Workshop SMS (+ versões claras)
// Reações ao vivo (chave gravada no banco → emoji)
export const REACTIONS = [["like", "👍"], ["clap", "👏"], ["heart", "❤️"], ["wow", "😮"], ["laugh", "😂"], ["q", "❓"]];
export const REACT_EMOJI = Object.fromEntries(REACTIONS);

export const COLORS = ["#fab32a", "#2e9a7e", "#3d7bd9", "#d6303c", "#f6d08a", "#7fcdb5", "#8fb2ec", "#ef8a92"];

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function toArray(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v.filter((x) => x != null) : Object.values(v);
}

/** Link que a plateia abre (index.html na mesma pasta). */
export function participantUrl(code) {
  const u = new URL("./", location.href);
  u.search = "?c=" + code;
  u.hash = "";
  return u.toString();
}
export function joinDisplay() {
  const u = new URL("./", location.href);
  return (u.host + u.pathname).replace(/\/$/, "");
}

/** Pontos do quiz: 1000 se acertar na hora, caindo até 500 no fim do tempo. */
export function quizPoints(resp, startedAt, timeSec, correct) {
  if (!resp || correct == null || startedAt == null) return 0;
  if (Number(resp.v) !== Number(correct)) return 0;
  const elapsed = Math.max(0, (Number(resp.t) - Number(startedAt)) / 1000);
  const frac = Math.min(1, elapsed / (timeSec || 20));
  return Math.round(1000 - 500 * frac);
}

export const ABSTAIN = -1;
export const ABSTAIN_LABEL = "Prefiro não opinar";
/** Resposta é uma abstenção? (valor -1, sozinho ou dentro de lista) */
export const isAbstain = (v) => Number(v) === ABSTAIN || (Array.isArray(v) && v.map(Number).includes(ABSTAIN));

export function describeAnswer(q, v, opts = toArray(q.options)) {
  if (isAbstain(v)) return ABSTAIN_LABEL;
  if (q.type === "choice" || q.type === "quiz" || q.type === "classify") return (Array.isArray(v) ? v : [v]).map((i) => opts[i] ?? "?").join(", ");
  if (q.type === "scale") return `${v} de ${q.max || 5}`;
  if (q.type === "wordcloud") return toArray(v).join(", ");
  return String(v ?? "");
}

export function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add("show"), 10);
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, 2600);
}

export const CONFIG_MSG = `<div class="card center"><div class="big-icon">⚙️</div><h2>Falta configurar o Firebase</h2>
<p class="muted">Preencha o arquivo <code>js/firebase-config.js</code> com os dados do seu projeto. O passo a passo está no README.</p></div>`;
