/**
 * THE STOREFRONT PAGE ITSELF — what a customer sees after tapping the shop
 * link, and what happens when they tap "Order Now".
 *
 * Backend behavior is covered in miniStoreEndToEnd.test.ts. This file renders
 * the real MiniStore page against the exact shape the server returns, and
 * asserts the two things the owner asked for:
 *   1. the page lists ONLY the products this distributor chose to sell;
 *   2. tapping "Order Now" opens WhatsApp in the same click (no delay that a
 *      popup blocker can eat) with the product already in the message, and
 *      stops there — the storefront tab is not redirected to a confirmation
 *      page.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const storeState: { data: any; error: any } = { data: undefined, error: undefined };
const trackClick = vi.fn(async (..._args: any[]) => ({
  whatsappUrl: "https://wa.me/254712345678?text=x",
}));
vi.mock("react-router", () => ({
  useParams: () => ({ slug: "dr_kim" }),
  Link: ({ to, children, ...rest }: any) => (
    <a href={String(to)} {...rest}>
      {children}
    </a>
  ),
}));

// One spy for every mutation this page uses (trackProductClick + recordView):
// the assertions look at the arguments, so a shared handle is enough and the
// generated `api.*` proxies are never stringified.
vi.mock("convex/react", () => ({
  useMutation: () => trackClick,
}));

vi.mock("@/hooks/useStableQuery", () => ({
  useStableQuery: (_query: unknown, args: unknown) =>
    args === "skip" ? { data: undefined, error: undefined } : storeState,
}));

// vi.mock is hoisted, so the spy has to be hoisted with it.
const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: toastError, info: vi.fn(), success: vi.fn() },
}));

import MiniStore from "../pages/MiniStore";

function product(id: string, name: string, price: string | null) {
  return {
    _id: id,
    name,
    description: `${name} description`,
    category: "BF Suma",
    benefits: ["Benefit one"],
    price,
    officialPhotoUrl: undefined,
    imageUrl: undefined,
  };
}

const CHOSEN = [product("p1", "NMN Coffee", "KES 3,500"), product("p2", "GymEffect Tablets", null)];

const STORE = {
  _id: "store1",
  storeName: "Dr Kim's Shop",
  storeSlug: "dr_kim",
  businessName: "Kim Wellness",
  storeDescription: "Genuine BF Suma, delivered.",
  aiTagline: "Health that fits your day",
  locked: false,
  lockReason: null,
  plan: "premium",
  whatsappNumber: "+254712345678",
  // The server's own CTA — the page derives the per-product chat from this.
  orderWhatsappUrl: "https://wa.me/254712345678?text=Hi%21",
  products: CHOSEN,
  totalViews: 0,
  totalOrders: 0,
  isActive: true,
};

const openSpy = vi.fn();

describe("storefront page", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    openSpy.mockReset();
    window.dataLayer = [];
  });

  it("shows exactly the products this distributor chose to sell", () => {
    storeState.data = STORE;
    // jsdom's window.open throws "not implemented" noise; capture it instead.
    const spy = vi.spyOn(window, "open").mockImplementation(openSpy as any);

    render(<MiniStore />);

    expect(screen.getByRole("heading", { name: "Dr Kim's Shop", level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/2 genuine BF Suma products from/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "NMN Coffee" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "GymEffect Tablets" })).toBeInTheDocument();
    // Opening a product keeps the buyer inside this shop's order context.
    expect(screen.getByRole("link", { name: "NMN Coffee" })).toHaveAttribute(
      "href",
      "/product/p1?store=dr_kim",
    );

    // The floating chat is the seller's resolved number — never the platform
    // support number. (The header chat has its own "Open WhatsApp chat…" name.)
    const floatingChat = screen.getByRole("link", {
      name: /^chat with dr kim's shop on whatsapp$/i,
    });
    expect(floatingChat).toHaveAttribute("href", STORE.orderWhatsappUrl);
    expect(floatingChat.getAttribute("href")).not.toContain("254740413458");
    // The catalogue is not on this page: a product the distributor did NOT
    // pick must never appear.
    expect(screen.queryByText("Sharp Vision Chewable Tablet")).not.toBeInTheDocument();
    spy.mockRestore();
  });

  it("opens WhatsApp on the tap, with the product in the message", () => {
    storeState.data = STORE;
    const spy = vi.spyOn(window, "open").mockImplementation(openSpy as any);

    render(<MiniStore />);
    const orderButtons = screen.getAllByRole("button", { name: /order now/i });
    expect(orderButtons).toHaveLength(2);

    fireEvent.click(orderButtons[0]);

    // Opened synchronously — inside the click, so no popup blocker applies.
    expect(openSpy).toHaveBeenCalledTimes(1);
    const [url, target] = openSpy.mock.calls[0];
    expect(target).toBe("_blank");
    expect(url.startsWith("https://wa.me/254712345678?text=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("NMN Coffee");
    expect(decodeURIComponent(url)).toContain("Dr Kim's Shop");

    // Tracking is analytics only — it never gates the order.
    expect(trackClick).toHaveBeenCalledWith(
      expect.objectContaining({ storeId: "store1", productId: "p1", productName: "NMN Coffee" }),
    );

    // WhatsApp opens separately in the new tab. The storefront stays put so
    // the buyer can return to it and the conversation is the endpoint.
    expect(window.location.pathname).toBe("/");

    // One conversion event per click, explicitly marked as NOT a sent message.
    const conversionEvents = (window.dataLayer ?? []).filter(
      (entry: any) => entry?.event === "whatsapp_enquiry_initiated",
    );
    expect(conversionEvents).toHaveLength(1);
    expect(conversionEvents[0]).toMatchObject({
      conversion_type: "whatsapp_click",
      message_sent: false,
      product_name: "NMN Coffee",
      store_slug: "dr_kim",
    });
    spy.mockRestore();
  });

  it("does not emit a conversion just for viewing a product", () => {
    storeState.data = STORE;
    const spy = vi.spyOn(window, "open").mockImplementation(openSpy as any);

    render(<MiniStore />);

    expect(screen.getByRole("heading", { name: "NMN Coffee" })).toBeInTheDocument();
    expect(window.dataLayer ?? []).toHaveLength(0);
    // The page's recordView mutation is allowed; what must NOT happen is a
    // product-order click for merely rendering the catalogue.
    expect(trackClick).not.toHaveBeenCalledWith(
      expect.objectContaining({ productId: "p1" }),
    );
    spy.mockRestore();
  });

  it("says so instead of pretending when the shop has no number", async () => {
    storeState.data = {
      ...STORE,
      orderWhatsappUrl: null,
      orderWhatsappDigits: null,
    };
    const spy = vi.spyOn(window, "open").mockImplementation(openSpy as any);

    render(<MiniStore />);

    // The page states the truth up front…
    expect(screen.getByText(/has not added a WhatsApp number yet/i)).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: /ordering soon/i });
    expect(buttons).toHaveLength(2);
    // …and the control cannot be tapped into a dead end.
    expect(buttons[0]).toBeDisabled();
    fireEvent.click(buttons[0]);
    await Promise.resolve();
    expect(openSpy).not.toHaveBeenCalled();
    expect(trackClick).not.toHaveBeenCalledWith(
      expect.objectContaining({ productId: "p1" }),
    );
    spy.mockRestore();
  });

  it("a locked shop shows no products and no order button", () => {
    storeState.data = {
      ...STORE,
      locked: true,
      lockReason: "free_no_store",
      products: [],
      orderWhatsappUrl: undefined,
    };
    const spy = vi.spyOn(window, "open").mockImplementation(openSpy as any);

    render(<MiniStore />);

    expect(screen.getByText("Opening soon")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /order now/i })).not.toBeInTheDocument();
    expect(screen.queryByText("NMN Coffee")).not.toBeInTheDocument();
    spy.mockRestore();
  });
});
