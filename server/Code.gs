// Family Vault server. Runs as the owner, so files stay in the owner's Google Drive.
// Every request must carry a Google ID token for an email listed in the Members sheet.
const TABS = {
  Members: ['email', 'role', 'sub', 'addedAt'],
  People: ['id', 'name', 'relation', 'folderId', 'createdAt', 'status', 'memberEmail', 'locked'],
  Documents: ['id', 'personId', 'type', 'title', 'number', 'issued', 'expires', 'notes', 'files', 'updatedAt', 'updatedBy', 'status', 'locked'],
  Log: ['time', 'email', 'action', 'detail'],
};
const MAX_BYTES = 10 * 1024 * 1024;
const MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const props = () => PropertiesService.getScriptProperties();

// Run once by hand from the Apps Script editor.
function setup() {
  if (props().getProperty('SHEET_ID')) throw new Error('Already set up.');
  const root = DriveApp.createFolder('Family Vault');
  const book = SpreadsheetApp.create('Family Vault index');
  DriveApp.getFileById(book.getId()).moveTo(root);
  Object.keys(TABS).forEach((name, i) => {
    const tab = i ? book.insertSheet(name) : book.getSheets()[0].setName(name);
    tab.appendRow(TABS[name]);
    tab.setFrozenRows(1);
  });
  props().setProperties({ ROOT_ID: root.getId(), SHEET_ID: book.getId() });
  add('Members', { email: Session.getEffectiveUser().getEmail().toLowerCase(), role: 'owner', sub: '', addedAt: now() });
}

function doGet() { return reply({ ok: true, data: 'Family Vault server is running.' }); }

function doPost(e) {
  let lock;
  try {
    const req = JSON.parse(e.postData.contents);
    const user = signIn(req.token);
    const action = Object.prototype.hasOwnProperty.call(ACTIONS, req.action) && ACTIONS[req.action];
    if (!action) fail('bad_request', 'Unknown action.');
    if (action.owner && user.role !== 'owner') fail('forbidden', 'Only the vault owner can do that.');
    if (action.write) { lock = LockService.getScriptLock(); lock.waitLock(30000); }
    const data = action.run(req.data || {}, user);
    if (action.write || action.log) add('Log', { time: now(), email: user.email, action: req.action, detail: (data && data.id) || '' });
    return reply({ ok: true, data: data });
  } catch (err) {
    if (!err.code) console.error(err);
    return reply({ ok: false, code: err.code || 'server_error', message: err.code ? err.message : 'Something went wrong. Try again.' });
  } finally {
    if (lock) { SpreadsheetApp.flush(); lock.releaseLock(); }
  }
}

function signIn(token) {
  if (!token || typeof token !== 'string' || token.length > 4096) fail('signed_out', 'Sign in again.');
  const cache = CacheService.getScriptCache();
  const key = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  let claims = JSON.parse(cache.get(key) || 'null');
  if (!claims) {
    // Google checks the token's signature here.
    const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) fail('signed_out', 'Sign in again.');
    const t = JSON.parse(res.getContentText());
    claims = { aud: t.aud, iss: t.iss, exp: Number(t.exp), sub: t.sub, email: String(t.email || '').toLowerCase(), verified: String(t.email_verified) === 'true' };
    cache.put(key, JSON.stringify(claims), 600);
  }
  const clientId = props().getProperty('CLIENT_ID');
  const good = clientId && claims.aud === clientId && claims.sub && claims.verified && claims.email.endsWith('@gmail.com')
    && ['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) && claims.exp * 1000 > Date.now();
  if (!good) fail('signed_out', 'Sign in again with a Gmail account.');
  const member = rows('Members').find(m => m.email === claims.email);
  if (!member || (member.sub && member.sub !== claims.sub)) fail('not_member', 'This account has not been invited. Ask the vault owner to add ' + claims.email + '.');
  if (!member.sub) put('Members', member, { sub: claims.sub });
  return { email: member.email, role: member.role };
}

