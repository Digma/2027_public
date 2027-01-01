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
  invites: [], tasks: [], places: [], schedule: [],
  guestFilter: { q: "", view: "all" },
  taskFilter: { assignee: "", category: "", hideDone: false },
  scheduleFilter: { day: "sat", person: "" },
  mapDay: "sat"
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
  state.tasks = state.places = state.schedule = [];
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
  const [invites, tasks, places, schedule] = await Promise.all([
    sb.from("invites").select("*, guests(*)"),
    sb.from("tasks").select("*").order("created_at").order("id"),
    sb.from("places").select("*").order("name"),
    sb.from("schedule").select("*").order("created_at").order("id")
  ]);
  const error = invites.error || tasks.error || places.error || schedule.error;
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
  state.places = places.data;
  state.schedule = schedule.data;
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
  const tab = VIEWS[location.hash] ? location.hash : "#invites";
  for (const a of $("tabs").children) {
    if (a.getAttribute("href") === tab) { a.setAttribute("aria-current", "page"); a.scrollIntoView({ block: "nearest", inline: "nearest" }); }
    else a.removeAttribute("aria-current");
  }
  closeMap();
  VIEWS[tab]();
}
const VIEWS = { "#invites": showGuests, "#messages": showMessages, "#taches": showTasks, "#deroule": showSchedule, "#carte": showMap };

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

// Tables "tasks", "places" and "schedule" are kept in state under the same name.
async function saveRow(table, id, values) {
  const query = id ? sb.from(table).update(values).eq("id", id) : sb.from(table).insert(values);
  const { ok, data } = await run(query.select().single());
  if (!ok) return false;
  const row = id && state[table].find((r) => r.id === id);
  if (row) Object.assign(row, data);
  else state[table].push(data);
  return true;
}
const saveTask = (id, patch) => saveRow("tasks", id, patch);
const addTask = (task) => saveRow("tasks", null, task);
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
    subs.length && `${subs.filter((s) => s.status === "done").length}/${subs.length} sous-tâches`,
    (t.notes || "").trim() && "✎ note"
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
    essential: h("input", { type: "checkbox", checked: t.essential }),
    notes: h("textarea", { rows: 4, placeholder: "Contact, lien du devis, décision prise…", value: t.notes || "" })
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
        due_date: c.due.value || null, cost: c.cost.value === "" ? null : Number(c.cost.value), essential: c.essential.checked,
        notes: c.notes.value.trim() || null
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
    field("Notes", c.notes),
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

/* ---------- Déroulé ---------- */

const WEEKEND = { fri: "Vendredi 14", sat: "Samedi 15", sun: "Dimanche 16" };
const placeOf = (row) => state.places.find((p) => p.id === row.place_id);
const clock = (t) => t ? t.slice(0, 5).replace(":", "h") : "—";
// Minutes since the morning of the day: 02:00 belongs to the night that follows.
const minutes = (t) => { const [a, b] = t.split(":").map(Number); return (a < 6 ? a + 24 : a) * 60 + b; };
const dayRows = (day) => state.schedule.filter((r) => r.day === day)
  .sort((a, b) => (a.start_time ? minutes(a.start_time) : 9999) - (b.start_time ? minutes(b.start_time) : 9999));
const OPEN = "À trouver"; // shown for a job nobody has taken yet
const jobsOf = (r) => (r.jobs || []).map((j) => ({ title: j.title, who: (j.who || "").trim() || OPEN }));
const peopleOf = (r) => [r.owner, ...(r.vendors || "").split(","), ...jobsOf(r).flatMap((j) => j.who.split(","))]
  .map((s) => (s || "").trim()).filter(Boolean);
const dayTabs = (current, onpick, extra = {}) => h("div", { class: "segments", role: "group", "aria-label": "Jour" },
  Object.entries({ ...WEEKEND, ...extra }).map(([k, label]) => h("button", { type: "button", "aria-pressed": String(k === current), onclick: () => onpick(k) }, label.replace(/^(\w{3})\w+ /, "$1. "))));

