// The only file that talks to Google sign-in and the vault server.
const Api = (() => {
  let idToken = ""; // kept in memory only, never saved in the browser
  let email = "";
  let ready = false;
  let waiting = null; // set while a request waits for the person to sign in again
  let onSignIn = () => {};
  const el = (id) => document.getElementById(id);

  function emailIn(token) {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return String(JSON.parse(atob(part)).email || "").toLowerCase();
  }

  function received(response) {
    const next = emailIn(response.credential);
    if (waiting) {
      if (email && next !== email) {
        el("again-message").textContent = "That is a different account. Sign in with " + email + " to carry on.";
        return;
      }
      idToken = response.credential;
      el("again").close();
      waiting.done();
      waiting = null;
      return;
    }
    idToken = response.credential;
    email = next;
    onSignIn();
  }

  function button(id) {
    el(id).replaceChildren();
    google.accounts.id.renderButton(el(id), { theme: "outline", size: "large", text: "signin_with", width: 260 });
  }

  function start(handler) {
    onSignIn = handler;
    if (!CONFIG.CLIENT_ID || !CONFIG.API_URL) return Promise.reject(new Error("This vault is not set up yet."));
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.onload = () => {
        google.accounts.id.initialize({ client_id: CONFIG.CLIENT_ID, callback: received, auto_select: true });
        ready = true;
        button("google-button");
        google.accounts.id.prompt();
        resolve();
      };
      script.onerror = () => reject(new Error("Google sign-in did not load. Check your connection, then reload the page."));
      document.head.append(script);
    });
  }

  function signInAgain() {
    if (!waiting) {
      waiting = {};
      waiting.promise = new Promise((done) => { waiting.done = done; });
      el("again-message").textContent = "Google sign-in lasts one hour. Sign in and your work will carry on from here.";
      button("again-button");
      el("again").showModal();
    }
    return waiting.promise;
  }

  async function send(action, data) {
    let reply;
    try {
      // text/plain matters: Apps Script cannot answer the extra check browsers make before a JSON request.
      const res = await fetch(CONFIG.API_URL, {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ token: idToken, action, data }),
      });
      reply = await res.json();
    } catch {
      throw Object.assign(new Error("The vault could not be reached. Check your connection and try again."), { code: "network" });
    }
    if (!reply.ok) throw Object.assign(new Error(reply.message), { code: reply.code });
    return reply.data;
  }

  async function call(action, data) {
    try {
      return await send(action, data);
    } catch (e) {
      if (e.code !== "signed_out" || !ready) throw e;
      await signInAgain();
      return send(action, data);
    }
  }

  function signOut() {
    idToken = "";
    if (ready) google.accounts.id.disableAutoSelect();
    location.reload(); // clears every document and name from the page
  }

  // For an account without an invitation: stay on the sign-in screen and let the person choose another.
  function forget() {
    idToken = "";
    email = "";
    google.accounts.id.disableAutoSelect();
  }

  return { start, call, signOut, forget };
})();
