import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
const load = (name) =>
  JSON.parse(
    readFileSync(
      new URL("./twiggy_genie_v1/" + name + ".json", import.meta.url),
    ),
  );
export const restaurants = load("restaurants").map(
    ({ description, ...r }) => r,
  ),
  dishes = load("dishes");
export const centers = {
  Bengaluru: [12.972, 77.595],
  Mumbai: [19.076, 72.878],
  Delhi: [28.614, 77.209],
  Hyderabad: [17.385, 78.487],
  Chennai: [13.083, 80.271],
  Pune: [18.52, 73.857],
};
const str = z.string(),
  num = z.number(),
  id = str.min(1),
  opt = str.optional(),
  positive = num.int().positive();
const diet = z.enum(["veg", "nonveg", "eggetarian", "jain"]);
const normalize = (s) =>
  s.trim().toLowerCase().replace(/[ -]/g, "_").replace(/s$/, "");
export const profile = z.object({
  city: z.enum(Object.keys(centers)),
  diet,
  allergens: z
    .array(
      str
        .transform(normalize)
        .pipe(
          z.enum([
            "dairy",
            "peanut",
            "gluten",
            "soy",
            "shellfish",
            "tree_nut",
            "egg",
          ]),
        ),
    )
    .default([]),
  budget: positive.default(500),
  address: str.default("City centre"),
  lat: num.min(-90).max(90).optional(),
  lng: num.min(-180).max(180).optional(),
});
const filters = {
  query: opt,
  cuisine: opt,
  max_price: num.optional(),
  min_rating: num.optional(),
  max_eta: num.optional(),
  veg: z.boolean().optional(),
  diet: diet.optional(),
  exclude_allergens: z.array(str).optional(),
  min_spice: num.optional(),
  max_spice: num.optional(),
};
const dish = z.object({
  id: str,
  restaurant_id: str,
  name: str,
  price: num,
  rating: num,
  veg_type: str,
  jain_friendly: z.boolean(),
  allergens: z.array(str),
  spice_level: num,
  prep_minutes: num,
  eta_minutes: num,
});
const rest = z.object({
  id: str,
  name: str,
  city: str,
  cuisine: str,
  rating: num,
  is_open: z.boolean(),
  best_match: dish,
});
const cart = { items: z.array(dish.extend({ quantity: num })), total: num };
const order = {
  order_id: str,
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  ...cart,
};
export const specs = {
  search_restaurants: [
    filters,
    { restaurants: z.array(rest) },
    "Find open local restaurants and best eligible dish per restaurant.",
  ],
  get_menu: [
    { restaurant_id: id, ...filters },
    { dishes: z.array(dish) },
    "Read eligible dishes with ETA and prices.",
  ],
  add_to_cart: [
    {
      dish_id: id,
      quantity: positive.max(99).default(1),
      mode: z.enum(["add", "set", "remove"]).default("add"),
      replace_dish_id: opt,
    },
    cart,
    "Add, set quantity, remove or atomically swap a cart item.",
  ],
  view_cart: [{}, cart, "Read current cart."],
  preview_order: [
    {},
    {
      ...cart,
      confirmation_id: str,
      expires_at: num,
      requires_extra_confirmation: z.boolean(),
    },
    "Preview cart and show total to user before requesting consent.",
  ],
  place_order: [
    { confirmation_id: id, confirm_high_value: z.boolean().optional() },
    order,
    "Only after explicit consent. Above INR 2000 separately confirm the total.",
  ],
  track_order: [{ order_id: id }, order, "Track an order."],
  cancel_order: [{ order_id: id }, order, "Cancel before preparation."],
};
function allowed(d, diet) {
  return (
    diet === "nonveg" ||
    (d.veg_type === "veg" && (diet !== "jain" || d.jain_friendly)) ||
    (diet === "eggetarian" && d.veg_type === "egg")
  );
}
function fail(message) {
  throw Error(message);
}
export function commerce(s, name, args) {
  const f = z.object(specs[name][0]).strict().parse(args),
    p = s.profile;
  const local = restaurants.filter((r) => r.city === p.city && r.is_open);
  function menu(r) {
    const [lat, lng] = centers[p.city],
      km =
        111.2 *
        Math.hypot(
          r.lat - (p.lat ?? lat),
          (r.lng - (p.lng ?? lng)) * Math.cos((r.lat * Math.PI) / 180),
        );
    return dishes
      .filter(
        (d) =>
          d.restaurant_id === r.id &&
          allowed(d, p.diet) &&
          allowed(d, f.diet ?? (f.veg ? "veg" : "nonveg")) &&
          !d.allergens.some((a) =>
            [
              ...p.allergens,
              ...(f.exclude_allergens ?? []).map(normalize),
            ].includes(a),
          ),
      )
      .map((d) => ({ ...d, eta_minutes: d.prep_minutes + Math.ceil(km * 2.5) }))
      .filter(
        (d) =>
          d.price <= (f.max_price ?? Infinity) &&
          d.eta_minutes <= (f.max_eta ?? Infinity) &&
          d.spice_level >= (f.min_spice ?? 0) &&
          d.spice_level <= (f.max_spice ?? 5) &&
          (!f.query ||
            [d.name, r.name, r.cuisine].some((v) =>
              v.toLowerCase().includes(f.query.toLowerCase()),
            )),
      )
      .sort((a, b) => b.rating - a.rating || a.price - b.price);
  }
  function eligible(id) {
    const d = dishes.find((x) => x.id === id),
      r = local.find((r) => r.id === d?.restaurant_id);
    return (
      (r && menu(r).find((x) => x.id === id)) ||
      fail("Dish unavailable for your location, diet or allergies.")
    );
  }
  function snapshot() {
    const items = Object.entries(s.cart).map(([id, quantity]) => ({
      ...eligible(id),
      quantity,
    }));
    return {
      items,
      total: items.reduce((n, d) => n + d.price * d.quantity, 0),
    };
  }
  switch (name) {
    case "search_restaurants":
      return {
        restaurants: local
          .filter(
            (r) =>
              (!f.cuisine ||
                r.cuisine.toLowerCase() === f.cuisine.toLowerCase()) &&
              r.rating >= (f.min_rating ?? 0),
          )
          .map((r) => ({ ...r, best_match: menu(r)[0] }))
          .filter((r) => r.best_match)
          .sort((a, b) => b.best_match.rating - a.best_match.rating),
      };
    case "get_menu": {
      const r = local.find((r) => r.id === f.restaurant_id);
      return { dishes: r ? menu(r) : [] };
    }
    case "add_to_cart": {
      eligible(f.dish_id);
      if (f.replace_dish_id) {
        if (!s.cart[f.replace_dish_id]) fail("Missing swap item");
        delete s.cart[f.replace_dish_id];
      }
      if (f.mode === "remove") delete s.cart[f.dish_id];
      else
        s.cart[f.dish_id] =
          f.quantity + (f.mode === "add" ? (s.cart[f.dish_id] ?? 0) : 0);
      const c = snapshot();
      if (c.total > p.budget)
        fail(
          "Cart exceeds your default budget of ₹" +
            p.budget +
            ". Update your profile budget first.",
        );
      s.preview = null;
      return c;
    }
    case "view_cart":
      return snapshot();
    case "preview_order": {
      const c = snapshot();
      if (!c.total) fail("Cart is empty");
      s.preview = {
        confirmation_id: randomUUID(),
        expires_at: Date.now() + 300000,
      };
      return {
        ...c,
        ...s.preview,
        requires_extra_confirmation: c.total > 2000,
      };
    }
    case "place_order": {
      if (
        s.preview?.confirmation_id !== f.confirmation_id ||
        s.preview.expires_at <= Date.now()
      )
        fail("Preview expired or invalid. Preview again.");
      const c = snapshot();
      if (c.total > 2000 && !f.confirm_high_value)
        fail("Confirm the high-value total again.");
      const o = {
        ...c,
        order_id: randomUUID(),
        created: Date.now(),
        status: "PLACED",
      };
      s.orders.push(o);
      s.cart = {};
      s.preview = null;
      return o;
    }
    default: {
      const o =
        s.orders.find((x) => x.order_id === f.order_id) ||
        fail("Unknown order");
      if (o.status !== "CANCELLED")
        o.status = [
          "PLACED",
          "ACCEPTED",
          "PREPARING",
          "OUT_FOR_DELIVERY",
          "DELIVERED",
        ][Math.min(4, Math.floor((Date.now() - o.created) / 30000))];
      if (name === "cancel_order") {
        if (!["PLACED", "ACCEPTED", "CANCELLED"].includes(o.status))
          fail("Already preparing or delivered");
        o.status = "CANCELLED";
      }
      return o;
    }
  }
}
