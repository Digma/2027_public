// Access is enforced by row level security in the database (see supabase/migrations),
// not by this page: without an admin session every query comes back empty.
const sb = window.supabase.createClient(
  "https://glchcmonjduqhwtikpxw.supabase.co",
  "sb_publishable_awCdytBDQMqv0vh6dWJ_Ag__uUvQz5a"
);

const DAYS = [
  { key: "apero", invited: "invited_apero", label: "Vendredi", what: "Apéro" },
  { key: "wedding", invited: "invited_wedding", label: "Samedi", what: "Mariage" },
  { key: "paella", invited: "invited_paella", label: "Dimanche", what: "Paella" }
];
const STATUS = { todo: "À faire", doing: "En cours", done: "Fait" };
const NEXT = { todo: "doing", doing: "done", done: "todo" };
const EVENT_DAYS = { before: "Avant le mariage", fri: "Ven. 14 mai", sat: "Sam. 15 mai", sun: "Dim. 16 mai" };
const CATEGORIES = ["Pre-event", "Traiteur", "Cérémonie", "Déco", "Documents", "Logistique", "Administratif", "Divers"];
const MONTHS = ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"].map((m) => m + "-01");

const $ = (id) => document.getElementById(id);
const main = $("main");
const dialog = $("dialog");
const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const plural = (n, one, many = one + "s") => `${n} ${n > 1 ? many : one}`;
const fold = (s) => (s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const localDate = (iso) => new Date(iso.length === 10 ? iso + "T12:00" : iso);
const shortDate = (iso) => localDate(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const monthName = (iso) => localDate(iso).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
function thisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

// Guests type part of what is shown here, so text always goes in as text nodes, never as HTML.
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value" || k === "checked") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(3).filter((c) => c != null && c !== false));
  return el;
}
const field = (label, control) => h("label", { class: "field" }, label, control);
const select = (options, value, props) => {
  const el = h("select", props, options.map(([v, label]) => h("option", { value: v }, label)));
  el.value = value ?? "";
  return el;
};

const state = {
  invites: [], tasks: [],
  guestFilter: { q: "", view: "all" },
  taskFilter: { assignee: "", category: "", hideDone: false }
};

function fail(message) {
  $("error").textContent = message || "";
  $("error").hidden = !message;
}
let toastTimer;
function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("on"), 1800);
}
// Runs a query, shows its error if any, and returns { ok, data }.
async function run(query) {
  const { data, error } = await query;
  fail(error ? "Ça n'a pas marché, rien n'a été enregistré. Vérifiez la connexion et réessayez." : "");
  if (error) console.error(error);
  return { ok: !error, data };
}

/* ---------- Session ---------- */

function showLogin() {
  $("tabs").hidden = $("logout").hidden = true;
  state.invites = [];
  state.tasks = [];
  if (dialog.open) dialog.close();
  const email = h("input", { type: "email", autocomplete: "username", required: true });
  const password = h("input", { type: "password", autocomplete: "current-password", required: true });
  const button = h("button", { class: "btn" }, "Se connecter");
  main.replaceChildren(h("form", {
    class: "login",
    onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true;
      const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
      button.disabled = false;
      if (error) fail(error.status === 400 ? "E-mail ou mot de passe incorrect." : "Connexion impossible. Réessayez dans un instant.");
      else start();
    }
  }, h("h1", null, "Admin"), field("E-mail", email), field("Mot de passe", password), button));
}

async function load() {
  const [invites, tasks] = await Promise.all([
    sb.from("invites").select("*, guests(*)"),
    sb.from("tasks").select("*").order("created_at").order("id")
  ]);
  const error = invites.error || tasks.error;
  if (error) {
    console.error(error);
    fail("Impossible de charger les données. Rechargez la page.");
    return false;
  }
  for (const i of invites.data) {
    i.guests.sort((a, b) => b.is_primary - a.is_primary);
    i.name = i.guests.map(fullName).join(", ");
  }
  state.invites = invites.data.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  state.tasks = tasks.data;
  return true;
}

async function start() {
  fail("");
  $("logout").hidden = false;
  if (!(await load())) return;
  if (!state.invites.length) {
    main.replaceChildren(h("p", null, "Ce compte n'a pas accès à l'admin."));
    return;
  }
  $("tabs").hidden = false;
  route();
}