const ACTIONS = {
  // Locked documents are left out here, so other members are not even told that they exist.
  list: { run: (d, user) => {
    const people = rows('People').filter(active), owner = user.role === 'owner';
    return {
      me: user,
      people: people.map(p => Object.assign(
        { id: p.id, name: p.name, relation: p.relation, mine: isMine(p, user), locked: !!p.locked, canOpen: canOpen(p, user), canLock: canLock(p, user) },
        owner ? { memberEmail: p.memberEmail } : {})),
      documents: rows('Documents').filter(x => active(x) && canSee(x, people.find(p => p.id === x.personId), user)).map(publicDoc),
      members: owner ? rows('Members').map(m => ({ email: m.email, role: m.role })) : [],
    };
  } },

  savePerson: { write: true, run: (d, user) => {
    const fields = { name: text(d.name, 80, 'Name'), relation: text(d.relation, 40) };
    if (d.id) {
      const p = find('People', d.id);
      mustManage(p, user);
      DriveApp.getFolderById(p.folderId).setName(fields.name);
      return { id: put('People', p, fields).id };
    }
    const folder = DriveApp.getFolderById(props().getProperty('ROOT_ID')).createFolder(fields.name);
    return { id: add('People', Object.assign({ id: Utilities.getUuid(), folderId: folder.getId(), createdAt: now(), status: 'active' }, fields)).id };
  } },

  deletePerson: { write: true, run: (d, user) => {
    const p = find('People', d.id);
    mustManage(p, user);
    if (rows('Documents').some(x => active(x) && x.personId === p.id)) fail('bad_request', 'Move or delete this person\'s documents first.');
    put('People', p, { status: 'deleted' });
    return { id: p.id };
  } },

  // Creates or edits the details. Files are added one at a time with addFile.
  saveDocument: { write: true, run: (d, user) => {
    const person = find('People', d.personId);
    if (!canOpen(person, user)) fail('forbidden', 'This book is locked.');
    const fields = {
      personId: person.id, type: text(d.type, 60, 'Type'), title: text(d.title, 120, 'Title'), number: text(d.number, 80),
      issued: date(d.issued), expires: date(d.expires), notes: text(d.notes, 2000), updatedAt: now(), updatedBy: user.email,
    };
    if (!d.id) {
      if (d.locked && !canLock(person, user)) fail('forbidden', 'You can only lock documents in your own book.');
      return publicDoc(add('Documents', Object.assign({ id: Utilities.getUuid(), files: '[]', status: 'active', locked: d.locked ? 'yes' : '' }, fields)));
    }
    const doc = findDoc(d.id, user);
    if (d.updatedAt !== doc.updatedAt) fail('conflict', 'Someone else changed this document. Reload it and try again.');
    if (doc.personId !== person.id) {
      if (doc.locked) fail('bad_request', 'Unlock this document before you move it.');
      mustManage(find('People', doc.personId), user);
      JSON.parse(doc.files).forEach(f => DriveApp.getFileById(f.id).moveTo(DriveApp.getFolderById(person.folderId)));
    }
    return publicDoc(put('Documents', doc, fields));
  } },

  addFile: { write: true, run: (d, user) => {
    const doc = findDoc(d.id, user);
    if (!MIME.includes(d.mime)) fail('bad_request', 'Use a JPG, PNG, WebP or PDF file.');
    if (typeof d.base64 !== 'string' || !d.base64 || d.base64.length > MAX_BYTES * 4 / 3 + 4) fail('bad_request', 'Each file must be 10 MB or smaller.');
    const name = text(d.name, 150, 'File name');
    const file = DriveApp.getFolderById(find('People', doc.personId).folderId).createFile(Utilities.newBlob(Utilities.base64Decode(d.base64), d.mime, name));
    const files = JSON.parse(doc.files).concat({ id: file.getId(), name: name, mime: d.mime, size: file.getSize() });
    return publicDoc(put('Documents', doc, { files: JSON.stringify(files), updatedAt: now(), updatedBy: user.email }));
  } },

  removeFile: { write: true, run: (d, user) => {
    const doc = findDoc(d.id, user), files = JSON.parse(doc.files);
    if (!files.some(f => f.id === d.fileId)) fail('not_found', 'That file is no longer there.');
    DriveApp.getFileById(d.fileId).setTrashed(true);
    return publicDoc(put('Documents', doc, { files: JSON.stringify(files.filter(f => f.id !== d.fileId)), updatedAt: now(), updatedBy: user.email }));
  } },

  // Only files recorded on an active document can be read, never the rest of the owner's Drive.
  getFile: { log: true, run: (d, user) => {
    const doc = findDoc(d.id, user), f = JSON.parse(doc.files).find(x => x.id === d.fileId);
    if (!f) fail('not_found', 'That file is no longer there.');
    return { id: doc.id, name: f.name, mime: f.mime, base64: Utilities.base64Encode(DriveApp.getFileById(f.id).getBlob().getBytes()) };
  } },

  deleteDocument: { write: true, run: (d, user) => {
    const doc = findDoc(d.id, user);
    JSON.parse(doc.files).forEach(f => DriveApp.getFileById(f.id).setTrashed(true));
    put('Documents', doc, { status: 'deleted', updatedAt: now(), updatedBy: user.email });
    return { id: doc.id };
  } },

  // Locks a whole book (kind "person") or one document (kind "document").
  setLock: { write: true, run: (d, user) => {
    const isBook = d.kind === 'person', row = isBook ? find('People', d.id) : findDoc(d.id, user);
    if (!canLock(isBook ? row : find('People', row.personId), user)) fail('forbidden', 'Only the person this book belongs to can lock or unlock it.');
    put(isBook ? 'People' : 'Documents', row, { locked: d.locked === true ? 'yes' : '' });
    return { id: row.id };
  } },

  // Gives a book to a member. An empty email leaves it with no member.
  linkBook: { write: true, owner: true, run: d => {
    const p = find('People', d.id), email = text(d.email, 120).toLowerCase();
    if (email && !rows('Members').some(m => m.email === email)) fail('bad_request', 'Invite that Gmail address first.');
    if (email && rows('People').some(x => active(x) && x.id !== p.id && x.memberEmail === email)) fail('bad_request', 'That member already has a book.');
    put('People', p, { memberEmail: email });
    return { id: p.id };
  } },

  addMember: { write: true, owner: true, run: d => {
    const email = text(d.email, 120, 'Email').toLowerCase();
    if (!/^[a-z0-9._%+-]+@gmail\.com$/.test(email)) fail('bad_request', 'Enter a Gmail address.');
    if (rows('Members').some(m => m.email === email)) fail('bad_request', 'That person is already a member.');
    add('Members', { email: email, role: 'member', sub: '', addedAt: now() });
    return { id: email };
  } },

  removeMember: { write: true, owner: true, run: d => {
    const m = rows('Members').find(x => x.email === d.email);
    if (!m) fail('not_found', 'That member is no longer there.');
    if (m.role === 'owner') fail('bad_request', 'The owner cannot be removed.');
    // A locked book stays locked. Only the vault owner can open it until it is linked again.
    rows('People').filter(p => p.memberEmail === m.email).forEach(p => put('People', p, { memberEmail: '' }));
    tab('Members').deleteRow(m._row);
    return { id: m.email };
  } },
};

