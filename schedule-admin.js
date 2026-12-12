/* Shared admin core for Midweek, Sunday and Field Service schedules.
   Each page calls startAdmin(cfg) with its collection names and its item form.
   Firestore layout + rules: docs/MIDWEEK_SYNC.md in the CongSchedy app repo.

   {cfg.collection}/{id}                          name, status, publishedAt, weekCount, firstDate, lastDate
   {cfg.collection}/{id}/{cfg.itemsCollection}/{x}  the item + published flag
   meta_data/{cfg.metaDoc}                         version, oldestVersion, changes[] (last 50)
   Drafts are never logged. Publish / unpublish / delete of a published schedule, and item edits of a
   published schedule, are logged in the same transaction as the data. */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, doc, getDocs, runTransaction, query, orderBy } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDq-NkomNItBZorK7GQqvcFwSvFB5oHMaA",
  authDomain: "schedy-congegation.firebaseapp.com",
  projectId: "schedy-congegation",
  storageBucket: "schedy-congegation.firebasestorage.app",
  messagingSenderId: "642904120818",
  appId: "1:642904120818:web:6a1cd7c2cd0dc460d41f6b",
  measurementId: "G-9S01FNLFZ3"
};
const fbApp = initializeApp(firebaseConfig), auth = getAuth(fbApp), db = getFirestore(fbApp);

const LOCK_PUBLISHED = true;
const KEEP_CHANGES = 50, MAX_BATCH = 490;

/* ── helpers shared with the page-specific form code ── */
export const $  = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
export const val = (name, root = document) => ($(`[name="${name}"]`, root)?.value ?? '').trim();
export const num = (name, root = document) => { const v = parseInt(val(name, root), 10); return Number.isFinite(v) ? v : null; };
export const setField = (name, v) => { const el = $(`[name="${name}"]`); if (el) el.value = v ?? ''; };

const parseISO = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const toISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmt = (iso, o = { weekday:'short', day:'numeric', month:'short', year:'numeric' }) => iso ? parseISO(iso).toLocaleDateString('en-IN', o) : '—';

const state = { schedules: [], cur: null, editing: null, dirty: false };
export const markDirty = () => { state.dirty = true; };

/* ── members, for the "who does this part" dropdowns ──
   A part is stored as its name (what the app shows, and what older data already has) plus <field>Id = the member id,
   which is how the app links the part to a signed-in user and to that user's family. "Other" keeps a free-typed name
   (visiting speaker, someone not in Members yet). */
const OTHER = '__other';
const people = { list: [] };
async function loadPeople() {
  try {
    const snap = await getDocs(collection(db, 'members'));
    people.list = snap.docs.map(d => ({ id: d.id, name: String(d.data().name || '').trim() })).filter(m => m.name)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  } catch (e) { console.error(e); people.list = []; }
}
function preparePerson(sel) {
  let other = sel.parentElement.querySelector('.person-other');
  if (!other) {
    other = document.createElement('input');
    other.className = 'person-other'; other.placeholder = 'Type a name'; other.autocomplete = 'off'; other.hidden = true;
    sel.after(other);
    sel.addEventListener('change', () => { other.hidden = sel.value !== OTHER; if (!other.hidden) other.focus(); });
  }
  const keep = sel.value;
  sel.innerHTML = `<option value="">— Select —</option>` + people.list.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')
    + `<option value="${OTHER}">Other (type a name)…</option>`;
  if (keep) sel.value = keep;
  return other;
}
/* the chosen person of a <select data-person name="…"> as { name, id } (id is '' for "Other" / nothing chosen) */
export function person(name, root = document) {
  const sel = $(`[name="${name}"]`, root); if (!sel) return { name: '', id: '' };
  if (sel.value === OTHER) return { name: (sel.parentElement.querySelector('.person-other')?.value || '').trim(), id: '' };
  const m = sel.value && people.list.find(x => x.id === sel.value);
  return m ? { name: m.name, id: m.id } : { name: '', id: '' };
}
/* show a stored part: by id; else by exact (case-insensitive) name of a member; else keep the old text under "Other" */
export function setPerson(name, text, id, root = document) {
  const sel = $(`[name="${name}"]`, root); if (!sel) return;
  const other = preparePerson(sel);
  const t = String(text ?? '').trim();
  const m = (id && people.list.find(x => x.id === id)) || (t && people.list.find(x => x.name.toLowerCase() === t.toLowerCase()));
  if (m) { sel.value = m.id; other.value = ''; }
  else if (t) { sel.value = OTHER; other.value = t; }
  else { sel.value = ''; other.value = ''; }
  other.hidden = sel.value !== OTHER;
}
export function initPersons(root = document) { $$('select[data-person]', root).forEach(preparePerson); }