function route() {
  if ($("tabs").hidden) return;
  const tab = ["#messages", "#taches"].includes(location.hash) ? location.hash : "#invites";
  for (const a of $("tabs").children) {
    if (a.getAttribute("href") === tab) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (tab === "#taches") showTasks();
  else if (tab === "#messages") showMessages();
  else showGuests();
}

/* ---------- Invités ---------- */

function fullName(g) {
  return [g.first_name, g.last_name].filter(Boolean).join(" ").trim() || "Sans nom";
}

function dayStats(day) {
  const s = { yes: 0, no: 0, wait: 0 };
  for (const i of state.invites) {
    if (!i[day.invited]) continue;
    for (const g of i.guests) s[!i.responded_at ? "wait" : g[day.key] ? "yes" : "no"]++;
  }
  return s;
}

const GUEST_VIEWS = {
  all: ["Toutes les invitations", () => true],
  wait: ["Sans réponse", (i) => !i.responded_at],
  done: ["Ont répondu", (i) => i.responded_at],
  apero: ["Présents vendredi", (i) => i.responded_at && i.guests.some((g) => g.apero)],
  wedding: ["Présents samedi", (i) => i.responded_at && i.guests.some((g) => g.wedding)],
  paella: ["Présents dimanche", (i) => i.responded_at && i.guests.some((g) => g.paella)],
  none: ["Ne viennent à rien", (i) => i.responded_at && !i.guests.some((g) => DAYS.some((d) => g[d.key]))],
  care: ["Régime ou enfants", (i) => i.guests.some((g) => (g.dietary || "").trim() || g.bringing_kids)]
};

function showGuests() {
  const f = state.guestFilter;
  const answered = state.invites.filter((i) => i.responded_at).length;
  const list = h("div");
  const viewSelect = select(Object.entries(GUEST_VIEWS).map(([k, [label]]) => [k, label]), f.view, {
    "aria-label": "Filtrer", onchange: (e) => { f.view = e.target.value; renderList(); }
  });

  function renderList() {
    const rows = state.invites.filter((i) => GUEST_VIEWS[f.view][1](i) && fold(i.name).includes(fold(f.q)));
    const people = rows.reduce((n, i) => n + i.guests.length, 0);
    list.replaceChildren(
      h("p", { class: "count" }, `${plural(rows.length, "invitation")}, ${plural(people, "personne")}`),
      ...rows.map(inviteRow)
    );
  }

  main.replaceChildren(
    h("div", { class: "head" },
      h("h1", null, "Invités"),
      h("p", null, `${answered} réponses sur ${state.invites.length} invitations. `,
        h("button", { class: "link", type: "button", onclick: () => { f.view = viewSelect.value = "wait"; renderList(); viewSelect.scrollIntoView({ block: "center" }); } },
          `Voir les ${state.invites.length - answered} sans réponse`))),
    h("section", { class: "days" }, DAYS.map((d) => {
      const s = dayStats(d);
      const total = s.yes + s.no + s.wait || 1;
      return h("div", { class: "day" },
        h("h2", null, `${d.label} · ${d.what}`),
        h("div", { class: "big" }, h("b", null, String(s.yes)), `${s.yes > 1 ? "présents" : "présent"} sur ${s.yes + s.no + s.wait} invités`),
        h("div", { class: "split", "aria-hidden": true },
          h("i", { class: "yes", style: `width:${(100 * s.yes) / total}%` }),
          h("i", { class: "no", style: `width:${(100 * s.no) / total}%` })),
        h("p", { class: "key" },
          h("span", { class: "yes" }, plural(s.yes, "présent")),
          h("span", { class: "no" }, plural(s.no, "absent")),
          h("span", null, `${s.wait} sans réponse`)));
    })),
    h("div", { class: "tools" },
      h("button", { class: "btn", type: "button", onclick: addInvite }, "Ajouter des invités"),
      h("input", { class: "wide", type: "search", placeholder: "Chercher un nom", "aria-label": "Chercher un nom", value: f.q, oninput: (e) => { f.q = e.target.value; renderList(); } }),
      viewSelect),
    list
  );
  renderList();
}

function inviteRow(i) {
  const mark = (g, d) => {
    if (!i[d.invited]) return h("span", { class: "mark" }, d.label, h("br"), "non invité");
    if (!i.responded_at) return h("span", { class: "mark" }, d.label, h("br"), "?");
    return h("span", { class: "mark " + (g[d.key] ? "yes" : "no") }, d.label, h("br"), g[d.key] ? "oui" : "non");
  };
  const note = (label, text) => (text || "").trim() && h("p", { class: "note" }, h("b", null, label + " : "), text.trim());
  return h("article", { class: "invite" },
    h("div", null,
      i.guests.map((g) => [
        h("div", { class: "guest" }, h("strong", null, fullName(g)), DAYS.map((d) => mark(g, d))),
        note("Téléphone", g.phone),
        note("Régime", g.dietary),
        g.bringing_kids && note("Enfants", g.kids_note || "oui, sans précision")
      ]),
      i.allow_plus_one && i.guests.length < 2 && h("p", { class: "note" }, i.responded_at ? "+1 proposé, non utilisé" : "+1 possible"),
      note("Message", i.message)),
    h("div", { class: "side" },
      i.responded_at ? h("span", null, `Répondu le ${shortDate(i.responded_at)}`) : h("span", { class: "wait" }, "Sans réponse"),
      h("button", { class: "link", type: "button", onclick: () => copyLink(i) }, "Copier le lien")));
}

const rsvpLink = (token) => `https://claraetgael.love/?rsvp=${token}#rsvp`;

async function copyLink(i) {
  const url = rsvpLink(i.token);
  try {
    await navigator.clipboard.writeText(url);
    toast("Lien RSVP copié");
  } catch {
    prompt("Lien RSVP :", url);
  }
}

function addInvite() {
  const text = (props) => h("input", { maxlength: 100, autocomplete: "off", ...props });
  const box = (checked) => h("input", { type: "checkbox", checked });
  const c = { first: text({ required: true }), last: text(), first2: text(), last2: text(), plusOne: box(false) };
  const days = DAYS.map(() => box(true));
  const problem = h("p", { class: "late", role: "alert" });
  const button = h("button", { class: "btn" }, "Créer l'invitation");
  // A named second guest takes the +1 place: an invitation holds two people at most.
  c.first2.addEventListener("input", () => { c.plusOne.disabled = !!c.first2.value.trim(); });

  dialog.replaceChildren(h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      if (!days.some((d) => d.checked)) { problem.textContent = "Choisissez au moins un jour."; return; }
      if (c.last2.value.trim() && !c.first2.value.trim()) { problem.textContent = "Ajoutez le prénom de la deuxième personne."; return; }
      problem.textContent = "";
      button.disabled = true;
      const { data: token, error } = await sb.rpc("create_invite", {
        p_first_name: c.first.value, p_last_name: c.last.value, p_first_name2: c.first2.value, p_last_name2: c.last2.value,
        p_apero: days[0].checked, p_wedding: days[1].checked, p_paella: days[2].checked,
        p_plus_one: c.plusOne.checked && !c.plusOne.disabled
      });
      button.disabled = false;
      if (error) {
        console.error(error);
        problem.textContent = "L'invitation n'a pas été créée. Réessayez.";
        return;
      }
      await load();
      route();
      dialog.replaceChildren(h("div", { class: "created" },
        h("h2", null, "Invitation créée"),
        h("p", null, "Envoyez ce lien personnel pour recevoir la réponse :"),
        h("input", { readonly: true, value: rsvpLink(token), "aria-label": "Lien RSVP", onfocus: (e) => e.target.select() }),
        h("div", { class: "actions" },
          h("button", { class: "link", type: "button", onclick: addInvite }, "En ajouter une autre"),
          h("button", { class: "link", type: "button", onclick: () => dialog.close() }, "Fermer"),
          h("button", { class: "btn", type: "button", onclick: () => { dialog.close(); copyLink({ token }); } }, "Copier le lien"))));
    }
  },
    h("h2", null, "Ajouter des invités"),
    h("div", { class: "grid2" },
      field("Prénom", c.first), field("Nom", c.last),
      field("Prénom, 2e personne (facultatif)", c.first2), field("Nom, 2e personne", c.last2)),
    h("fieldset", null, h("legend", null, "Invités à"),
      DAYS.map((d, n) => h("label", { class: "check" }, days[n], `${d.label} · ${d.what}`))),
    h("label", { class: "check" }, c.plusOne, "Peut venir avec un +1 de son choix"),
    problem,
    h("div", { class: "actions" },
      h("button", { class: "link", type: "button", onclick: () => dialog.close() }, "Annuler"), button)));
  if (!dialog.open) dialog.showModal();
  c.first.focus();
}

