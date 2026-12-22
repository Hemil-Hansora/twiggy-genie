import test from "node:test";
import assert from "node:assert/strict";
import { commerce } from "./commerce.js";
const state = () => ({
  profile: {
    city: "Bengaluru",
    diet: "veg",
    budget: 5000,
    allergens: ["tree_nut"],
  },
  cart: {},
  orders: [],
});
test("diet, allergens, city and closed restaurants are enforced on direct writes", () => {
  const s = state();
  for (const id of ["D0002", "D0003", "D0026", "D0301"])
    assert.throws(() => commerce(s, "add_to_cart", { dish_id: id }));
});
test("confirmation binds user, cart, expiry, single use and a second high-value approval", () => {
  const s = state(),
    add = () => commerce(s, "add_to_cart", { dish_id: "D0001" }),
    preview = () => commerce(s, "preview_order", {}).confirmation_id,
    place = (id, extra) =>
      commerce(s, "place_order", {
        confirmation_id: id,
        confirm_high_value: extra,
      });
  add();
  let id = preview();
  assert.throws(() =>
    commerce(state(), "place_order", { confirmation_id: id }),
  );
  add();
  assert.throws(() => place(id));
  id = preview();
  s.preview.expires_at = 0;
  assert.throws(() => place(id));
  commerce(s, "add_to_cart", { dish_id: "D0001", quantity: 7, mode: "set" });
  id = preview();
  assert.throws(() => place(id));
  let o = place(id, true);
  assert.equal(o.status, "PLACED");
  assert.throws(() => place(id, true));
  assert.throws(() =>
    commerce(state(), "track_order", { order_id: o.order_id }),
  );
  for (const [i, status] of [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ].entries()) {
    o.created = Date.now() - i * 30000;
    assert.equal(
      commerce(s, "track_order", { order_id: o.order_id }).status,
      status,
    );
  }
  assert.throws(() => commerce(s, "cancel_order", { order_id: o.order_id }));
});
