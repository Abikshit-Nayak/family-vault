"use strict";
const $ = (id) => document.getElementById(id);
const TYPES = ["Aadhaar card", "PAN card", "Passport", "Voter ID", "Driving licence", "Ration card", "Birth certificate", "Marriage certificate", "Education certificate", "Medical record", "Insurance policy", "Property paper", "Vehicle paper", "Bank or investment", "Will or legal paper", "Other"];
const RELATIONS = ["Self", "Spouse", "Father", "Mother", "Son", "Daughter", "Brother", "Sister", "Grandfather", "Grandmother", "Other"];
const EXTENSION = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const MAX_BYTES = 10 * 1024 * 1024;
const HOUSE_RULE = "Hidden from other family members. The vault account can still open it.";

let vault = { me: {}, people: [], documents: [], members: [] };
let chosen = ""; // the id of the chosen book, or empty for all documents
let busy = false; // true while something is being saved, so that a sheet cannot be closed halfway

// Builds an element. Text always goes in as text, never as HTML.
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}
const btn = (text, onclick, className = "") => h("button", { type: "button", className, onclick }, text);
const options = (values, picked) => values.map((v) => h("option", { value: v, selected: v === picked }, v));

const person = (id) => vault.people.find((p) => p.id === id);
const nameOf = (doc) => person(doc.personId)?.name || "Unknown person";
const day = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const nice = (s) => day(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const size = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB");
const count = (n) => n + (n === 1 ? " document" : " documents");
function daysLeft(doc) {
  if (!doc.expires) return Infinity;
  const t = new Date();
  return Math.round((day(doc.expires) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5);
}
function expiry(doc) {
  const n = daysLeft(doc);
  if (n > 90) return "";
  return n < 0 ? "Expired" : n === 0 ? "Expires today" : `Expires in ${n} day${n === 1 ? "" : "s"}`;
}

let noteTimer;
function note(text) {
  const box = $("note");
  box.textContent = text;
  if (box.showPopover) { box.hidden = false; box.popover = "manual"; if (box.matches(":popover-open")) box.hidePopover(); box.showPopover(); } // stays above open sheets
  box.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { box.hidden = true; }, 5000);
}

// ---------- Home ----------
async function refresh() {
  vault = await Api.call("list");
  draw();
}
function keep(doc) {
  vault.documents = vault.documents.filter((d) => d.id !== doc.id).concat(doc);
  draw();
}

function draw() {
  if (chosen && !person(chosen)?.canOpen) chosen = "";
  const people = [...vault.people].sort((a, b) => b.mine - a.mine);
  const book = person(chosen);
  $("books").replaceChildren(
    ...people.map((p) => {
      const total = vault.documents.filter((d) => d.personId === p.id).length;
      return h("button", { type: "button", className: "book", "aria-pressed": String(p.id === chosen), onclick: () => choose(p) },
        h("b", {}, p.name),
        h("span", {}, p.relation, p.relation && h("br"), p.locked && "Locked", p.locked && p.canOpen && h("br"), p.canOpen && count(total)));
    }),
    btn("Add person", () => personForm(), "book add-book"));
  $("heading").textContent = book ? book.name : "All documents";
  $("show-all").hidden = !book;
  $("edit-person").hidden = !book;
  $("lock-book").hidden = !book?.canLock;
  if (book) $("lock-book").textContent = (book.locked ? "Unlock " : "Lock ") + (book.mine ? "my book" : "this book");
  $("family-access").hidden = vault.me.role !== "owner";
  $("who").textContent = "Signed in as " + vault.me.email;
  drawDocuments();
}

function drawDocuments() {
  const q = $("search").value.trim().toLowerCase();
  const found = vault.documents
    .filter((d) => (!chosen || d.personId === chosen) && (!q || [d.title, d.type, d.notes, nameOf(d)].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => {
      const x = Math.min(daysLeft(a), 91), y = Math.min(daysLeft(b), 91);
      return x - y || a.title.localeCompare(b.title);
    });
  if (found.length) {
    $("documents").replaceChildren(...found.map((d) => {
      const locked = d.locked || person(d.personId)?.locked;
      return h("button", { type: "button", className: "row", onclick: () => showDocument(d.id) },
        h("span", {}, h("strong", {}, d.title), h("span", { className: "soft" }, nameOf(d) + (d.type === d.title ? "" : " · " + d.type) + (locked ? " · Locked" : ""))),
        h("span", { className: expiry(d) ? "bad" : "soft" }, expiry(d) || (d.files.length ? "" : "No file yet")));
    }));
    return;
  }
  $("documents").replaceChildren(h("div", { className: "empty" },
    q ? h("p", {}, "Nothing matches your search.")
      : !vault.people.length ? [h("h2", {}, "Start with a person"), h("p", {}, "Add yourself or a family member, then add their documents."), btn("Add person", () => personForm(), "main")]
        : [h("p", {}, "No documents yet"), btn("Add document", () => documentForm(), "main")]));
}

function choose(p) {
  if (!p.canOpen) return note("This book is locked. Only its owner and the vault account can open it.");
  chosen = chosen === p.id ? "" : p.id;
  draw();
}

// ---------- Sheets ----------
let cleanUp = () => {};
function openSheet(title, ...content) {
  cleanUp();
  cleanUp = () => {};
  $("sheet").replaceChildren(h("div", { className: "sheet" }, h("h2", {}, title), ...content));
  if (!$("sheet").open) $("sheet").showModal();
  $("sheet").scrollTop = 0;
}
function closeSheet() { if (!busy) $("sheet").close(); }
$("sheet").addEventListener("cancel", (e) => { if (busy) e.preventDefault(); });
$("sheet").addEventListener("close", () => { cleanUp(); cleanUp = () => {}; $("sheet").replaceChildren(); });
$("again").addEventListener("cancel", (e) => e.preventDefault());

function sure(message, yes) {
  return new Promise((resolve) => {
    const box = $("confirm");
    let answer = false;
    box.replaceChildren(h("div", { className: "sheet" }, h("p", {}, message), h("div", { className: "actions" },
      btn(yes, () => { answer = true; box.close(); }, "main"), btn("Cancel", () => box.close()))));
    box.addEventListener("close", () => resolve(answer), { once: true });
    box.showModal();
  });
}

const errorLine = () => h("p", { className: "bad", role: "alert", hidden: true });
function showError(line, text) {
  line.textContent = text;
  line.hidden = !text;
  if (text) line.scrollIntoView({ block: "nearest" });
}

// Runs one save at a time, with the pressed button showing what is happening.
async function work(button, label, line, job) {
  if (busy) return;
  busy = true;
  const before = button.textContent;
  button.disabled = true;
  button.textContent = label;
  if (line) showError(line, "");
  try {
    await job((text) => { button.textContent = text; });
  } catch (e) {
    if (line?.isConnected) showError(line, e.message); else note(e.message);
  } finally {
    busy = false;
    button.disabled = false;
    if (button.textContent !== before && button.isConnected && !button.dataset.live) button.textContent = before;
  }
}

// ---------- People ----------
function personForm(p) {
  const error = errorLine();
  const name = h("input", { id: "person-name", maxLength: 80, required: true, autocomplete: "off", value: p?.name || "" });
  const relation = h("select", { id: "person-relation" }, options(RELATIONS, p?.relation));
  const save = h("button", { className: "main" }, "Save");
  const remove = p && btn("Delete person", async () => {
    if (!await sure(`Delete ${p.name}? Only a person with no documents can be deleted.`, "Delete")) return;
    work(remove, "Deleting…", error, async () => { await Api.call("deletePerson", { id: p.id }); await refresh(); $("sheet").close(); note("Person deleted."); });
  }, "danger");
  openSheet(p ? "Edit person" : "Add person",
    h("form", { onsubmit: (e) => {
      e.preventDefault();
      work(save, "Saving…", error, async () => {
        const saved = await Api.call("savePerson", { id: p?.id, name: name.value, relation: relation.value });
        await refresh();
        if (person(saved.id)?.canOpen) { chosen = saved.id; draw(); }
        $("sheet").close();
        note("Saved.");
      });
    } }, h("label", {}, "Name", name), h("label", {}, "Relation", relation), error,
    h("div", { className: "actions" }, save, btn("Cancel", closeSheet), remove)));
}

async function lockBook() {
  const p = person(chosen);
  if (!p) return;
  const others = "All members will be able to see the documents in it that are not locked one by one.";
  if (p.locked && !await sure(`Unlock this book? ${others}`, "Unlock")) return;
  if (!p.locked && !await sure("Lock this book? Other family members will see only the name and \"Locked\". The vault account can still open it.", "Lock")) return;
  $("lock-book").dataset.live = "1"; // draw() sets the new text
  await work($("lock-book"), p.locked ? "Unlocking…" : "Locking…", null, async () => {
    await Api.call("setLock", { kind: "person", id: p.id, locked: !p.locked });
    await refresh();
    note(p.locked ? "Book unlocked." : "Book locked.");
  });
  draw();
}

// ---------- Add or edit a document ----------
async function prepare(file) {
  if (/hei[cf]/i.test(file.type + file.name)) {
    try { // iPhone photos: convert where this browser can read them
      const picture = await createImageBitmap(file);
      const canvas = h("canvas", { width: picture.width, height: picture.height });
      canvas.getContext("2d").drawImage(picture, 0, 0);
      const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.95));
      file = new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
    } catch { throw new Error(`${file.name} is an iPhone HEIC photo that this browser cannot read. Save it as JPG and add it again.`); }
  }
  if (!EXTENSION[file.type]) throw new Error(`${file.name} was not added. Use a JPG, PNG, WebP or PDF file.`);
  if (file.size > MAX_BYTES) throw new Error(`${file.name} was not added. It is larger than 10 MB.`);
  return file;
}
function toBase64(file) {
  return new Promise((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result.split(",")[1]);
    reader.onerror = () => failed(new Error(`${file.name} could not be read. Choose it again.`));
    reader.readAsDataURL(file);
  });
}

