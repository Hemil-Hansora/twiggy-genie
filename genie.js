import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { restaurants, dishes } from "./commerce.js";
const names = [
  ...new Set(dishes.map((d) => d.name.split(" (")[0].toLowerCase())),
].sort((a, b) => b.length - a.length);
export async function chat(url, token, text, memory, emit) {
  const client = new Client({ name: "twiggy-genie", version: "1.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  async function call(name, args = {}) {
    emit({ tool: name, args });
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw Error(r.content[0].text);
    return r.structuredContent;
  }
  try {
    const t = text
      .toLowerCase()
      .trim()
      .replace(/[.!]+$/, "");
    if (/^(yes|haan|confirm|yes please)$/.test(t)) {
      if (!memory.id) return "What would you like to order?";
      if (memory.extra) {
        memory.extra = false;
        return (
          "Your total is ₹" +
          memory.total +
          ". Confirm this high-value purchase once more?"
        );
      }
      const o = await call("place_order", {
        confirmation_id: memory.id,
        confirm_high_value: memory.total > 2000,
      });
      memory.id = null;
      memory.order = o.order_id;
      return "Order placed · " + o.order_id;
    }
    memory.id = null;
    if (/^(track|cancel)/.test(t) && memory.order) {
      const o = await call(
        t.startsWith("track") ? "track_order" : "cancel_order",
        { order_id: memory.order },
      );
      return "Order status · " + o.status;
    }
    const cart = await call("view_cart"),
      last = /swap (?:the )?(.+?) (?:for|with) /.test(t)
        ? cart.items.find((d) =>
            d.name
              .toLowerCase()
              .includes(t.match(/swap (?:the )?(.+?) (?:for|with) /)[1]),
          )
        : cart.items.at(-1);
    if (/^(no|nope)$/.test(t)) return "Your cart is saved.";
    const edit = /make it|swap|less spicy/.test(t);
    const qty = Number(
      t.match(/(?:order |make it )(\d+)/)?.[1] ?? (/\btwo\b/.test(t) ? 2 : 1),
    );
    if (edit && !last) return "Which dish would you like to change?";
    if (/make it/.test(t)) {
      if (
        memory.limit &&
        cart.total + (qty - last.quantity) * last.price > memory.limit
      )
        return "That quantity exceeds your requested budget.";
      await call("add_to_cart", {
        dish_id: last.id,
        quantity: qty,
        mode: "set",
      });
    } else {
      let f = edit ? { ...memory.filters } : {};
      const cuisine = [...new Set(restaurants.map((r) => r.cuisine))].find(
        (c) => t.includes(c.toLowerCase().replace(/s$/, "")),
      );
      const restaurant = restaurants.find((r) =>
        t.includes(r.name.toLowerCase()),
      );
      const query =
        names.find((n) => t.includes(n)) ||
        [
          "chicken biryani",
          "paneer",
          "biryani",
          "dosa",
          "chicken",
          "salad",
        ].find((n) => t.includes(n));
      if (/order from /.test(t) && !restaurant)
        return "I couldn’t find that restaurant. Which other restaurant would you like?";
      if (
        !edit &&
        !query &&
        !restaurant &&
        !cuisine &&
        !/spicy|jain|vegetarian|gluten free|without|under|lunch|dinner/.test(t)
      )
        return "Which dish or cuisine are you craving?";
      if (!edit) {
        memory.limit = Number(
          t.match(/(?:under|below|budget)\s*₹?\s*(\d+)/)?.[1] ?? 0,
        );
        if (cuisine) f.cuisine = cuisine;
        if (query || restaurant) f.query = query || restaurant.name;
        if (/jain/.test(t)) f.diet = "jain";
        else if (/vegetarian|\bveg\b/.test(t)) f.diet = "veg";
        f.exclude_allergens = [
          "soy",
          "dairy",
          "gluten",
          "peanut",
          "tree_nut",
          "shellfish",
          "egg",
        ].filter((a) =>
          new RegExp(
            "(?:no|without|allergic to) " +
              a.replace("_", " ") +
              "|" +
              a +
              "[ -]free",
          ).test(t),
        );
        if (/mild|not spicy|no spice/.test(t)) f.max_spice = 2;
        else if (/spicy/.test(t)) f.min_spice = 4;
        const eta = t.match(/(\d+)\s*min/);
        if (eta) f.max_eta = +eta[1];
      } else {
        delete f.min_spice;
        delete f.query;
        f.max_spice = last.spice_level - 1;
      }
      const quantity = edit ? last.quantity : qty;
      f.max_price = Math.floor(
        (Math.min(memory.limit || Infinity, memory.budget) -
          cart.total +
          (edit ? last.price * last.quantity : 0)) /
          quantity,
      );
      memory.filters = f;
      const found = await call("search_restaurants", f),
        d = found.restaurants[0]?.best_match;
      if (!d && quantity > 1) {
        const options = await call("search_restaurants", {
          ...f,
          max_price: undefined,
        });
        const estimate =
          options.restaurants[0]?.best_match.price * quantity + cart.total;
        if (estimate > 2000)
          return (
            "That would cost ₹" +
            estimate +
            ", above ₹2,000 and your spending limit. Would you like fewer portions?"
          );
      }
      if (!d)
        return "No matching dish is available with those preferences. Would you like another cuisine?";
      if (
        d.price * quantity + cart.total > 2000 &&
        !edit &&
        d.price * quantity + cart.total > memory.budget
      )
        return (
          "That request totals ₹" +
          (d.price * quantity + cart.total) +
          ", above ₹2,000 and your budget. Would you like fewer portions?"
        );
      await call("add_to_cart", {
        dish_id: d.id,
        quantity,
        ...(edit ? { replace_dish_id: last.id } : {}),
      });
    }
    const p = await call("preview_order");
    Object.assign(memory, {
      id: p.confirmation_id,
      total: p.total,
      extra: p.requires_extra_confirmation,
    });
    return (
      p.items
        .map(
          (d) => d.quantity + " × " + d.name + " · " + d.eta_minutes + " min",
        )
        .join("\n") +
      "\nTotal ₹" +
      p.total +
      ". Place this order?"
    );
  } finally {
    await client.close();
  }
}