function showSchedule() {
  const f = state.scheduleFilter;
  const people = [...new Set(state.schedule.flatMap(peopleOf))].sort((a, b) => a.localeCompare(b, "fr"));
  if (f.person && !people.includes(f.person)) f.person = "";
  const rows = dayRows(f.day).filter((r) => !f.person || peopleOf(r).includes(f.person));
  const unconfirmed = dayRows(f.day).filter((r) => !r.confirmed).length;
  const openJobs = dayRows(f.day).flatMap(jobsOf).filter((j) => j.who === OPEN).length;
  // One person's sheet only lists that person's jobs.
  const shownJobs = (r) => jobsOf(r).filter((j) => !f.person || j.who.split(",").some((w) => w.trim() === f.person));

  main.replaceChildren(
    h("div", { class: "head" }, h("h1", null, "Déroulé"),
      h("p", { class: "noprint" }, unconfirmed ? `${plural(unconfirmed, "moment")} à confirmer` : "Tout est confirmé",
        openJobs > 0 && [" · ", h("button", { class: "link", type: "button", onclick: () => { f.person = f.person === OPEN ? "" : OPEN; showSchedule(); } },
          f.person === OPEN ? "Tout afficher" : `${plural(openJobs, "mission")} à pourvoir`)])),
    h("p", { class: "printonly" }, `${WEEKEND[f.day]} mai 2027${f.person ? ` · ${f.person}` : ""}`),
    h("div", { class: "tools noprint" },
      dayTabs(f.day, (d) => { f.day = d; showSchedule(); }),
      select([["", "Tout le monde"], ...people.map((p) => [p, p])], f.person, { "aria-label": "Filtrer par personne", onchange: (e) => { f.person = e.target.value; showSchedule(); } }),
      h("button", { class: "btn", type: "button", onclick: () => editMoment({ day: f.day }) }, "Ajouter un moment"),
      h("button", { class: "link", type: "button", onclick: () => window.print() }, "Imprimer / PDF")),
    h("div", { class: "timeline" }, rows.map((r) => h("button", { class: "moment", type: "button", onclick: () => editMoment(r) },
      h("span", { class: "time" }, clock(r.start_time)),
      h("span", null,
        h("strong", null, r.title), !r.confirmed && h("em", null, "à confirmer"),
        h("small", null, [placeOf(r)?.name, r.owner && `Responsable : ${r.owner}`, r.vendors && `Avec : ${r.vendors}`].filter(Boolean).join(" · ")),
        r.notes && h("span", { class: "details" }, r.notes),
        shownJobs(r).length > 0 && h("span", { class: "jobs" }, shownJobs(r).map((j) => h("span", { class: "job" },
          h("span", null, j.title), h("b", { class: j.who === OPEN ? "late" : null }, j.who)))))))),
    rows.length ? "" : h("p", { class: "empty" }, "Rien de prévu avec ces filtres"));
}

// Shared by the schedule and the places: save, delete and cancel around a set of fields.
function editRow({ table, row, heading, fields, values, deleteText, done }) {
  const problem = h("p", { class: "late", role: "alert" });
  const button = h("button", { class: "btn" }, "Enregistrer");
  const finish = (message) => { dialog.close(); toast(message); done(); };
  dialog.replaceChildren(h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      const v = values();
      if (typeof v === "string") { problem.textContent = v; return; }
      button.disabled = true;
      const ok = await saveRow(table, row.id, v);
      button.disabled = false;
      if (ok) finish("Enregistré");
      else problem.textContent = "Ça n'a pas été enregistré. Réessayez.";
    }
  }, h("h2", null, heading), fields, problem,
    h("div", { class: "actions" },
      row.id && h("button", {
        class: "link danger", type: "button",
        onclick: async () => {
          if (!confirm(deleteText)) return;
          const { ok } = await run(sb.from(table).delete().eq("id", row.id));
          if (!ok) { problem.textContent = "Ça n'a pas été supprimé. Réessayez."; return; }
          state[table] = state[table].filter((r) => r.id !== row.id);
          finish("Supprimé");
        }
      }, "Supprimer"),
      h("button", { class: "link", type: "button", onclick: () => dialog.close() }, "Annuler"), button)));
  dialog.showModal();
}

