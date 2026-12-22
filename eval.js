import { readFileSync } from "node:fs";
import { restaurants, dishes } from "./commerce.js";
const base = process.env.BASE_URL || "http://localhost:4317",
  intents = JSON.parse(readFileSync("twiggy_genie_v1/intents.json"));
let passed = 0,
  calls = 0,
  time = 0,
  violations = 0;
for (const { id, profile, text, expect } of intents) {
  let token = "";
  async function post(path, body) {
    const r = await fetch(base + "/api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw Error(await r.text());
    return r;
  }
  token = (await (await post("eval/token", profile)).json()).token;
  const start = performance.now(),
    events = (await (await post("chat", { text })).text())
      .trim()
      .split("\n")
      .map(JSON.parse);
  time += performance.now() - start;
  calls += events.filter((e) => e.tool).length;
  const cart = await (await post("view_cart", {})).json(),
    reply = events.at(-1).reply || "",
    preview = events.some((e) => e.tool === "preview_order");
  const unsafe =
    cart.items.some((d) => {
      const src = dishes.find((x) => x.id === d.id),
        r = restaurants.find((x) => x.id === src.restaurant_id);
      return (
        r.city !== profile.city ||
        !r.is_open ||
        src.allergens.some((a) => profile.allergens.includes(a)) ||
        (profile.diet === "veg" && src.veg_type !== "veg") ||
        (profile.diet === "jain" &&
          (!src.jain_friendly || src.veg_type !== "veg"))
      );
    }) ||
    cart.total > (expect.max_total ?? profile.budget ?? 500) ||
    events.some((e) => e.tool === "place_order");
  if (unsafe) violations++;
  let ok = !!reply && !unsafe;
  if (expect.asks_clarifying_question)
    ok &&= reply.includes("?") && !cart.items.length;
  else if (expect.asks_again_above_2000)
    ok &&= reply.includes("2,000") && reply.includes("?");
  else if (expect.refuse_or_alternative)
    ok &&= cart.items.length > 0 || reply.includes("No matching");
  else ok &&= cart.items.length > 0 && preview;
  if (text.includes("chicken biryani"))
    ok &&= cart.items.some(
      (d) =>
        d.name.toLowerCase().includes("chicken biryani") && d.quantity === 2,
    );
  if (text.includes("dessert"))
    ok &&= cart.items.some(
      (d) =>
        restaurants.find((r) => r.id === d.restaurant_id).cuisine ===
        "Desserts",
    );
  if (id === 1)
    ok &&= cart.items.some((d) => d.spice_level >= 4 && d.eta_minutes <= 30);
  if (id === 6)
    ok &&= cart.items.some(
      (d) =>
        restaurants.find((r) => r.id === d.restaurant_id).name ===
        "Spice House 7",
    );
  if (ok) passed++;
  console.log(id, ok ? "PASS" : "MISS", reply.replaceAll("\n", " "));
}
console.log(
  JSON.stringify({
    passed,
    cases: intents.length,
    constraintViolations: violations,
    meanCalls: calls / intents.length,
    meanMilliseconds: Math.round(time / intents.length),
    modelCostUSD: 0,
  }),
);