/* ---------- Messages, régimes, enfants ---------- */

function showMessages() {
  const newest = [...state.invites].sort((a, b) => (b.responded_at || "").localeCompare(a.responded_at || ""));
  const messages = newest.filter((i) => (i.message || "").trim());
  const guests = state.invites.flatMap((i) => i.guests.map((g) => ({ g, i })));
  const diets = guests.filter(({ g }) => (g.dietary || "").trim());
  const kids = guests.filter(({ g }) => g.bringing_kids);
  const presence = ({ g, i }) => !i.responded_at ? "sans réponse"
    : DAYS.filter((d) => g[d.key]).map((d) => d.label.toLowerCase()).join(", ") || "ne vient pas";
  const section = (title, rows, empty) => h("section", null,
    h("h2", null, `${title} (${rows.length})`), rows.length ? rows : h("p", { class: "empty" }, empty));
  const person = (entry, text) => h("div", { class: "entry" },
    h("p", null, text), h("small", null, h("b", null, fullName(entry.g)), ` · ${presence(entry)}`));

  main.replaceChildren(
    h("div", { class: "head" }, h("h1", null, "Messages")),
    h("div", { class: "overview" },
      section("Messages", messages.map((i) => h("div", { class: "entry" },
        h("p", null, i.message.trim()),
        h("small", null, h("b", null, i.name), i.responded_at && ` · ${shortDate(i.responded_at)}`))), "Aucun message pour l'instant"),
      h("div", null,
        section("Régimes alimentaires", diets.map((e) => person(e, e.g.dietary.trim())), "Aucun régime signalé"),
        section("Enfants", kids.map((e) => person(e, (e.g.kids_note || "").trim() || "Vient avec des enfants, sans précision")), "Aucun enfant signalé"))));
}