function editMoment(r) {
  const c = {
    title: h("input", { value: r.title || "", required: true, maxlength: 300 }),
    day: select(Object.entries(WEEKEND), r.day),
    time: h("input", { type: "time", value: (r.start_time || "").slice(0, 5) }),
    place: select([["", "—"], ...state.places.map((p) => [p.id, p.name])], r.place_id),
    owner: h("input", { value: r.owner || "", placeholder: "Sabine" }),
    vendors: h("input", { value: r.vendors || "", placeholder: "DJ, photographe" }),
    notes: h("textarea", { rows: 5, value: r.notes || "" }),
    confirmed: h("input", { type: "checkbox", checked: !!r.confirmed })
  };
  const names = [...new Set(state.schedule.flatMap(peopleOf))].filter((n) => n !== OPEN);
  const jobs = h("div", { class: "jobedit" });
  const addJob = (j = {}) => {
    const row = h("div", { class: "jobrow" },
      h("input", { value: j.title || "", placeholder: "Musique", "aria-label": "Mission", maxlength: 300 }),
      h("input", { value: j.who || "", placeholder: OPEN, "aria-label": "Qui", list: "people", maxlength: 200 }),
      h("button", { class: "link danger", type: "button", "aria-label": "Retirer la mission", onclick: () => row.remove() }, "✕"));
    jobs.append(row);
    return row;
  };
  (r.jobs || []).forEach(addJob);
  editRow({
    table: "schedule", row: r, heading: r.id ? "Modifier le moment" : "Nouveau moment",
    deleteText: `Supprimer « ${r.title} » ?`, done: showSchedule,
    fields: [
      field("Ce qui se passe", c.title),
      h("div", { class: "grid2" }, field("Jour", c.day), field("Heure", c.time),
        field("Lieu", c.place), field("Responsable", c.owner)),
      h("div", null, h("h2", null, "Missions"), h("datalist", { id: "people" }, names.map((n) => h("option", { value: n }))), jobs,
        h("button", { class: "link", type: "button", onclick: () => addJob().querySelector("input").focus() }, "+ Ajouter une mission")),
      field("Prestataires, séparés par des virgules", c.vendors),
      field("Détails", c.notes),
      h("label", { class: "check" }, c.confirmed, "Confirmé")
    ],
    values: () => ({
      title: c.title.value.trim() || "Sans titre", day: c.day.value, start_time: c.time.value || null, place_id: c.place.value || null,
      owner: c.owner.value.trim() || null, vendors: c.vendors.value.trim() || null, notes: c.notes.value.trim() || null, confirmed: c.confirmed.checked,
      jobs: [...jobs.children].map((row) => [...row.querySelectorAll("input")].map((i) => i.value.trim()))
        .filter(([title]) => title).map(([title, who]) => ({ title, who: who === OPEN ? "" : who }))
    })
  });
}

/* ---------- Carte ---------- */

// Accepts what Google Maps copies, including "43,3048808, 2,2296892" on a French phone.
function parsePoint(text) {
  const n = (text.match(/-?\d+(?:[.,]\d+)?/g) || []).map((s) => Number(s.replace(",", ".")));
  return n.length === 2 && Math.abs(n[0]) <= 90 && Math.abs(n[1]) <= 180 ? { lat: n[0], lng: n[1] } : null;
}
function metres(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, (b.lat - a.lat) * rad) * 6371000;
}
const distance = (m) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
const mapsLink = (p) => "https://www.google.com/maps/dir/?api=1&destination=" +
  encodeURIComponent(p.lat != null ? `${p.lat},${p.lng}` : `${p.name}, ${p.address || "Montolieu"}`);

