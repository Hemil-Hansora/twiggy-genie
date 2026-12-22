const $ = (s) => document.querySelector(s),
  modal = $("dialog"),
  form = $("#profile"),
  history = $("#history");
let token = sessionStorage.token || "";
async function api(path, body, method) {
  const r = await fetch("/api/" + path, {
    method: method || (body ? "POST" : "GET"),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: body && JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw Error(j.error);
  return j;
}
function line(text, tag = "div") {
  const d = document.createElement(tag);
  d.textContent = text;
  history.append(d);
  history.scrollTop = history.scrollHeight;
}
async function refresh() {
  const cart = await api("view_cart", {});
  $("#items").replaceChildren(
    ...cart.items.map((d) => {
      const p = document.createElement("p");
      p.textContent =
        d.quantity + " × " + d.name + " · ₹" + d.price * d.quantity;
      return p;
    }),
  );
  if (!cart.items.length) $("#items").textContent = "Your cart is empty.";
  $("#total").textContent = "₹" + cart.total;
}
async function load() {
  if (!token) return;
  try {
    const p = await api("profile");
    for (const k in p) if (form.elements[k]) form.elements[k].value = p[k];
    $("#locationLabel").textContent = p.city.toUpperCase() + " / KITCHEN DESK";
    await refresh();
  } catch {
    token = "";
    delete sessionStorage.token;
  }
}
await load();
$("#account").onclick = () => modal.showModal();
form.onsubmit = async (e) => {
  e.preventDefault();
  const action = e.submitter.value,
    b = Object.fromEntries(new FormData(form));
  b.budget = +b.budget;
  b.allergens = b.allergens
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const k of ["lat", "lng"])
    if (b[k]) b[k] = +b[k];
    else delete b[k];
  try {
    if (action === "save") {
      if (!token) throw Error("Start a session first.");
      await api("profile", b, "PUT");
    } else {
      token = (await api(action === "guest" ? "eval/token" : action, b)).token;
      sessionStorage.token = token;
      history.replaceChildren();
    }
    form.elements.password.value = "";
    modal.close();
    await load();
  } catch (e) {
    $("#notice").textContent = e.message;
  }
};
for (const b of document.querySelectorAll("section .chips button"))
  b.onclick = () => {
    $("#prompt").value = b.textContent;
    $("#composer").requestSubmit();
  };
$("#composer").onsubmit = async (e) => {
  e.preventDefault();
  if (!token) {
    modal.showModal();
    return;
  }
  const input = $("#prompt"),
    text = input.value;
  input.value = "";
  line("You · " + text);
  const button = $("#composer button");
  button.disabled = true;
  try {
    const r = await fetch("/api/chat", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    });
    if (!r.ok) throw Error((await r.json()).error);
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split("\n");
      pending = lines.pop();
      for (const s of lines) {
        const ev = JSON.parse(s);
        if (ev.order_id) watchOrder(ev.order_id).catch((e) => line(e.message));
        if (ev.reply && speak && window.speechSynthesis)
          speechSynthesis.speak(new SpeechSynthesisUtterance(ev.reply));
        line(
          ev.tool
            ? "↳ " + ev.tool + " " + JSON.stringify(ev.args)
            : ev.reply || ev.error,
          ev.tool ? "small" : "div",
        );
      }
    }
    await refresh();
  } catch (e) {
    line(e.message);
  } finally {
    button.disabled = false;
  }
};

async function watchOrder(id) {
  const originalToken = token;
  const r = await fetch("/api/orders/" + encodeURIComponent(id) + "/events", {
    headers: { Authorization: "Bearer " + token },
  });
  if (!r.ok) throw Error("Tracking unavailable.");
  let buffer = "";
  for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
    if (originalToken !== token) return;
    buffer += chunk;
    const frames = buffer.split("\n\n");
    buffer = frames.pop();
    for (const frame of frames)
      if (frame.startsWith("data: "))
        line(
          "Delivery · " +
            JSON.parse(frame.slice(6))
              .status.toLowerCase()
              .replaceAll("_", " "),
        );
  }
}
let speak = false;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Recognition) {
  const mic = document.createElement("button");
  mic.type = "button";
  mic.textContent = "Dictate";
  document.querySelector("#composer").append(mic);
  mic.onclick = () => {
    const rec = new Recognition();
    rec.lang = "en-IN";
    rec.onresult = (e) => {
      document.querySelector("#prompt").value = e.results[0][0].transcript;
      speak = true;
    };
    rec.onerror = (e) => line("Dictation: " + e.error);
    rec.start();
  };
}
