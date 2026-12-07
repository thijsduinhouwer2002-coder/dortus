// Split Pro: unlock with a Gumroad license key, checked in the browser (Gumroad allows this: CORS *).
// Settings for the shop live here, so the page does not have to change when the product goes live.
// productIds: the product ID from Gumroad (Product > Content > License key). Empty = Pro box stays hidden.
export const PRO = {
  productIds: ["dC6UzZYlut4xUr394TB1PQ=="],
  buyUrl: "https://duinhouwer8.gumroad.com/l/split-pro?utm_source=splittool&utm_medium=pro-koop&utm_campaign=tools-split",
  price: "$19",
};

const KEY = "dortus-split-pro";
const TEST_KEY = "TEST-SPLIT-PRO"; // works only on localhost, for our own tests
const local = () => ["localhost", "127.0.0.1"].includes(location.hostname);

export const proVisible = () => PRO.productIds.length > 0 || local();
export const storedKey = () => { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } };
export const storeKey = (k) => { try { k ? localStorage.setItem(KEY, k) : localStorage.removeItem(KEY); } catch (e) {} };

// Returns "ok", "no" (Gumroad says this key is not valid for Split Pro) or "offline" (could not ask).
export async function checkKey(key) {
  key = (key || "").trim();
  if (!key) return "no";
  if (local() && key === TEST_KEY) return "ok";
  let offline = false;
  for (const id of PRO.productIds) {
    try {
      const body = new URLSearchParams({ product_id: id, license_key: key, increment_uses_count: "false" });
      const r = await fetch("https://api.gumroad.com/v2/licenses/verify", { method: "POST", body });
      const j = await r.json().catch(() => ({}));
      const p = j.purchase || {};
      if (j.success && !p.refunded && !p.chargebacked && !p.disputed) return "ok";
      if (r.status >= 500) offline = true;
    } catch (e) { offline = true; }
  }
  return offline ? "offline" : "no";
}