// Lock rules. "Mine" means the vault owner linked this book to my Gmail address.
function isMine(p, user) { return !!p.memberEmail && p.memberEmail === user.email; }
function canOpen(p, user) { return !p.locked || user.role === 'owner' || isMine(p, user); }
function canLock(p, user) { return isMine(p, user) || (user.role === 'owner' && !p.memberEmail); }
function canSee(doc, p, user) { return user.role === 'owner' || (!!p && (isMine(p, user) || (!p.locked && !doc.locked))); }
// Once a book belongs to a member, only that member or the owner can rename it, delete it or move documents out of it.
function mustManage(p, user) {
  if (user.role !== 'owner' && !isMine(p, user) && (p.memberEmail || p.locked)) fail('forbidden', 'This book belongs to another member.');
}
function findDoc(id, user) {
  const doc = find('Documents', id);
  if (!canSee(doc, rows('People').find(p => p.id === doc.personId), user)) fail('not_found', 'That item is no longer there.');
  return doc;
}

// Helpers
function fail(code, message) { const e = new Error(message); e.code = code; throw e; }
function now() { return new Date().toISOString(); }
function active(r) { return r.status === 'active'; }
function text(v, max, required) {
  const s = String(v == null ? '' : v).trim();
  if (required && !s) fail('bad_request', required + ' is required.');
  if (s.length > max) fail('bad_request', (required || 'A field') + ' is too long.');
  return s;
}
function date(v) { const s = text(v, 10); if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) fail('bad_request', 'Enter a valid date.'); return s; }
function tab(name) { return SpreadsheetApp.openById(props().getProperty('SHEET_ID')).getSheetByName(name); }
function rows(name) {
  return tab(name).getDataRange().getValues().slice(1).map((r, i) => {
    const o = { _row: i + 2 };
    TABS[name].forEach((k, c) => { o[k] = String(r[c]); });
    return o;
  });
}
function find(name, id) { return rows(name).find(r => r.id === id && active(r)) || fail('not_found', 'That item is no longer there.'); }
// The leading apostrophe makes Sheets keep every value as plain text, never a formula or a date.
function cells(name, o) { return TABS[name].map(k => (o[k] ? "'" + o[k] : '')); }
function add(name, o) { tab(name).appendRow(cells(name, o)); return o; }
function put(name, old, changes) {
  const o = Object.assign({}, old, changes);
  tab(name).getRange(old._row, 1, 1, TABS[name].length).setValues([cells(name, o)]);
  return o;
}
function publicDoc(d) {
  const o = {};
  ['id', 'personId', 'type', 'title', 'number', 'issued', 'expires', 'notes', 'updatedAt', 'updatedBy'].forEach(k => { o[k] = d[k]; });
  o.locked = !!d.locked;
  o.files = JSON.parse(d.files);
  return o;
}
function reply(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