function documentForm(start) {
  const books = vault.people.filter((p) => p.canOpen);
  if (!books.length) return personForm();
  let doc = start || null; // filled in once the server has saved it
  let fresh = []; // files chosen but not yet uploaded
  let removed = []; // files to remove when Save is pressed
  const first = start?.personId || chosen || (books.find((p) => p.mine) || books[0]).id;
  const error = errorLine();
  const field = (id, props) => h("input", { id, autocomplete: "off", ...props });
  const who = h("select", { id: "doc-person" }, books.map((p) => h("option", { value: p.id, selected: p.id === first }, p.name)));
  const type = h("select", { id: "doc-type" }, options(TYPES, start?.type || TYPES[0]));
  const title = field("doc-title", { maxLength: 120, required: true, value: start?.title || TYPES[0] });
  const number = field("doc-number", { maxLength: 80, value: start?.number || "" });
  const issued = field("doc-issued", { type: "date", value: start?.issued || "" });
  const expires = field("doc-expires", { type: "date", value: start?.expires || "" });
  const notes = h("textarea", { id: "doc-notes", rows: 2, maxLength: 2000, value: start?.notes || "", placeholder: "Such as where the original is kept" });
  const lock = field("doc-lock", { type: "checkbox" });
  const lockLabel = h("label", { className: "check" }, lock, h("div", {}, "Lock this document", h("span", { className: "soft" }, HOUSE_RULE)));
  const picker = field("doc-files", { type: "file", multiple: true, accept: "image/*,application/pdf" });
  const list = h("div", { className: "files" });
  const latest = btn("Load the latest version", () => work(latest, "Loading…", error, async () => {
    await refresh();
    const now = vault.documents.find((d) => d.id === doc.id);
    if (!now) throw new Error("This document was deleted or locked.");
    busy = false;
    documentForm(now);
  }));
  latest.hidden = true;
  const save = h("button", { className: "main" }, "Save");

  let autoTitle = title.value === type.value;
  title.addEventListener("input", () => { autoTitle = title.value === type.value; });
  type.addEventListener("change", () => { if (autoTitle || !title.value.trim()) { title.value = type.value; autoTitle = true; } });
  const drawLock = () => { lockLabel.hidden = !!doc || !person(who.value)?.canLock; };
  who.addEventListener("change", drawLock);

  function drawFiles() {
    const row = (f, drop) => h("div", {}, h("span", {}, `${f.name} (${size(f.size)})`), btn("Remove", () => { if (!busy) { drop(); drawFiles(); } }));
    list.replaceChildren(
      ...(doc?.files || []).filter((f) => !removed.includes(f.id)).map((f) => row(f, () => removed.push(f.id))),
      ...fresh.map((f) => row(f, () => { fresh = fresh.filter((x) => x !== f); })));
  }
  picker.addEventListener("change", async () => {
    const files = [...picker.files];
    picker.value = "";
    showError(error, "");
    for (const file of files) {
      try { fresh.push(await prepare(file)); } catch (e) { showError(error, e.message); }
    }
    drawFiles();
  });

  async function upload(file) {
    const known = new Set(doc.files.map((f) => f.id));
    try {
      doc = await Api.call("addFile", { id: doc.id, name: file.name, mime: file.type, base64: await toBase64(file) });
    } catch (e) {
      // After a lost connection the file may have arrived anyway, so look before asking to try again.
      let arrived = false;
      if (e.code === "network" || e.code === "server_error") {
        try {
          vault = await Api.call("list");
          const now = vault.documents.find((d) => d.id === doc.id);
          if (now) { doc = now; arrived = now.files.some((f) => !known.has(f.id) && f.name === file.name && f.size === file.size); }
        } catch { /* still offline */ }
      }
      if (!arrived) throw new Error(`${file.name} was not uploaded. ${e.message} The details are saved. Press Try again to upload what is left.`);
    }
    fresh = fresh.filter((f) => f !== file);
  }

  async function submit(tell) {
    const left = (doc?.files || []).filter((f) => !removed.includes(f.id)).length + fresh.length;
    if (!left) throw new Error("Add at least one photo or PDF.");
    try {
      doc = await Api.call("saveDocument", {
        id: doc?.id, updatedAt: doc?.updatedAt, personId: who.value, type: type.value, title: title.value, number: number.value,
        issued: issued.value, expires: expires.value, notes: notes.value, locked: !doc && !lockLabel.hidden && lock.checked,
      });
      const total = fresh.length;
      let n = 0;
      for (const file of [...fresh]) { tell(`Uploading ${++n} of ${total}…`); await upload(file); }
      for (const id of [...removed]) {
        tell("Removing old files…");
        doc = await Api.call("removeFile", { id: doc.id, fileId: id });
        removed = removed.filter((x) => x !== id);
      }
    } catch (e) {
      if (e.code === "conflict") { latest.hidden = false; throw new Error("Someone else changed this document while you were editing. What you typed is still here. Copy anything you need, then load the latest version."); }
      throw e;
    } finally {
      if (doc) { drawLock(); keep(doc); drawFiles(); }
    }
    if (chosen) { chosen = doc.personId; draw(); }
    $("sheet").close();
    note(doc.title + " saved.");
  }

  openSheet(start ? "Edit document" : "Add document", h("form", { onsubmit: async (e) => {
    e.preventDefault();
    const form = e.target;
    let failed = false;
    const inputs = [...form.elements].filter((x) => x !== save && !x.disabled);
    const saving = work(save, "Saving…", error, async (tell) => { try { await submit(tell); } catch (x) { failed = true; throw x; } });
    inputs.forEach((x) => { x.disabled = true; });
    await saving;
    inputs.forEach((x) => { x.disabled = false; });
    if (failed) save.textContent = doc && fresh.length ? "Try again" : "Save";
  } },
  h("label", {}, "Belongs to", who), h("label", {}, "Type", type), h("label", {}, "Title", title),
  h("label", {}, "Photos or PDF", picker), h("p", { className: "soft" }, "Add front and back together. Up to 10 MB each."), list,
  h("label", {}, "Number (optional)", number),
  h("div", { className: "two" }, h("label", {}, "Issued on (optional)", issued), h("label", {}, "Expires on (optional)", expires)),
  h("label", {}, "Notes (optional)", notes), lockLabel, error,
  h("div", { className: "actions" }, save, latest, btn("Cancel", closeSheet))));
  drawLock();
  drawFiles();
}

