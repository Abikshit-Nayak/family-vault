// Family Vault server. Runs as the owner, so files stay in the owner's Google Drive.
// Every request must carry a Google ID token for an email listed in the Members sheet.
const TABS = {
  Members: ['email', 'role', 'sub', 'addedAt'],
  People: ['id', 'name', 'relation', 'folderId', 'createdAt', 'status'],
  Documents: ['id', 'personId', 'type', 'title', 'number', 'issued', 'expires', 'notes', 'files', 'updatedAt', 'updatedBy', 'status'],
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
  const family = DriveApp.getFolderById(root.getId()).createFolder('Whole family');
  add('People', { id: 'family', name: 'Whole family', relation: 'Shared papers', folderId: family.getId(), createdAt: now(), status: 'active' });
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
  list: { run: (d, user) => ({
    me: user,
    people: rows('People').filter(active).map(p => ({ id: p.id, name: p.name, relation: p.relation })),
    documents: rows('Documents').filter(active).map(publicDoc),
    members: user.role === 'owner' ? rows('Members').map(m => ({ email: m.email, role: m.role })) : [],
  }) },

  savePerson: { write: true, run: d => {
    const fields = { name: text(d.name, 80, 'Name'), relation: text(d.relation, 40) };
    if (d.id) {
      const p = find('People', d.id);
      if (p.id === 'family') fail('bad_request', 'Whole family cannot be renamed.');
      DriveApp.getFolderById(p.folderId).setName(fields.name);
      return { id: put('People', p, fields).id };
    }
    const folder = DriveApp.getFolderById(props().getProperty('ROOT_ID')).createFolder(fields.name);
    return { id: add('People', Object.assign({ id: Utilities.getUuid(), folderId: folder.getId(), createdAt: now(), status: 'active' }, fields)).id };
  } },

  deletePerson: { write: true, run: d => {
    const p = find('People', d.id);
    if (p.id === 'family') fail('bad_request', 'Whole family cannot be deleted.');
    if (rows('Documents').some(x => active(x) && x.personId === p.id)) fail('bad_request', 'Move or delete this person\'s documents first.');
    put('People', p, { status: 'deleted' });
    return { id: p.id };
  } },

  // Creates or edits the details. Files are added one at a time with addFile.
  saveDocument: { write: true, run: (d, user) => {
    const person = find('People', d.personId);
    const fields = {
      personId: person.id, type: text(d.type, 60, 'Type'), title: text(d.title, 120, 'Title'), number: text(d.number, 80),
      issued: date(d.issued), expires: date(d.expires), notes: text(d.notes, 2000), updatedAt: now(), updatedBy: user.email,
    };
    if (!d.id) return publicDoc(add('Documents', Object.assign({ id: Utilities.getUuid(), files: '[]', status: 'active' }, fields)));
    const doc = find('Documents', d.id);
    if (d.updatedAt !== doc.updatedAt) fail('conflict', 'Someone else changed this document. Reload it and try again.');
    if (doc.personId !== person.id) JSON.parse(doc.files).forEach(f => DriveApp.getFileById(f.id).moveTo(DriveApp.getFolderById(person.folderId)));
    return publicDoc(put('Documents', doc, fields));
  } },

  addFile: { write: true, run: (d, user) => {
    const doc = find('Documents', d.id);
    if (!MIME.includes(d.mime)) fail('bad_request', 'Use a JPG, PNG, WebP or PDF file.');
    if (typeof d.base64 !== 'string' || !d.base64 || d.base64.length > MAX_BYTES * 4 / 3 + 4) fail('bad_request', 'Each file must be 10 MB or smaller.');
    const name = text(d.name, 150, 'File name');
    const file = DriveApp.getFolderById(find('People', doc.personId).folderId).createFile(Utilities.newBlob(Utilities.base64Decode(d.base64), d.mime, name));
    const files = JSON.parse(doc.files).concat({ id: file.getId(), name: name, mime: d.mime, size: file.getSize() });
    return publicDoc(put('Documents', doc, { files: JSON.stringify(files), updatedAt: now(), updatedBy: user.email }));
  } },

  removeFile: { write: true, run: (d, user) => {
    const doc = find('Documents', d.id), files = JSON.parse(doc.files);
    if (!files.some(f => f.id === d.fileId)) fail('not_found', 'That file is no longer there.');
    DriveApp.getFileById(d.fileId).setTrashed(true);
    return publicDoc(put('Documents', doc, { files: JSON.stringify(files.filter(f => f.id !== d.fileId)), updatedAt: now(), updatedBy: user.email }));
  } },

  // Only files recorded on an active document can be read, never the rest of the owner's Drive.
  getFile: { log: true, run: d => {
    const doc = find('Documents', d.id), f = JSON.parse(doc.files).find(x => x.id === d.fileId);
    if (!f) fail('not_found', 'That file is no longer there.');
    return { id: doc.id, name: f.name, mime: f.mime, base64: Utilities.base64Encode(DriveApp.getFileById(f.id).getBlob().getBytes()) };
  } },

  deleteDocument: { write: true, run: (d, user) => {
    const doc = find('Documents', d.id);
    JSON.parse(doc.files).forEach(f => DriveApp.getFileById(f.id).setTrashed(true));
    put('Documents', doc, { status: 'deleted', updatedAt: now(), updatedBy: user.email });
    return { id: doc.id };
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
    tab('Members').deleteRow(m._row);
    return { id: m.email };
  } },
};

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
  o.files = JSON.parse(d.files);
  return o;
}
function reply(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
