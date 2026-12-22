// The only file that talks to the server and to Google sign-in.
// The sign-in token lives in this variable only. It is never saved anywhere.
let idToken = "";

async function call(action, data) {
  const res = await fetch(CONFIG.API_URL, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ token: idToken, action, data }),
  });
  const reply = await res.json();
  if (!reply.ok) throw Object.assign(new Error(reply.message), { code: reply.code });
  return reply.data;
}

const Vault = (() => {
  let session = 0;       // goes up on sign out, so late replies are thrown away
  let waiting = null;    // one shared wait while someone signs in again
  let handlers = {};     // { signedIn(), needSignIn() }

  const cancelled = () => Object.assign(new Error("Signed out."), { code: "cancelled" });

  function onCredential(response) {
    idToken = response.credential;
    if (waiting) {
      const w = waiting;
      waiting = null;
      w.resolve();
    } else {
      handlers.signedIn();
    }
  }

  function start(h) {
    handlers = h;
    google.accounts.id.initialize({ client_id: CONFIG.CLIENT_ID, callback: onCredential, auto_select: true });
  }

  function showButton(box) {
    box.replaceChildren();
    google.accounts.id.renderButton(box, { theme: "outline", size: "large", width: 280, text: "signin_with" });
    google.accounts.id.prompt();
  }

  function waitForSignIn() {
    if (!waiting) {
      let resolve, reject;
      const promise = new Promise((a, b) => { resolve = a; reject = b; });
      waiting = { promise, resolve, reject };
      idToken = "";
      handlers.needSignIn();
    }
    return waiting.promise;
  }

  async function send(action, data) {
    try {
      return await call(action, data);
    } catch (err) {
      if (err.code) throw err;
      throw Object.assign(new Error("Could not reach the server. Check your internet connection and try again."), { code: "network" });
    }
  }

  // Sends a request. If the sign-in has expired, asks to sign in and repeats it once.
  async function request(action, data) {
    const started = session;
    const check = () => { if (started !== session) throw cancelled(); };
    try {
      let result;
      try {
        result = await send(action, data);
      } catch (err) {
        check();
        if (err.code !== "signed_out") throw err;
        await waitForSignIn();
        check();
        result = await send(action, data);
      }
      check();
      return result;
    } catch (err) {
      check();
      throw err;
    }
  }

  function signOut() {
    session++;
    idToken = "";
    if (window.google) google.accounts.id.disableAutoSelect();
    if (waiting) {
      const w = waiting;
      waiting = null;
      w.reject(cancelled());
    }
  }

  return { start, showButton, request, signOut };
})();
