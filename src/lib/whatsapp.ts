/**
 * THE STORE'S "ORDER" CLICK — client side.
 *
 * The server already decides WHICH number a customer talks to (the store's own
 * number, else the signup number, normalised to 254…) and returns it as
 * `orderWhatsappUrl`. The product-specific message is built here instead of
 * waiting for the tracking mutation, because a browser only lets a page open a
 * new tab while it is still inside the click: the old flow awaited the server
 * and then opened after an 800 ms timer, which popup blockers routinely eat —
 * a dead "Order Now" even with a perfect number on file.
 *
 * So: derive the digits from the URL the server sent, build the chat
 * synchronously, open it in the same tick as the tap, and record the click in
 * the background.
 */

/** The 254… digits inside a `wa.me` link, or null when there is none. */
export function whatsappDigitsFromUrl(url?: string | null): string | null {
  if (!url) return null;
  const match = /wa\.me\/(\d{7,15})/.exec(url);
  return match ? match[1] : null;
}

/** A readable version of the digits, for showing who the chat opens with. */
export function formatWhatsappNumber(digits: string): string {
  if (/^254\d{9}$/.test(digits)) {
    return `+254 ${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`;
  }
  return `+${digits}`;
}

/**
 * The chat a shopper lands in: the product already named, and where they found
 * it, so the seller never has to ask "which product?".
 */
export function orderChatUrl(
  digits: string,
  productName: string,
  storeName?: string | null,
): string {
  const shop = storeName?.trim();
  const message = shop
    ? `Hi! I'm interested in ordering ${productName}. I found it on ${shop}'s online store. Can you tell me more?`
    : `Hi! I'm interested in ordering ${productName}. I found it on your online store. Can you tell me more?`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