// French government address service (IGN Géoplateforme): free, no key.
async function locate(p) {
  let found;
  try {
    const res = await fetch("https://data.geopf.fr/geocodage/search?limit=1&q=" + encodeURIComponent(p.address));
    if (!res.ok) throw new Error(`geocoding ${res.status}`);
    found = (await res.json()).features?.[0];
  } catch (error) {
    console.error(error);
  }
  if (!found) { fail("Adresse introuvable. Placez le lieu en touchant la carte."); return; }
  fail("");
  const [lng, lat] = found.geometry.coordinates;
  if (!confirm(`Trouvé : ${found.properties.label}. Placer « ${p.name} » ici ?`)) return;
  if (await saveRow("places", p.id, { lat, lng })) toast(`${p.name} placé sur la carte`);
  showMap();
}

let leafletLoading;
function loadLeaflet() {
  leafletLoading ??= new Promise((resolve, reject) => {
    document.head.append(h("link", { rel: "stylesheet", href: "../vendor/leaflet-1.9.4.css" }));
    document.head.append(h("script", { src: "../vendor/leaflet-1.9.4.js", onload: resolve, onerror: reject }));
  });
  return leafletLoading;
}
let map;
function closeMap() {
  map?.remove();
  map = null;
}

// The day as numbered stops: moments in a row at the same place are one stop, and coming back is a new one.
function stopsOf(day) {
  const stops = [];
  for (const row of dayRows(day)) {
    const place = placeOf(row);
    if (!row.start_time || !place) continue;
    const last = stops.at(-1);
    if (last?.place === place) last.leave = row.start_time;
    else stops.push({ place, arrive: row.start_time, leave: row.start_time, number: stops.length + 1 });
  }
  return stops;
}

// A slightly bent arrow, always to the same side, so the way there and the way back stay apart.
function drawArrow(a, b) {
  const from = map.project([a.lat, a.lng], 18), to = map.project([b.lat, b.lng], 18);
  const dx = to.x - from.x, dy = to.y - from.y;
  const bend = { x: (from.x + to.x) / 2 - dy * 0.3, y: (from.y + to.y) / 2 + dx * 0.3 };
  const at = (t) => map.unproject(["x", "y"].map((k) => (1 - t) ** 2 * from[k] + 2 * t * (1 - t) * bend[k] + t ** 2 * to[k]), 18);
  L.polyline(Array.from({ length: 21 }, (_, n) => at(n / 20)), { color: "#5B2FD1", weight: 3, smoothFactor: 0, interactive: false }).addTo(map);
  // Halfway along, the curve is parallel to the straight line between its ends.
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  L.marker(at(0.5), {
    interactive: false, keyboard: false, zIndexOffset: -1000,
    icon: L.divIcon({
      className: "arrow", iconSize: [22, 22],
      html: `<svg viewBox="0 0 22 22" style="transform:rotate(${angle}deg)"><path d="M4 2 20 11 4 20 8 11Z"/></svg>`
    })
  }).addTo(map);
}

// Keeps the pins of neighbouring places readable when the map is zoomed out.
function spreadPins(pins) {
  const at = pins.map((pin) => map.latLngToLayerPoint(pin.marker.getLatLng()));
  const shift = pins.map(() => L.point(0, 0));
  const GAP = 40;
  at.forEach((a, i) => at.slice(i + 1).forEach((b, n) => {
    const d = a.distanceTo(b);
    if (d >= GAP) return;
    const push = (d ? b.subtract(a).divideBy(d) : L.point(1, 0)).multiplyBy((GAP - d) / 2);
    shift[i] = shift[i].subtract(push);
    shift[i + 1 + n] = shift[i + 1 + n].add(push);
  }));
  pins.forEach(({ marker, text }, i) => {
    const width = text.length > 2 ? 44 : 30;
    marker.setIcon(L.divIcon({ className: "pin", html: text, iconSize: [width, 30], iconAnchor: [width / 2 - shift[i].x, 15 - shift[i].y] }));
  });
}