/* ---------- Tâches ---------- */

const children = (id) => state.tasks.filter((t) => t.parent_id === id);
const isLate = (t) => t.status !== "done" && (
  t.due_date ? localDate(t.due_date + "T23:59:59") < new Date() : !!t.target_month && t.target_month < thisMonth());
const distinct = (key, base) => [...new Set([...base, ...state.tasks.map((t) => t[key]).filter(Boolean)])];
const assignees = () => distinct("assignee", ["Clara", "Gaël"]);
const categories = () => distinct("category", CATEGORIES);
const monthOptions = () => [...MONTHS.map((m) => [m, monthName(m)]), ["", "Sans mois"]];

function defaultMonth() {
  const now = thisMonth();
  return MONTHS.includes(now) ? now : now < MONTHS[0] ? MONTHS[0] : MONTHS.at(-1);
}

async function saveTask(id, patch) {
  const { ok, data } = await run(sb.from("tasks").update(patch).eq("id", id).select().single());
  if (ok) Object.assign(state.tasks.find((t) => t.id === id), data);
  return ok;
}
async function addTask(task) {
  const { ok, data } = await run(sb.from("tasks").insert(task).select().single());
  if (ok) state.tasks.push(data);
  return ok;
}
async function deleteTask(id) {
  const { ok } = await run(sb.from("tasks").delete().eq("id", id));
  if (ok) state.tasks = state.tasks.filter((t) => t.id !== id && t.parent_id !== id);
  return ok;
}

let renderBoard = () => {};

