// Screens and actions. Everything from the server is shown with textContent or value.
(() => {
  const TYPES = ["Aadhaar card", "PAN card", "Passport", "Voter ID", "Driving licence", "Ration card",
    "Birth certificate", "Marriage certificate", "Education certificate", "Medical record", "Insurance policy",
    "Property paper", "Vehicle paper", "Bank or investment", "Will or legal paper", "Other"];
  const MAX = 10 * 1024 * 1024;
  const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
  const BIN = "Deleted files stay in the owner's Google Drive bin for 30 days.";

  const app = document.getElementById("app");
  const overlay = document.getElementById("overlay");

  let data = null;           // { me, people, documents, members }
  let chosen = "all";        // person shown on the home screen
  let query = "";
  let screen = "signin";
  let busy = false;          // one write at a time
  let dirty = false;         // a form has unsaved typing
  let cleanup = null;        // releases memory when a screen closes

  // ---------- Small helpers ----------

  function el(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value == null || value === false) continue;
      if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key === "text") node.textContent = value;
      else if (key in node && key !== "list") node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...kids.flat().filter((k) => k != null && k !== false));
    return node;
  }
  const button = (label, onclick, cls) => el("button", { type: "button", text: label, onclick, className: cls || "" });
  const message = () => el("p", { className: "message", role: "status", "aria-live": "polite" });
  const say = (box, text, isError) => { box.textContent = text; box.classList.toggle("error", !!isError); };
  const field = (label, input, hint) => el("label", { className: "field" }, el("span", { text: label }), input, hint && el("small", { text: hint }));

  function show(name, ...nodes) {
    if (cleanup) cleanup();
    cleanup = null;
    dirty = false;
    screen = name;
    app.replaceChildren(...nodes.flat().filter(Boolean));
    window.scrollTo(0, 0);
    const heading = app.querySelector("h1");
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    // Lets the phone's Back button return to the list instead of leaving the site.
    if (name !== "home" && name !== "signin" && !(history.state && history.state.sub)) history.pushState({ sub: true }, "");
  }

  function mayLeave() {
    if (busy) return false;
    return !dirty || confirm("Leave without saving? What you typed will be lost.");
  }

  function goHome() {
    renderHome();
    if (history.state && history.state.sub) history.back();
  }

  window.addEventListener("popstate", () => {
    if (screen === "home" || screen === "signin") return;
    if (mayLeave()) renderHome();
    else history.pushState({ sub: true }, "");
  });
  window.addEventListener("beforeunload", (e) => { if (dirty || busy) e.preventDefault(); });

  function lock(on) {
    busy = on;
    app.querySelectorAll("button[data-write], .lockable").forEach((n) => { n.disabled = on; });
  }
  const writeButton = (label, onclick, cls) => {
    const b = button(label, onclick, cls);
    b.dataset.write = "1";
    return b;
  };

  // Shows an error. A removed member is sent out at once.
  function handle(err, box) {
    if (err.code === "cancelled") return;
    if (err.code === "not_member") return leave(err.message);
    if (!err.code) console.error(err);
    say(box, err.code ? err.message : "Something went wrong. Reload the page and try again.", true);
  }

  const person = (id) => data.people.find((p) => p.id === id);
  const personName = (id) => (person(id) || { name: "Unknown" }).name;
  const upsert = (doc) => {
    const i = data.documents.findIndex((d) => d.id === doc.id);
    if (i < 0) data.documents.push(doc); else data.documents[i] = doc;
  };
  async function refresh() { data = await Vault.request("list"); }

  function niceDate(value) {
    if (!value) return "";
    const d = new Date(value.length === 10 ? value + "T00:00:00" : value);
    return isNaN(d) ? value : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }

  // Days until a YYYY-MM-DD date, counted in whole days.
  function daysLeft(date) {
    if (!date) return null;
    const [y, m, d] = date.split("-").map(Number);
    const today = new Date();
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
  }
  function expiryNote(doc) {
    const n = daysLeft(doc.expires);
    if (n === null || n > 90) return null;
    if (n < 0) return el("span", { className: "tag expired", text: "Expired" });
    return el("span", { className: "tag", text: n === 0 ? "Expires today" : `Expires in ${n} day${n === 1 ? "" : "s"}` });
  }

  // ---------- Sign in ----------

  function renderSignIn(note) {
    const box = el("div", { className: "google" });
    show("signin",
      el("h1", { text: "Family Vault" }),
      el("p", { className: "grey", text: "Private family documents" }),
      note && el("p", { className: "message error", role: "alert", text: note }),
      note && button("Use another account", () => { Vault.signOut(); Vault.showButton(box); }),
      box);
    if (!note) Vault.showButton(box);
  }

  // Clears everything from memory and the page.
  function leave(note) {
    Vault.signOut();
    data = null; chosen = "all"; query = ""; busy = false;
    hideOverlay();
    renderSignIn(note);
    if (history.state && history.state.sub) history.back();
  }

  function hideOverlay() {
    overlay.hidden = true;
    overlay.replaceChildren();
    app.inert = false;
  }

  function needSignIn() {
    const box = el("div", { className: "google" });
    overlay.replaceChildren(el("div", { className: "panel", role: "dialog", "aria-modal": "true", "aria-label": "Sign in again" },
      el("h2", { text: "Sign in again" }),
      el("p", { text: "Your sign-in has expired. Nothing you typed is lost." }),
      box,
      button("Sign out", () => leave(), "link")));
    overlay.hidden = false;
    app.inert = true;
    Vault.showButton(box);
  }

  async function signedIn() {
    hideOverlay();
    show("signin", el("h1", { text: "Family Vault" }), el("p", { text: "Opening the vault…" }));
    try {
      await refresh();
      renderHome();
    } catch (err) {
      if (err.code === "cancelled") return;
      if (err.code === "not_member") return leave(err.message);
      show("signin",
        el("h1", { text: "Family Vault" }),
        el("p", { className: "message error", role: "alert", text: err.message }),
        button("Try again", signedIn, "primary"),
        button("Sign out", () => leave()));
    }
  }

  // ---------- Home ----------

  function renderHome() {
    if (!data) return;
    if (chosen !== "all" && !person(chosen)) chosen = "all";

    const menu = el("details", { className: "menu" }, el("summary", { text: "Menu" }),
      el("div", {},
        data.me.role === "owner" && button("Family access", renderMembers),
        button("Sign out", () => leave())));

    const list = el("div", {});
    const fill = () => {
      const words = query.trim().toLowerCase();
      const docs = data.documents
        .filter((d) => chosen === "all" || d.personId === chosen)
        .filter((d) => !words || [d.title, d.type, personName(d.personId), d.notes].join(" ").toLowerCase().includes(words));
      const due = (d) => { const n = daysLeft(d.expires); return n !== null && n <= 90 ? n : Infinity; };
      docs.sort((a, b) => (due(a) === due(b) ? a.title.localeCompare(b.title) : due(a) - due(b)));

      if (!docs.length) {
        const none = !data.documents.some((d) => chosen === "all" || d.personId === chosen);
        list.replaceChildren(el("div", { className: "empty" },
          el("p", { text: none ? "No documents yet" : "Nothing matches your search." }),
          none && button("Add document", () => renderForm(), "primary")));
        return;
      }
      list.replaceChildren(el("ul", { className: "docs" }, docs.map((d) => el("li", {},
        el("button", { type: "button", className: "row", onclick: () => renderDocument(d.id) },
          el("strong", { text: d.title }),
          el("span", { className: "grey", text: `${personName(d.personId)} · ${d.type}` }),
          expiryNote(d))))));
    };

    const chip = (id, label) => el("button", {
      type: "button", text: label, className: "chip", "aria-pressed": String(chosen === id),
      onclick: () => { chosen = id; renderHome(); },
    });
    const others = data.people.filter((p) => p.id !== "family");

    show("home",
      el("header", {}, el("h1", { text: "Family Vault" }),
        el("div", { className: "actions" }, button("Add document", () => renderForm(), "primary"), menu)),
      field("Search", el("input", { type: "search", value: query, oninput: (e) => { query = e.target.value; fill(); } })),
      el("nav", { className: "people", "aria-label": "People" },
        chip("all", "Everyone"), chip("family", "Whole family"),
        others.map((p) => chip(p.id, p.name)),
        button("Add person", () => renderPerson(), "link")),
      chosen !== "all" && chosen !== "family" && button("Edit person", () => renderPerson(person(chosen)), "link"),
      list);
    fill();
  }

  // ---------- Add or edit a person ----------

  function renderPerson(existing) {
    const name = el("input", { maxLength: 80, value: existing ? existing.name : "", className: "lockable" });
    const relation = el("input", { maxLength: 40, value: existing ? existing.relation : "", className: "lockable" });
    const box = message();
    const hasDocs = existing && data.documents.some((d) => d.personId === existing.id);

    async function save(e) {
      e.preventDefault();
      if (busy) return;
      if (!name.value.trim()) return say(box, "Type a name.", true);
      lock(true); say(box, "Saving…");
      try {
        const result = await Vault.request("savePerson", { id: existing && existing.id, name: name.value, relation: relation.value });
        await refresh();
        chosen = result.id;
        lock(false);
        goHome();
      } catch (err) { lock(false); handle(err, box); }
    }

    async function remove() {
      if (busy || !confirm(`Delete ${existing.name}? Their name is removed from the vault. ${BIN}`)) return;
      lock(true); say(box, "Deleting…");
      try {
        await Vault.request("deletePerson", { id: existing.id });
        await refresh();
        chosen = "all";
        lock(false);
        goHome();
      } catch (err) { lock(false); handle(err, box); }
    }

    const save_ = el("button", { type: "submit", text: "Save", className: "primary" });
    save_.dataset.write = "1";
    show("person",
      el("h1", { text: existing ? "Edit person" : "Add person" }),
      el("form", { onsubmit: save, oninput: () => { dirty = true; }, noValidate: true },
        field("Name", name), field("Relation (optional)", relation),
        box,
        el("div", { className: "actions" }, save_, button("Cancel", () => { if (mayLeave()) goHome(); }, "lockable"))),
      existing && el("section", {},
        hasDocs
          ? el("p", { className: "grey", text: "To delete this person, first move or delete their documents." })
          : writeButton("Delete person", remove, "danger")));
  }

  // ---------- Add or edit a document ----------

  const readBase64 = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(new Error("read"));
    r.readAsDataURL(blob);
  });

  function fileName(name) {
    name = name.trim() || "file";
    if (name.length <= 150) return name;
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 ? name.slice(dot).slice(0, 10) : "";
    return name.slice(0, 150 - ext.length).trim() + ext;
  }

  // Checks a chosen file. HEIC photos are turned into JPG where the browser can read them.
  async function prepare(file) {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    let mime = file.type || { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" }[ext] || "";
    let blob = file, name = file.name;
    if (/^image\/hei[cf]/.test(mime) || ext === "heic" || ext === "heif") {
      try {
        const picture = await createImageBitmap(file);
        const canvas = el("canvas", { width: picture.width, height: picture.height });
        canvas.getContext("2d").drawImage(picture, 0, 0);
        picture.close();
        blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.95));
        if (!blob) throw new Error("convert");
        mime = "image/jpeg";
        name = name.replace(/\.hei[cf]$/i, "") + ".jpg";
      } catch {
        throw new Error(`${file.name}: this browser cannot read HEIC photos. Save it as a JPG and choose it again.`);
      }
    }
    if (!EXT[mime]) throw new Error(`${file.name}: use a JPG, PNG, WebP or PDF file.`);
    if (!blob.size) throw new Error(`${file.name}: this file is empty.`);
    if (blob.size > MAX) throw new Error(`${file.name}: this file is over 10 MB. Each file must be 10 MB or smaller.`);
    return { blob, mime, name: fileName(name), size: blob.size, error: "" };
  }

  const DETAILS = ["personId", "type", "title", "number", "issued", "expires", "notes"];
  const sameDetails = (a, b) => DETAILS.every((k) => a[k] === b[k]);

  function renderForm(existing) {
    let doc = existing || null;                 // latest copy from the server
    let saved = existing || null;               // the details that updatedAt belongs to
    let updatedAt = existing ? existing.updatedAt : "";
    let pending = [];                           // files waiting to upload
    let removing = [];                          // ids of files to remove on save
    let titleTouched = !!existing;

    const owner = el("select", { className: "lockable" },
      el("option", { value: "", text: "Choose a person" }),
      data.people.map((p) => el("option", { value: p.id, text: p.name })));
    const type = el("select", { className: "lockable" },
      el("option", { value: "", text: "Choose a type" }),
      TYPES.map((t) => el("option", { value: t, text: t })));
    const title = el("input", { maxLength: 120, className: "lockable", oninput: () => { titleTouched = !!title.value; } });
    const picker = el("input", { type: "file", multiple: true, accept: "image/*,application/pdf", className: "lockable" });
    const number = el("input", { maxLength: 80, className: "lockable", autocomplete: "off" });
    const issued = el("input", { type: "date", className: "lockable" });
    const expires = el("input", { type: "date", className: "lockable" });
    const notes = el("textarea", { maxLength: 2000, rows: 4, className: "lockable" });
    const inputs = { personId: owner, type, title, number, issued, expires, notes };

    const fileList = el("ul", { className: "files" });
    const fileError = message();
    const box = message();
    const extra = el("div", {});

    function setValues(d) {
      if (d.type && !TYPES.includes(d.type)) type.append(el("option", { value: d.type, text: d.type }));
      for (const key of DETAILS) inputs[key].value = d[key] || "";
    }
    if (existing) setValues(existing);
    else owner.value = chosen === "all" ? "" : chosen;

    type.addEventListener("change", () => { if (!titleTouched) title.value = type.value === "Other" ? "" : type.value; });

    function drawFiles() {
      const kept = (doc ? doc.files : []).filter((f) => !removing.includes(f.id));
      fileList.replaceChildren(
        ...kept.map((f) => el("li", {}, el("span", { text: f.name }),
          writeButton("Remove", () => {
            if (!confirm(`Remove ${f.name} when you save? ${BIN}`)) return;
            removing.push(f.id); dirty = true; drawFiles();
          }, "danger"))),
        ...pending.map((item) => el("li", {},
          el("span", {}, el("span", { text: item.name }),
            el("small", { className: item.error ? "error" : "grey", text: item.error ? `Did not upload. ${item.error}` : "Not uploaded yet" })),
          item.error && writeButton("Try again", () => retry(item)),
          writeButton("Remove", () => { pending = pending.filter((p) => p !== item); drawFiles(); }))));
      if (busy) lock(true);
    }

    picker.addEventListener("change", async () => {
      const problems = [];
      for (const file of [...picker.files]) {
        try { pending.push(await prepare(file)); } catch (err) { problems.push(err.message); }
      }
      picker.value = "";
      dirty = true;
      say(fileError, problems.join(" "), true);
      drawFiles();
    });

    function adopt(latest) {
      doc = latest;
      upsert(latest);
      // Only take the new time stamp if nobody else changed the details meanwhile.
      if (sameDetails(latest, saved)) updatedAt = latest.updatedAt;
    }

    // After a failed upload, look on the server before sending the file again.
    async function arrived(item) {
      if (!item.known) return false;
      await refresh();
      const latest = data.documents.find((d) => d.id === doc.id);
      if (!latest || !latest.files.some((f) => !item.known.includes(f.id) && f.name === item.name && f.size === item.size)) return false;
      adopt(latest);
      return true;
    }

    async function upload(item, label) {
      say(box, label);
      try {
        const base64 = await readBase64(item.blob);
        item.known = doc.files.map((f) => f.id);
        adopt(await Vault.request("addFile", { id: doc.id, name: item.name, mime: item.mime, base64 }));
      } catch (err) {
        if (err.code === "cancelled" || err.code === "not_member") throw err;
        let there = false;
        try { there = await arrived(item); } catch (e) { if (e.code === "cancelled" || e.code === "not_member") throw e; }
        if (!there) {
          item.error = err.code ? err.message : "The file could not be read. Remove it and choose it again.";
          return;
        }
      }
      pending = pending.filter((p) => p !== item);
    }

    function finish() {
      const failed = pending.filter((p) => p.error);
      lock(false);
      drawFiles();
      if (failed.length || pending.length || removing.length) {
        say(box, `The details are saved, but ${failed.map((f) => f.name).join(", ") || "some changes"} did not finish.`, true);
        extra.replaceChildren(button("Open the document without it", () => {
          if (confirm("Leave the unfinished file behind?")) { dirty = false; renderDocument(doc.id); }
        }, "lockable"));
        return;
      }
      dirty = false;
      renderDocument(doc.id);
    }

    async function retry(item) {
      if (busy) return;
      lock(true);
      try {
        say(box, "Checking whether the file arrived…");
        if (await arrived(item)) pending = pending.filter((p) => p !== item);
        else { item.error = ""; await upload(item, `Uploading ${item.name}`); }
        finish();
      } catch (err) { lock(false); drawFiles(); handle(err, box); }
    }

    async function loadLatest() {
      if (busy || !confirm("Replace what you typed with the latest version?")) return;
      lock(true); say(box, "Loading the latest version…");
      try {
        await refresh();
        const latest = data.documents.find((d) => d.id === doc.id);
        lock(false);
        if (!latest) return say(box, "Someone else deleted this document.", true);
        doc = saved = latest;
        updatedAt = latest.updatedAt;
        removing = [];
        setValues(latest);
        extra.replaceChildren();
        drawFiles();
        say(box, "This is the latest version. Make your changes again and save.");
      } catch (err) { lock(false); handle(err, box); }
    }

    async function save(e) {
      e.preventDefault();
      if (busy) return;
      const kept = (doc ? doc.files : []).filter((f) => !removing.includes(f.id));
      if (!owner.value) return say(box, "Choose who this belongs to.", true);
      if (!type.value) return say(box, "Choose a type.", true);
      if (!title.value.trim()) return say(box, "Type a title.", true);
      if (!kept.length && !pending.length) return say(box, "Choose at least one photo or PDF.", true);

      const details = {};
      for (const key of DETAILS) details[key] = inputs[key].value;
      if (doc) Object.assign(details, { id: doc.id, updatedAt });

      lock(true); extra.replaceChildren(); say(box, "Saving details…");
      try {
        const result = await Vault.request("saveDocument", details);
        doc = saved = result;
        updatedAt = result.updatedAt;
        upsert(result);

        const queue = [...pending];
        for (let i = 0; i < queue.length; i++) {
          queue[i].error = "";
          await upload(queue[i], `Uploading ${i + 1} of ${queue.length}`);
        }
        // Files are removed only after every new one has arrived.
        if (!pending.length) {
          for (const fileId of [...removing]) {
            say(box, "Removing a file…");
            try {
              adopt(await Vault.request("removeFile", { id: doc.id, fileId }));
            } catch (err) {
              if (err.code !== "not_found") throw err;
            }
            removing = removing.filter((id) => id !== fileId);
          }
          await refresh();
        }
        finish();
      } catch (err) {
        lock(false);
        drawFiles();
        if (err.code === "conflict") {
          say(box, "Someone else changed this document, so yours was not saved. What you typed is still here.", true);
          extra.replaceChildren(button("Load the latest version", loadLatest, "lockable"));
        } else if (err.code === "network" && !doc) {
          say(box, `${err.message} Before trying again, check the list in case it was already saved.`, true);
        } else handle(err, box);
      }
    }

    const submit = el("button", { type: "submit", text: "Save", className: "primary" });
    submit.dataset.write = "1";
    drawFiles();
    show("form",
      el("h1", { text: existing ? "Edit document" : "Add document" }),
      el("form", { onsubmit: save, oninput: () => { dirty = true; }, noValidate: true },
        field("Belongs to", owner),
        field("Type", type),
        field("Title", title),
        field("Photos or PDF", picker, "Choose several at once, such as front and back. Up to 10 MB each."),
        fileList, fileError,
        field("Number (optional)", number),
        field("Issued on (optional)", issued),
        field("Expires on (optional)", expires),
        field("Notes (optional)", notes),
        box, extra,
        el("div", { className: "actions" }, submit,
          button("Cancel", () => { if (mayLeave()) { if (doc) renderDocument(doc.id); else goHome(); } }, "lockable"))));
  }

  // ---------- One document ----------

  function downloadName(doc, file, index) {
    const clean = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim();
    return `${clean(personName(doc.personId))} - ${clean(doc.title)} - ${index + 1}.${EXT[file.mime] || "bin"}`;
  }

  function renderDocument(id) {
    const doc = data.documents.find((d) => d.id === id);
    if (!doc) return goHome();
    const urls = [];
    let closed = false;
    const box = message();
    const files = el("section", { className: "views" });

    async function load(file, index, holder) {
      holder.replaceChildren(el("p", { className: "grey", role: "status", text: `Loading file ${index + 1} of ${doc.files.length}…` }));
      try {
        const got = await Vault.request("getFile", { id: doc.id, fileId: file.id });
        if (closed) return;
        const bytes = Uint8Array.from(atob(got.base64), (c) => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: got.mime }));
        urls.push(url);
        const isPdf = got.mime === "application/pdf";
        holder.replaceChildren(
          isPdf ? el("p", { text: `PDF: ${file.name}` }) : el("img", { src: url, alt: `${doc.title}, file ${index + 1}` }),
          el("div", { className: "actions" },
            // Chrome shows a blob PDF in a new tab. Phones without a viewer download it instead.
            isPdf && el("a", { className: "button", href: url, target: "_blank", rel: "noopener", text: "Open" }),
            el("a", { className: "button", href: url, download: downloadName(doc, file, index), text: "Download" })));
      } catch (err) {
        if (closed || err.code === "cancelled") return;
        if (err.code === "not_member") return leave(err.message);
        holder.replaceChildren(
          el("p", { className: "message error", text: `${file.name} did not load. ${err.message}` }),
          button("Try again", () => load(file, index, holder)));
      }
    }

    function numberRow() {
      const hidden = doc.number.length > 4 ? "•••• " + doc.number.slice(-4) : "••••";
      const value = el("span", { className: "value", text: hidden });
      const toggle = button("Show", () => {
        const showing = toggle.textContent === "Hide";
        value.textContent = showing ? hidden : doc.number;
        toggle.textContent = showing ? "Show" : "Hide";
      });
      const copy = button("Copy", async () => {
        try { await navigator.clipboard.writeText(doc.number); say(box, "Number copied."); }
        catch { say(box, "Could not copy. Press Show and copy it by hand.", true); }
      });
      return el("div", { className: "detail" }, el("span", { className: "grey", text: "Number" }), value,
        el("div", { className: "actions" }, toggle, copy));
    }
    const detail = (label, value) => value && el("div", { className: "detail" },
      el("span", { className: "grey", text: label }), el("span", { className: "value", text: value }));

    async function remove() {
      if (busy || !confirm(`Delete "${doc.title}" and all its files? ${BIN}`)) return;
      lock(true); say(box, "Deleting…");
      try {
        await Vault.request("deleteDocument", { id: doc.id });
        data.documents = data.documents.filter((d) => d.id !== doc.id);
        lock(false);
        goHome();
      } catch (err) { lock(false); handle(err, box); }
    }

    show("document",
      button("Back", goHome, "link"),
      el("h1", { text: doc.title }),
      el("p", { className: "grey" }, `${personName(doc.personId)} · ${doc.type} `, expiryNote(doc)),
      files,
      doc.number && numberRow(),
      detail("Issued on", niceDate(doc.issued)),
      detail("Expires on", niceDate(doc.expires)),
      detail("Notes", doc.notes),
      el("p", { className: "grey", text: `Last updated by ${doc.updatedBy} on ${niceDate(doc.updatedAt)}` }),
      box,
      el("div", { className: "actions" },
        writeButton("Edit", () => renderForm(doc), "primary"),
        writeButton("Delete", remove, "danger")));
    cleanup = () => { closed = true; urls.forEach((u) => URL.revokeObjectURL(u)); };

    const holders = doc.files.map(() => el("div", { className: "view" }));
    files.append(...holders);
    if (!doc.files.length) files.append(el("p", { className: "grey", text: "No files yet. Press Edit to add one." }));
    (async () => {
      for (let i = 0; i < doc.files.length && !closed; i++) await load(doc.files[i], i, holders[i]);
    })();
  }

  // ---------- Family access (owner only) ----------

  function renderMembers() {
    if (data.me.role !== "owner") return;
    const box = message();
    const list = el("ul", { className: "files" });
    const email = el("input", { type: "email", maxLength: 120, className: "lockable", autocomplete: "off" });

    async function change(action, address, working) {
      lock(true); say(box, working);
      try {
        await Vault.request(action, { email: address });
        await refresh();
        lock(false);
        email.value = "";
        dirty = false;
        draw();
        say(box, action === "addMember" ? "Added. Now send them the link." : "Removed.");
      } catch (err) { lock(false); handle(err, box); }
    }

    function draw() {
      list.replaceChildren(...data.members.map((m) => el("li", {},
        el("span", {}, el("span", { text: m.email }), m.role === "owner" && el("small", { className: "grey", text: "Owner" })),
        m.role !== "owner" && writeButton("Remove", () => {
          if (!busy && confirm(`Remove ${m.email}? They will no longer see the vault. Documents they added stay.`)) change("removeMember", m.email, "Removing…");
        }, "danger"))));
    }

    const add = el("button", { type: "submit", text: "Add", className: "primary" });
    add.dataset.write = "1";
    draw();
    show("members",
      button("Back", () => { if (mayLeave()) goHome(); }, "link"),
      el("h1", { text: "Family access" }),
      el("p", { text: "Members can see, add, change and delete every document." }),
      list,
      el("form", {
        noValidate: true,
        oninput: () => { dirty = !!email.value; },
        onsubmit: (e) => {
          e.preventDefault();
          if (busy) return;
          if (!email.value.trim()) return say(box, "Type a Gmail address.", true);
          change("addMember", email.value.trim(), "Adding…");
        },
      }, field("Gmail address", email), add),
      box,
      button("Copy link", async () => {
        const link = location.origin + location.pathname;
        try { await navigator.clipboard.writeText(link); say(box, "Link copied."); }
        catch { say(box, `Could not copy. The link is ${link}`, true); }
      }));
  }

  // ---------- Start ----------

  window.addEventListener("load", () => {
    const problem = !CONFIG.CLIENT_ID || !CONFIG.API_URL ? "Family Vault is not set up yet."
      : !window.google ? "Google sign-in did not load. Check your internet connection and reload the page." : "";
    if (problem) return show("signin", el("h1", { text: "Family Vault" }), el("p", { text: problem }));
    Vault.start({ signedIn, needSignIn });
    renderSignIn();
  });
})();