async function showMap() {
  closeMap();
  const day = state.mapDay;
  const rows = dayRows(day);
  // A day shows the places of its moments, in order; "all" also lists those no moment uses yet.
  const places = day === "all" ? state.places : [...new Set(rows.map(placeOf).filter(Boolean))];
  const stops = day === "all" ? [] : stopsOf(day);
  // Step numbers on a day ("2·4" when the place is visited twice), letters in the full list.
  const label = (p) => day === "all" ? String.fromCharCode(65 + places.indexOf(p) % 26)
    : stops.filter((s) => s.place === p).map((s) => s.number).join("·") || "•";
  const box = h("div", { class: "map", role: "region", "aria-label": "Carte des lieux" });
  const hint = h("p", { class: "hint", role: "status", hidden: true });
  let placing = null;

  const card = (p) => h("article", { class: "place" },
    h("span", { class: "pin" }, label(p)),
    h("div", null,
      h("strong", null, p.name),
      h("p", { class: "note" }, p.address || "Pas d'adresse",
        rows.some((r) => r.place_id === p.id) && ` · ${rows.filter((r) => r.place_id === p.id && r.start_time).map((r) => clock(r.start_time)).join(", ")}`),
      p.notes && h("p", { class: "note" }, h("b", null, p.notes)),
      p.lat == null && h("p", { class: "late" }, "Pas encore sur la carte"),
      h("div", { class: "links" },
        p.lat == null && p.address && h("button", { class: "link", type: "button", onclick: () => locate(p) }, "Trouver avec l'adresse"),
        h("button", {
          class: "link", type: "button", onclick: () => {
            placing = p;
            hint.textContent = `Touchez la carte à l'endroit de « ${p.name} »`;
            hint.hidden = false;
            box.classList.add("placing");
            map?.dragging.enable();
            hint.scrollIntoView({ block: "center" });
          }
        }, p.lat == null ? "Placer sur la carte" : "Déplacer"),
        h("button", { class: "link", type: "button", onclick: () => editPlace(p) }, "Modifier"),
        h("a", { class: "link", href: mapsLink(p), target: "_blank", rel: "noopener" }, "Itinéraire"))));

  main.replaceChildren(
    h("div", { class: "head" }, h("h1", null, "Carte")),
    h("div", { class: "tools" }, dayTabs(day, (d) => { state.mapDay = d; showMap(); }, { all: "Tous" }),
      h("button", { class: "btn", type: "button", onclick: () => editPlace({}) }, "Ajouter un lieu")),
    hint, box,
    h("p", { class: "touchonly" }, "Deux doigts pour déplacer ou zoomer la carte"),
    stops.length < 2 ? "" : h("section", { class: "trips" }, h("h2", null, "Trajets"), stops.slice(1).map((to, n) => {
      const from = stops[n], a = from.place, b = to.place;
      const placed = a.lat != null && b.lat != null;
      return h("button", {
        type: "button", disabled: !placed, title: placed ? "Voir ce trajet sur la carte" : null,
        onclick: () => { map?.fitBounds([[a.lat, a.lng], [b.lat, b.lng]], { padding: [50, 50], maxZoom: 18 }); box.scrollIntoView({ block: "center" }); }
      }, h("span", { class: "step" }, `${from.number} → ${to.number}`),
        h("span", null, h("b", null, `${a.name} → ${b.name}`),
          h("small", null, [
            `${clock(from.leave)} → ${clock(to.arrive)}`,
            placed ? `${distance(metres(a, b))} à vol d'oiseau` : "lieu à placer pour voir la flèche"
          ].join(" · "))));
    })),
    h("div", { class: "places" }, places.length ? places.map(card) : h("p", { class: "empty" }, "Aucun lieu ce jour-là")));

  try { await loadLeaflet(); } catch { box.replaceChildren(h("p", null, "La carte n'a pas pu se charger. Rechargez la page.")); leafletLoading = null; return; }
  if (!box.isConnected) return;
  closeMap();
  // On touch screens one finger scrolls the page; two fingers move and zoom the map.
  const touch = matchMedia("(pointer: coarse)").matches;
  map = L.map(box, { scrollWheelZoom: false, zoomAnimation: false, zoomSnap: 0.25, zoomControl: false, dragging: !touch }).setView([43.3057, 2.2305], 14);
  L.control.zoom({ position: "bottomleft" }).addTo(map);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: "&copy; <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a>"
  }).addTo(map);
  const placed = places.filter((p) => p.lat != null);
  const pins = placed.map((p) => ({
    text: label(p), marker: L.marker([p.lat, p.lng], { title: p.name, icon: L.divIcon({ className: "pin" }) }).bindPopup(h("strong", null, p.name)).addTo(map)
  }));
  map.on("zoomend", () => spreadPins(pins));
  stops.slice(1).forEach((to, n) => {
    const from = stops[n];
    if (from.place.lat != null && to.place.lat != null) drawArrow(from.place, to.place);
  });
  if (placed.length) map.fitBounds(placed.map((p) => [p.lat, p.lng]), { padding: [35, 35], maxZoom: 17 });
  spreadPins(pins);
  map.on("click", async (e) => {
    if (!placing) return;
    const p = placing;
    placing = null;
    if (await saveRow("places", p.id, { lat: e.latlng.lat, lng: e.latlng.lng })) toast(`${p.name} placé sur la carte`);
    showMap();
  });
}