function showTasks() {
  const f = state.taskFilter;
  const summary = h("p");
  const board = h("div", { class: "board" });
  const title = h("input", { placeholder: "Nouvelle tâche", "aria-label": "Nouvelle tâche", required: true, maxlength: 300 });
  const month = select(monthOptions(), defaultMonth(), { "aria-label": "Mois" });
  const who = select([["", "Pour qui ?"], ...assignees().map((a) => [a, a])], "", { "aria-label": "Responsable" });
  const addButton = h("button", { class: "btn" }, "Ajouter");

  renderBoard = () => {
    const top = state.tasks.filter((t) => !t.parent_id);
    const late = top.filter(isLate).length;
    const cost = top.reduce((n, t) => n + Number(t.cost || 0), 0);
    summary.replaceChildren(
      `${top.filter((t) => t.status === "done").length}/${top.length} faites`,
      late ? h("span", { class: "late" }, ` · ${late} en retard`) : "",
      ` · ${euro.format(cost)} de coûts prévus`);
    const known = new Set([...MONTHS, ...top.map((t) => t.target_month).filter(Boolean)]);
    const shown = top.filter((t) =>
      (!f.assignee || (f.assignee === "none" ? !t.assignee : t.assignee === f.assignee)) &&
      (!f.category || t.category === f.category) && !(f.hideDone && t.status === "done"));
    const cols = [...known].sort();
    if (top.some((t) => !t.target_month)) cols.push(null);
    const scroll = board.scrollLeft;
    board.replaceChildren(...cols.map((m) => column(m, top.filter((t) => t.target_month === m), shown.filter((t) => t.target_month === m))));
    board.scrollLeft = scroll;
  };

  main.replaceChildren(
    h("div", { class: "head" }, h("h1", null, "Tâches"), summary),
    h("form", {
      class: "add",
      onsubmit: async (e) => {
        e.preventDefault();
        if (!title.value.trim()) return;
        addButton.disabled = true;
        const ok = await addTask({ title: title.value.trim(), target_month: month.value || null, assignee: who.value || null });
        addButton.disabled = false;
        if (!ok) return;
        title.value = "";
        title.focus();
        renderBoard();
        toast("Tâche ajoutée");
      }
    }, title, month, who, addButton),
    h("div", { class: "tools" },
      select([["", "Tous les responsables"], ...assignees().map((a) => [a, a]), ["none", "Personne"]], f.assignee,
        { "aria-label": "Filtrer par responsable", onchange: (e) => { f.assignee = e.target.value; renderBoard(); } }),
      select([["", "Toutes les catégories"], ...categories().map((c) => [c, c])], f.category,
        { "aria-label": "Filtrer par catégorie", onchange: (e) => { f.category = e.target.value; renderBoard(); } }),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: f.hideDone, onchange: (e) => { f.hideDone = e.target.checked; renderBoard(); } }), "Masquer les tâches faites")),
    board
  );
  renderBoard();
  // On the horizontal board, open on the current month.
  const now = board.querySelector(".now");
  if (now) board.scrollLeft = now.offsetLeft - board.offsetLeft - 40;
}

function column(month, all, shown) {
  const done = all.filter((t) => t.status === "done").length;
  const cost = all.reduce((n, t) => n + Number(t.cost || 0), 0);
  const order = { doing: 0, todo: 1, done: 2 };
  shown = [...shown].sort((a, b) => order[a.status] - order[b.status] || b.essential - a.essential);
  return h("section", { class: "col" + (month === thisMonth() ? " now" : "") },
    h("header", null, h("h2", null, month ? monthName(month) : "Sans mois"),
      h("p", null, all.length ? `${done}/${all.length} faites` : "Aucune tâche", cost ? ` · ${euro.format(cost)}` : "")),
    shown.map(taskCard),
    all.length > 0 && !shown.length && h("p", { class: "empty" }, "Rien avec ces filtres"));
}

function taskCard(t) {
  const subs = children(t.id);
  const details = [
    t.assignee, t.category, t.cost != null && Number(t.cost) > 0 && euro.format(t.cost),
    t.due_date && `échéance ${shortDate(t.due_date)}`,
    !t.essential && "facultatif",
    subs.length && `${subs.filter((s) => s.status === "done").length}/${subs.length} sous-tâches`
  ].filter(Boolean).join(" · ");
  return h("div", { class: "task" + (t.status === "done" ? " is-done" : "") },
    h("button", {
      class: "status " + t.status, type: "button",
      title: `${STATUS[t.status]} (cliquer pour passer à « ${STATUS[NEXT[t.status]]} »)`,
      "aria-label": `${t.title} : ${STATUS[t.status]}. Passer à ${STATUS[NEXT[t.status]]}`,
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        const next = NEXT[t.status];
        if (await saveTask(t.id, { status: next })) toast(STATUS[next]);
        renderBoard();
      }
    }, h("i")),
    h("button", { class: "open", type: "button", onclick: () => editTask(t) },
      h("span", { class: "title" }, t.title),
      (details || isLate(t)) && h("small", null, isLate(t) && h("span", { class: "late" }, "En retard" + (details ? " · " : "")), details)));
}

// A select that also accepts a value that is not in the list yet.
function openSelect(options, value, question) {
  const OTHER = "\u0000other";
  const el = select([["", "—"], ...options.map((o) => [o, o]), [OTHER, "Autre…"]], value);
  let last = el.value;
  el.addEventListener("change", () => {
    if (el.value === OTHER) {
      const name = (prompt(question) || "").trim();
      if (name && ![...el.options].some((o) => o.value === name)) el.add(new Option(name, name), el.options.length - 1);
      el.value = name || last;
    }
    last = el.value;
  });
  return el;
}