export function startAdmin(cfg) {
  const noun = cfg.noun, nouns = cfg.nouns || cfg.noun + 's', Noun = noun[0].toUpperCase() + noun.slice(1);
  document.title = cfg.title;
  const META = doc(db, 'meta_data', cfg.metaDoc);
  const schedRef = id => doc(db, cfg.collection, id);
  const itemRef = (sid, iid) => doc(db, cfg.collection, sid, cfg.itemsCollection, iid);
  const newId = () => doc(collection(db, cfg.collection)).id;

  /* ── shell with left sidebar (matches react app layout) ── */
  const navItems = (cfg.nav || []).map(n => {
    const icon = n.href.includes('index') ? 'bell' : n.href.includes('midweek') ? 'calendar' : n.href.includes('sunday') ? 'sun' : n.href.includes('field') ? 'map' : 'users';
    return `<a class="nav-item${n.current ? ' active' : ''}" href="${n.href}" title="${esc(n.label)}">
      <span class="menu-icon" aria-hidden="true">${sidebarIcon(icon)}</span>
      <span class="nav-label">${esc(n.label)}</span>
    </a>`;
  }).join('');

  function sidebarIcon(name) {
    const icons = {
      bell: '<svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
      calendar: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
      sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
      map: '<svg viewBox="0 0 24 24"><path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6z"/><path d="M9 3v15M15 6v15"/></svg>',
      users: '<svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    };
    return icons[name] || icons.calendar;
  }

  $('#app').innerHTML = `
  <div class="app-shell" id="shell">
    <aside class="d-sidebar" id="sidebar">
      <div class="d-sidebar-header">
        <a href="index.html" class="brand-logo">
          <span class="brand-mark"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg></span>
          <span class="brand-label">Schedy Admin</span>
        </a>
      </div>
      <button type="button" class="sidebar-edge-toggle" id="sidebarToggle" aria-label="Collapse sidebar">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg>
      </button>
      <nav class="d-nav" aria-label="Main">
        <div class="nav-section-label">Manage</div>
        ${navItems}
      </nav>
      <div class="d-footer">
        <div class="powered">Powered by Schedy</div>
      </div>
    </aside>
    <div class="main-area">
      <div class="wrap">
        <section class="screen" id="login" hidden>
          <div class="top"><h1>${esc(cfg.adminTitle)}</h1></div>
          <div class="card grid">
            <label class="f"><span>Email</span><input id="email" type="email" autocomplete="username"></label>
            <label class="f"><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
            <button class="primary big" id="loginBtn">Sign in</button>
          </div>
        </section>

        <section class="screen" id="home" hidden>
          <div class="top"><h1>${esc(cfg.title)}</h1><button class="ghost small" id="logoutBtn">Sign out</button></div>
          <button class="primary big" id="createBtn">+ Create a schedule</button>
          <div id="homeEmpty" class="empty">No schedules yet. Create one to start adding ${nouns}.</div>
          <div id="schedList" style="margin-top:16px"></div>
        </section>

        <section class="screen" id="schedule" hidden>
          <div class="top"><button class="icon" id="schedBack" aria-label="Back">←</button><h1>Schedule</h1><span class="chip" id="schedStatus">Draft</span></div>
          <div class="card">
            <label class="f"><span>Schedule name</span><input id="schedName" autocomplete="off" placeholder="${esc(cfg.namePlaceholder || 'e.g. Jan – Mar 2027')}"></label>
            <div class="row" style="margin-top:12px">
              <button class="primary small" id="publishBtn">Publish</button>
              <button class="ghost small" id="unpublishBtn">Unpublish (back to draft)</button>
              <button class="danger small" id="deleteSchedBtn">Delete schedule</button>
            </div>
          </div>
          <p class="hint" id="lockNote">This schedule is published. Unpublish it to add, edit or delete ${nouns}.</p>
          <button class="primary big" id="addItemBtn">+ Add a ${noun}</button>
          <div id="itemEmpty" class="empty">No ${nouns} yet. Tap “Add a ${noun}”.</div>
          <div id="itemList" style="margin-top:16px"></div>
        </section>

        <section class="screen" id="item" hidden>
          <div class="top"><button class="icon" id="itemBack" aria-label="Back">←</button><h1 id="itemTitle">Add ${noun}</h1></div>
          <form id="form" onsubmit="return false">${cfg.formHtml}</form>
          <div class="bar"><div class="in"><button type="button" class="ghost" id="itemCancel">Cancel</button><button type="button" class="primary" id="itemSave">Save ${noun}</button></div></div>
        </section>
      </div>
    </div>
  </div>`;

  /* sidebar collapse */
  const shell = $('#shell'), side = $('#sidebar'), tog = $('#sidebarToggle');
  const saved = localStorage.getItem('schedy-sidebar-collapsed') === '1';
  if (saved) { shell.classList.add('sidebar-collapsed'); side.classList.add('collapsed'); }
  tog.onclick = () => {
    const c = side.classList.toggle('collapsed');
    shell.classList.toggle('sidebar-collapsed', c);
    localStorage.setItem('schedy-sidebar-collapsed', c ? '1' : '0');
    tog.setAttribute('aria-label', c ? 'Expand sidebar' : 'Collapse sidebar');
    tog.innerHTML = c
      ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 18l6-6-6-6"/></svg>'
      : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 18l-6-6 6-6"/></svg>';
  };

  $('#form').addEventListener('input', markDirty);
  cfg.setup?.();

  const current = () => state.schedules.find(s => s.id === state.cur);
  const isPub = s => s?.status === 'published';
  const locked = s => LOCK_PUBLISHED && isPub(s);

  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2200); }

  /* run a cloud action with a thin top progress bar (old content stays visible); returns true on success */
  async function busy(fn) {
    const bar = document.querySelector('.top-progress') || (() => {
      const el = document.createElement('div'); el.className = 'top-progress'; document.body.prepend(el); return el;
    })();
    bar.classList.add('on');
    try { await fn(); return true; }
    catch (e) { console.error(e); toast('Failed: ' + (e.code || e.message)); return false; }
    finally { bar.classList.remove('on'); }
  }

  /* ═════ the one write path: data + log entries + version bump, atomically ═════ */
  async function commit({ sets = [], deletes = [], log = [] }) {
    if (sets.length + deletes.length + 1 > 500) throw new Error('Too many documents for one transaction');
    await runTransaction(db, async tx => {
      let meta = { version: 0, changes: [] };
      if (log.length) { const m = await tx.get(META); if (m.exists()) meta = m.data(); }   // all reads before writes
      sets.forEach(([ref, data]) => tx.set(ref, data, { merge: true }));
      deletes.forEach(ref => tx.delete(ref));
      if (log.length) {
        let v = meta.version || 0;
        let changes = [...(meta.changes || [])];
        log.forEach(e => changes.push({ v: ++v, ...e }));
        changes = changes.slice(-KEEP_CHANGES);
        tx.set(META, { version: v, oldestVersion: changes[0].v, changes });
      }
    });
  }

  const summary = s => {
    const ds = s.items.map(w => w.date).sort();
    return { weekCount: ds.length, firstDate: ds[0] || '', lastDate: ds[ds.length - 1] || '' };
  };
  const schedDoc = s => ({ name: s.name || '', status: s.status, publishedAt: s.publishedAt || null, ...summary(s) });
  const itemDoc = (s, w) => ({ ...w, scheduleId: s.id, published: isPub(s) });

  async function loadSchedules() {
    const snap = await getDocs(collection(db, cfg.collection));
    state.schedules = snap.docs.map(d => ({ id: d.id, ...d.data(), items: null }));
    state.schedules.sort((a, b) => (b.firstDate || '').localeCompare(a.firstDate || ''));
  }
  async function loadItems(s) {
    if (s.items) return;
    const snap = await getDocs(query(collection(db, cfg.collection, s.id, cfg.itemsCollection), orderBy('date')));
    s.items = snap.docs.map(d => ({ ...d.data(), id: d.id }));
  }

  /* ── navigation ── */
  function go(screen) {
    ['login', 'home', 'schedule', 'item'].forEach(id => { $('#' + id).hidden = id !== screen; });
    window.scrollTo(0, 0);
    if (screen === 'home') renderHome();
    if (screen === 'schedule') renderSchedule();
  }

  /* ═════ LOGIN ═════ */
  $('#loginBtn').onclick = async () => {
    try { await signInWithEmailAndPassword(auth, $('#email').value.trim(), $('#password').value); }
    catch (e) { toast('Sign-in failed'); }
  };
  $('#logoutBtn').onclick = () => signOut(auth);
  onAuthStateChanged(auth, async user => {
    if (!user) { state.schedules = []; go('login'); return; }
    if (await busy(async () => { await loadSchedules(); await loadPeople(); })) { initPersons(); go('home'); }
  });

  /* ═════ HOME ═════ */
  function rangeText(s) {
    if (!s.weekCount) return `No ${nouns}`;
    const short = { day:'numeric', month:'short', year:'numeric' };
    return `${s.weekCount} ${s.weekCount > 1 ? nouns : noun} · ${s.firstDate === s.lastDate ? fmt(s.firstDate, short) : fmt(s.firstDate, short) + ' – ' + fmt(s.lastDate, short)}`;
  }
  function renderHome() {
    $('#homeEmpty').hidden = state.schedules.length > 0;
    $('#schedList').innerHTML = state.schedules.map(s => `
      <div class="card item" data-id="${s.id}">
        <div class="main" data-act="open"><div class="t">${esc(s.name || 'Untitled schedule')}</div><div class="m">${esc(rangeText(s))}</div></div>
        <span class="chip ${s.status}">${isPub(s) ? 'Published' : 'Draft'}</span>
        <div class="btns"><button class="ghost small" data-act="open">Open</button><button class="danger small" data-act="delete">Delete</button></div>
      </div>`).join('');
  }

  $('#createBtn').onclick = async () => {
    const s = { id: newId(), name: `Schedule ${state.schedules.length + 1}`, status: 'draft', publishedAt: null, items: [] };
    if (!await busy(() => commit({ sets: [[schedRef(s.id), schedDoc(s)]] }))) return;
    state.schedules.push(s); state.cur = s.id; go('schedule');
    const n = $('#schedName'); n.focus(); n.select();
  };

  $('#schedList').addEventListener('click', async e => {
    const act = e.target.closest('[data-act]')?.dataset.act, id = e.target.closest('.item')?.dataset.id;
    if (!act || !id) return;
    if (act === 'open') { const s = state.schedules.find(x => x.id === id); if (await busy(() => loadItems(s))) { state.cur = id; go('schedule'); } }
    if (act === 'delete') deleteSchedule(id);
  });

  async function deleteSchedule(id) {
    const s = state.schedules.find(x => x.id === id); if (!s) return;
    if (!confirm(`Delete “${s.name || 'Untitled schedule'}” and all its ${nouns}? This cannot be undone.`)) return;
    const ok = await busy(async () => {
      const items = await getDocs(collection(db, cfg.collection, id, cfg.itemsCollection));
      await commit({
        deletes: [...items.docs.map(d => d.ref), schedRef(id)],
        log: isPub(s) ? [{ type: 'schedule', action: 'deleted', scheduleId: id }] : [],   // phones remove it and all its items
      });
    });
    if (!ok) return;
    state.schedules = state.schedules.filter(x => x.id !== id);
    if (state.cur === id) state.cur = null;
    go('home'); toast('Schedule deleted');
  }

  /* ═════ SCHEDULE ═════ */
  function renderSchedule() {
    const s = current(); if (!s) return go('home');
    const lock = locked(s), pub = isPub(s);
    $('#schedName').value = s.name || ''; $('#schedName').readOnly = lock;
    const chip = $('#schedStatus'); chip.textContent = pub ? 'Published' : 'Draft'; chip.className = 'chip ' + s.status;
    $('#publishBtn').hidden = pub; $('#unpublishBtn').hidden = !pub; $('#lockNote').hidden = !lock; $('#addItemBtn').hidden = lock;
    $('#itemEmpty').hidden = s.items.length > 0;
    $('#itemList').innerHTML = s.items.map(w => `
      <div class="card item" data-wid="${w.id}">
        <div class="main" data-act="edit"><div class="t">${esc(fmt(w.date))}</div>
          <div class="m">${esc(cfg.summary(w) || 'No details yet')}</div></div>
        <div class="btns"><button class="ghost small" data-act="edit">${lock ? 'View' : 'Edit'}</button>${lock ? '' : '<button class="danger small" data-act="delete">Delete</button>'}</div>
      </div>`).join('');
  }

  $('#schedBack').onclick = () => { state.cur = null; go('home'); };

  $('#schedName').addEventListener('change', async e => {          // saved when the field loses focus (1 write, not one per key)
    const s = current(); if (!s || locked(s)) return;
    s.name = e.target.value;
    await busy(() => commit({ sets: [[schedRef(s.id), { name: s.name }]] }));
  });

  async function setStatus(status) {
    const s = current();
    if (status === 'published') {
      if (!s.items.length) { alert(`Add at least one ${noun} before publishing.`); return; }
      if (s.items.length > MAX_BATCH) { alert('Too many items for one schedule.'); return; }
    }
    const next = { ...s, status, publishedAt: status === 'published' ? new Date().toISOString() : null };
    const ok = await busy(() => commit({
      sets: [[schedRef(s.id), schedDoc(next)], ...s.items.map(w => [itemRef(s.id, w.id), { published: status === 'published' }])],
      log: [{ type: 'schedule', action: status === 'published' ? 'published' : 'unpublished', scheduleId: s.id }],
    }));
    if (!ok) return;
    s.status = next.status; s.publishedAt = next.publishedAt;
    renderSchedule(); toast(status === 'published' ? 'Schedule published' : 'Back to draft');
  }
  $('#publishBtn').onclick = () => setStatus('published');
  $('#unpublishBtn').onclick = () => setStatus('draft');
  $('#deleteSchedBtn').onclick = () => deleteSchedule(state.cur);
  $('#addItemBtn').onclick = () => openItem(null);

  $('#itemList').addEventListener('click', async e => {
    const act = e.target.closest('[data-act]')?.dataset.act, wid = e.target.closest('.item')?.dataset.wid;
    if (!act || !wid) return;
    if (act === 'edit') openItem(wid);
    if (act === 'delete') {
      const s = current(), w = s.items.find(x => x.id === wid);
      if (!w || !confirm(`Delete the ${noun} of ${fmt(w.date)}?`)) return;
      const rest = s.items.filter(x => x.id !== wid);
      const ok = await busy(() => commit({
        sets: [[schedRef(s.id), schedDoc({ ...s, items: rest })]], deletes: [itemRef(s.id, wid)],
        log: isPub(s) ? [{ type: 'week', action: 'deleted', scheduleId: s.id, weekId: wid }] : [],
      }));
      if (!ok) return;
      s.items = rest; renderSchedule(); toast(`${Noun} deleted`);
    }
  });

  /* ═════ ITEM FORM ═════ */
  function openItem(itemId) {
    const s = current(); if (!s) return;
    const lock = locked(s); state.editing = itemId;
    if (itemId) cfg.fill(s.items.find(w => w.id === itemId));
    else {
      cfg.fill({});
      const last = s.items[s.items.length - 1];
      if (last) { const d = parseISO(last.date); d.setDate(d.getDate() + (cfg.nextDateStepDays || 7)); setField('date', toISO(d)); }
    }
    $('#itemTitle').textContent = lock ? `View ${noun}` : itemId ? `Edit ${noun}` : `Add ${noun}`;
    $$('#form input').forEach(i => { i.readOnly = lock; });
    $$('#form select').forEach(i => { i.disabled = lock; });
    $$('#form button').forEach(b => { b.hidden = lock; });
    $('#itemSave').hidden = lock; $('#itemCancel').textContent = lock ? 'Back' : 'Cancel';
    state.dirty = false; go('item');
  }

  function leaveItem() {
    if (state.dirty && !confirm(`Discard your changes to this ${noun}?`)) return;
    state.editing = null; state.dirty = false; go('schedule');
  }
  $('#itemBack').onclick = leaveItem; $('#itemCancel').onclick = leaveItem;

  $('#itemSave').onclick = async () => {
    const s = current(); if (!s || locked(s)) return;
    const data = cfg.collect();
    if (!data.date) { toast('Pick the date'); $('[name="date"]').focus(); return; }
    if (s.items.some(w => w.date === data.date && w.id !== state.editing)) { toast('This schedule already has a ' + noun + ' on ' + fmt(data.date, { day:'numeric', month:'short', year:'numeric' })); return; }
    const item = { ...data, id: state.editing || newId() };
    const items = [...s.items.filter(w => w.id !== item.id), item].sort((a, b) => a.date.localeCompare(b.date));
    const { id, ...fields } = itemDoc(s, item);
    const ok = await busy(() => commit({
      sets: [[itemRef(s.id, item.id), fields], [schedRef(s.id), schedDoc({ ...s, items })]],
      log: isPub(s) ? [{ type: 'week', action: 'updated', scheduleId: s.id, weekId: item.id }] : [],   // only when members can already see this schedule
    }));
    if (!ok) return;
    s.items = items; state.editing = null; state.dirty = false; go('schedule'); toast(`${Noun} saved`);
  };
}