function editPlace(p) {
  const c = {
    name: h("input", { value: p.name || "", required: true, maxlength: 200 }),
    address: h("input", { value: p.address || "" }),
    point: h("input", { value: p.lat != null ? `${p.lat}, ${p.lng}` : "", placeholder: "43.3057, 2.2305", autocomplete: "off" }),
    notes: h("textarea", { rows: 4, value: p.notes || "", placeholder: "Accès, places de parking, clés, contact…" })
  };
  editRow({
    table: "places", row: p, heading: p.id ? "Modifier le lieu" : "Nouveau lieu",
    deleteText: `Supprimer « ${p.name} » ? Les moments du déroulé resteront, sans lieu.`,
    done: () => { if (!p.id) state.mapDay = "all"; for (const r of state.schedule) if (!placeOf(r)) r.place_id = null; showMap(); },
    fields: [field("Nom", c.name), field("Adresse", c.address), field("Coordonnées, à coller depuis Google Maps", c.point), field("Notes", c.notes)],
    values: () => {
      const point = c.point.value.trim() ? parsePoint(c.point.value) : { lat: null, lng: null };
      if (!point) return "Coordonnées illisibles. Exemple : 43.3057, 2.2305";
      return { name: c.name.value.trim() || "Sans nom", address: c.address.value.trim() || null, notes: c.notes.value.trim() || null, ...point };
    }
  });
}

/* ---------- Start ---------- */

$("logout").addEventListener("click", async () => { await sb.auth.signOut({ scope: "local" }); showLogin(); });
window.addEventListener("hashchange", route);
// Two people use this: pick up the other's changes when coming back to the tab,
// unless something is being edited or typed.
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || $("tabs").hidden || dialog.open) return;
  if (!(await load())) return;
  const typing = document.activeElement?.matches("input, select, textarea");
  if (!typing && !dialog.open) route();
});
const { data } = await sb.auth.getSession();
if (data.session) start();
else showLogin();