function editTask(t) {
  const c = {
    title: h("input", { value: t.title, required: true, maxlength: 300 }),
    status: select(Object.entries(STATUS), t.status),
    month: select([...new Set([...MONTHS, t.target_month].filter(Boolean))].sort().map((m) => [m, monthName(m)]).concat([["", "Sans mois"]]), t.target_month),
    assignee: openSelect(assignees(), t.assignee, "Nom du responsable :"),
    category: openSelect(categories(), t.category, "Nom de la catégorie :"),
    day: select([["", "—"], ...Object.entries(EVENT_DAYS)], t.event_day),
    due: h("input", { type: "date", value: t.due_date || "" }),
    cost: h("input", { type: "number", min: 0, step: "0.01", inputmode: "decimal", value: t.cost ?? "" }),
    essential: h("input", { type: "checkbox", checked: t.essential })
  };
  const subs = h("div");
  const renderSubs = () => subs.replaceChildren(...children(t.id).map((s) => h("div", { class: "sub" },
    h("label", null, h("input", {
      type: "checkbox", checked: s.status === "done",
      onchange: async (e) => { await saveTask(s.id, { status: e.target.checked ? "done" : "todo" }); renderSubs(); renderBoard(); }
    }), s.title),
    h("button", {
      class: "link danger", type: "button", "aria-label": `Supprimer ${s.title}`,
      onclick: async () => { if (confirm(`Supprimer « ${s.title} » ?`) && await deleteTask(s.id)) { renderSubs(); renderBoard(); } }
    }, "Supprimer"))));
  const subTitle = h("input", { placeholder: "Nouvelle sous-tâche", "aria-label": "Nouvelle sous-tâche", maxlength: 300 });
  const addSub = async () => {
    if (!subTitle.value.trim()) return;
    if (await addTask({ title: subTitle.value.trim(), parent_id: t.id })) { subTitle.value = ""; renderSubs(); renderBoard(); }
    subTitle.focus();
  };
  subTitle.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addSub(); } });
  renderSubs();

  const saveButton = h("button", { class: "btn" }, "Enregistrer");
  dialog.replaceChildren(h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      saveButton.disabled = true;
      const ok = await saveTask(t.id, {
        title: c.title.value.trim() || t.title, status: c.status.value, target_month: c.month.value || null,
        assignee: c.assignee.value || null, category: c.category.value || null, event_day: c.day.value || null,
        due_date: c.due.value || null, cost: c.cost.value === "" ? null : Number(c.cost.value), essential: c.essential.checked
      });
      saveButton.disabled = false;
      if (!ok) { alert("La tâche n'a pas été enregistrée. Réessayez."); return; }
      dialog.close();
      toast("Tâche enregistrée");
      const scroll = main.querySelector(".board").scrollLeft;
      showTasks(); // rebuilds the filters too, for a new name or category
      main.querySelector(".board").scrollLeft = scroll;
    }
  },
    field("Tâche", c.title),
    h("div", { class: "grid2" },
      field("Statut", c.status), field("Mois", c.month),
      field("Responsable", c.assignee), field("Catégorie", c.category),
      field("Pour quel jour", c.day), field("Échéance", c.due),
      field("Coût (€)", c.cost), h("label", { class: "check" }, c.essential, "Essentiel")),
    h("div", null, h("h2", null, "Sous-tâches"), subs,
      h("div", { class: "subadd" }, subTitle, h("button", { class: "btn", type: "button", onclick: addSub }, "Ajouter"))),
    h("div", { class: "actions" },
      h("button", {
        class: "link danger", type: "button",
        onclick: async () => {
          const n = children(t.id).length;
          if (!confirm(`Supprimer « ${t.title} »${n ? ` et ${plural(n, "sous-tâche")}` : ""} ?`)) return;
          if (await deleteTask(t.id)) { dialog.close(); renderBoard(); toast("Tâche supprimée"); }
        }
      }, "Supprimer"),
      h("button", { class: "link", type: "button", onclick: () => dialog.close() }, "Annuler"),
      saveButton)));
  dialog.showModal();
}

/* ---------- Start ---------- */

$("logout").addEventListener("click", async () => { await sb.auth.signOut({ scope: "local" }); showLogin(); });
window.addEventListener("hashchange", route);
// Two people use this: pick up the other's changes when coming back to the tab,
// unless something is being edited or typed.
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || $("tabs").hidden || dialog.open) return;
  if (!(await load())) return;
  const typing = document.activeElement?.matches("input, select");
  if (!typing && !dialog.open) route();
});
const { data } = await sb.auth.getSession();
if (data.session) start();
else showLogin();