// ---------- One document ----------
const plain = (s) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "file";
const fileName = (doc, i) => `${plain(nameOf(doc))} - ${plain(doc.title)}${doc.files.length > 1 ? " - " + (i + 1) : ""}.${EXTENSION[doc.files[i].mime] || "bin"}`;

function showDocument(id) {
  const doc = vault.documents.find((d) => d.id === id);
  const book = doc && person(doc.personId);
  if (!doc) return;
  const error = errorLine();
  const masked = doc.number.length > 4 ? "•".repeat(doc.number.length - 4) + doc.number.slice(-4) : "••••";
  const number = h("span", {}, masked + " ");
  const reveal = btn("Show", () => { number.textContent = doc.number + " "; reveal.hidden = true; });
  const copy = btn("Copy", async () => {
    try { await navigator.clipboard.writeText(doc.number); note("Number copied."); } catch { note("Copy was blocked. Press Show and copy it by hand."); }
  });
  const line = (name, value) => (value ? [h("dt", {}, name), h("dd", {}, value)] : []);
  const shots = doc.files.map((f) => h("div", { className: "shot" }, h("p", {}, `${f.name} (${size(f.size)})`), h("p", { className: "soft", role: "status" }, "Loading…")));
  const lock = book?.canLock && btn(doc.locked ? "Unlock" : "Lock", async () => {
    if (doc.locked && !await sure(book.locked ? "Remove the lock on this document? Your book is still locked, so it stays hidden from other members." : "Unlock this document? All members will be able to see it.", "Unlock")) return;
    work(lock, "Saving…", error, async () => {
      await Api.call("setLock", { kind: "document", id, locked: !doc.locked });
      await refresh();
      $("sheet").close();
      note(doc.locked ? "Document unlocked." : "Document locked. " + HOUSE_RULE);
    });
  });
  const remove = btn("Delete", async () => {
    if (!await sure(`Delete ${doc.title}? Deleted files stay in the owner's Google Drive bin for 30 days.`, "Delete")) return;
    work(remove, "Deleting…", error, async () => {
      await Api.call("deleteDocument", { id });
      vault.documents = vault.documents.filter((d) => d.id !== id);
      draw();
      $("sheet").close();
      note("Document deleted.");
    });
  }, "danger");

  openSheet(doc.title, h("div", {}, btn("Close", closeSheet)), ...shots,
    h("dl", {}, line("Belongs to", nameOf(doc)), line("Type", doc.type),
      doc.number && line("Number", h("span", {}, number, reveal, " ", copy)),
      line("Issued", doc.issued && nice(doc.issued)), line("Expires", doc.expires && nice(doc.expires)), line("Notes", doc.notes),
      line("Lock", doc.locked || book?.locked ? "Locked. " + HOUSE_RULE : ""),
      line("Updated", `${new Date(doc.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} by ${doc.updatedBy}`)),
    doc.locked && h("p", { className: "soft" }, "Unlock this document before moving it to another book."),
    error, h("div", { className: "actions" }, btn("Edit", () => { if (!busy) documentForm(doc); }), lock, remove));

  const urls = [];
  let open = true;
  cleanUp = () => { open = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  async function load(i) {
    const box = shots[i];
    try {
      const file = await Api.call("getFile", { id, fileId: doc.files[i].id });
      if (!open) return;
      const raw = atob(file.base64);
      const bytes = new Uint8Array(raw.length);
      for (let k = 0; k < raw.length; k++) bytes[k] = raw.charCodeAt(k);
      const url = URL.createObjectURL(new Blob([bytes], { type: EXTENSION[file.mime] ? file.mime : "application/octet-stream" }));
      urls.push(url);
      const image = file.mime.startsWith("image/");
      box.lastChild.remove();
      if (image) box.prepend(h("img", { alt: `${doc.title}, file ${i + 1}`, src: url }));
      box.append(h("div", { className: "actions" },
        h("a", { className: "button main", href: url, download: fileName(doc, i) }, "Download"),
        !image && h("a", { className: "button", href: url, target: "_blank", rel: "noopener" }, "Open")));
    } catch (e) {
      if (open) box.lastChild.replaceWith(h("div", {}, h("p", { className: "bad" }, e.message), btn("Try again", (ev) => { ev.target.parentNode.replaceWith(h("p", { className: "soft" }, "Loading…")); load(i); })));
    }
  }
  (async () => { for (let i = 0; i < shots.length && open; i++) await load(i); })();
}

// ---------- Family access ----------
function familyAccess(invited) {
  const error = errorLine();
  const link = location.origin + location.pathname;
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); note("Copied."); } catch { note("Copy was blocked. Select the text and copy it by hand."); } };
  const bookOf = (email) => vault.people.find((p) => p.memberEmail === email);
  const choices = (email) => vault.people.filter((p) => !p.memberEmail || p.memberEmail === email);

  async function give(email, id) { // each member has at most one book
    const now = bookOf(email);
    if (now && now.id !== id) await Api.call("linkBook", { id: now.id, email: "" });
    if (id) await Api.call("linkBook", { id, email });
  }
  const lockedWarning = (id) => { const p = person(id); return !p?.locked || sure(`${p.name}'s book is locked. This member will be able to open it. Continue?`, "Continue"); };

  const rows = vault.members.map((m) => {
    const mine = bookOf(m.email);
    const pick = h("select", { "aria-label": "Book for " + m.email }, h("option", { value: "" }, "No book"), choices(m.email).map((p) => h("option", { value: p.id, selected: p.id === mine?.id }, p.name)));
    const change = btn("Save book", async () => {
      if (pick.value === (mine?.id || "") || !await lockedWarning(pick.value)) return;
      work(change, "Saving…", error, async () => { try { await give(m.email, pick.value); } finally { await refresh(); } busy = false; familyAccess(); note("Saved."); });
    });
    const remove = btn("Remove", async () => {
      if (!await sure(`Remove ${m.email}? They lose access at once. Their documents stay in the vault, and a locked book stays locked.`, "Remove")) return;
      work(remove, "Removing…", error, async () => { await Api.call("removeMember", { email: m.email }); await refresh(); busy = false; familyAccess(); note("Member removed."); });
    }, "danger");
    return h("div", { className: "member" }, h("span", {}, m.email, m.role === "owner" && h("span", { className: "soft" }, " (vault account)")), m.role !== "owner" && [pick, h("div", { className: "actions" }, change, remove)]);
  });

  const email = h("input", { id: "invite-email", type: "email", required: true, maxLength: 120, autocomplete: "off", placeholder: "name@gmail.com" });
  const name = h("input", { id: "invite-name", maxLength: 80, autocomplete: "off" });
  const relation = h("select", { id: "invite-relation" }, options(RELATIONS, "Brother"));
  const pick = h("select", { id: "invite-book" }, h("option", { value: "new" }, "Make a new book"), vault.people.filter((p) => !p.memberEmail).map((p) => h("option", { value: p.id }, p.name)));
  const newBook = h("div", { className: "two" }, h("label", {}, "Name on the book", name), h("label", {}, "Relation", relation));
  pick.addEventListener("change", () => { newBook.hidden = pick.value !== "new"; });
  const invite = h("button", { className: "main" }, "Invite");
  const message = invited && `Open this link and sign in with ${invited}. Your book is ready, and you can lock it.\n${link}`;

  openSheet("Family access",
    h("div", { className: "actions" }, btn("Close", closeSheet), btn("Copy link", () => copy(link))),
    h("p", {}, "Members can see, add, change and delete every document that is not locked."),
    message && h("div", { className: "shot" }, h("p", {}, "Invited. The vault does not send messages, so send this yourself:"), h("p", { style: "white-space:pre-wrap" }, message), btn("Copy message", () => copy(message), "main")),
    h("div", {}, rows),
    h("form", { onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      const address = email.value.trim().toLowerCase();
      if (pick.value === "new" && !name.value.trim()) return showError(error, "Enter a name for the new book.");
      if (pick.value !== "new" && !await lockedWarning(pick.value)) return;
      work(invite, "Inviting…", error, async () => {
        try {
          await Api.call("addMember", { email: address });
          const id = pick.value === "new" ? (await Api.call("savePerson", { name: name.value, relation: relation.value })).id : pick.value;
          await Api.call("linkBook", { id, email: address });
        } finally { await refresh(); }
        busy = false;
        familyAccess(address);
      });
    } }, h("h2", {}, "Invite someone"), h("label", {}, "Their Gmail address", email), h("label", {}, "Their book", pick), newBook, error, h("div", {}, invite)));
}

// ---------- Start ----------
$("add-document").addEventListener("click", () => documentForm());
$("show-all").addEventListener("click", () => { chosen = ""; draw(); });
$("edit-person").addEventListener("click", () => personForm(person(chosen)));
$("lock-book").addEventListener("click", lockBook);
$("family-access").addEventListener("click", () => familyAccess());
$("sign-out").addEventListener("click", () => Api.signOut());
$("search").addEventListener("input", drawDocuments);

function welcome(message, status) {
  $("welcome-message").textContent = message;
  $("welcome-message").hidden = !message;
  $("welcome-status").textContent = status;
}
Api.start(async () => {
  welcome("", "Opening your vault…");
  $("google-button").hidden = true;
  try {
    vault = await Api.call("list");
    $("welcome").hidden = true;
    $("app").hidden = false;
    draw();
  } catch (e) {
    $("google-button").hidden = false;
    if (e.code === "not_member") Api.forget();
    welcome(e.message, e.code === "not_member" ? "To use another account, press the button above." : "");
  }
}).then(() => { if ($("welcome-status").textContent.startsWith("Loading")) welcome("", ""); }, (e) => welcome(e.message, ""));
