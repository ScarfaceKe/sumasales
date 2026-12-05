import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";

const { storeState, querySpy } = vi.hoisted(() => ({
  storeState: { data: undefined as any, error: undefined as any },
  querySpy: vi.fn(),
}));

vi.mock("@/hooks/useStableQuery", () => ({
  useStableQuery: (query: unknown, args: unknown) => {
    querySpy(query, args);
    return args === "skip" ? { data: undefined, error: undefined } : storeState;
  },
}));

import StoreContactSuccess from "../pages/StoreContactSuccess";

const STORE = {
  _id: "store1",
  storeName: "Dr Kim's Shop",
  storeSlug: "dr_kim",
  orderWhatsappUrl: "https://wa.me/254712345678?text=Hi%21",
  orderWhatsappDigits: "254712345678",
  products: [
    {
      _id: "p1",
      name: "NMN Coffee",
      price: "KES 3,500",
    },
  ],
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/store/contact-success" element={<StoreContactSuccess />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("store contact-success page", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    storeState.data = undefined;
    storeState.error = undefined;
    window.dataLayer = [];
  });

  it("shows the requested BF Suma confirmation copy and the product-specific reopen chat", () => {
    storeState.data = STORE;

    renderAt("/store/contact-success?store=dr_kim&product=p1");

    expect(
      screen.getByText(
        /Thank you for choosing BF Suma! Your WhatsApp enquiry has been initiated\. Please complete sending your message on WhatsApp so that we can assist you\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("NMN Coffee")).toBeInTheDocument();
    expect(screen.getByText(/\+254 712 345 678/)).toBeInTheDocument();

    const reopen = screen.getByRole("link", { name: /reopen whatsapp/i });
    expect(reopen.getAttribute("href")).toContain(
      "https://wa.me/254712345678?text=",
    );
    expect(decodeURIComponent(reopen.getAttribute("href") ?? "")).toContain("NMN Coffee");
    expect(decodeURIComponent(reopen.getAttribute("href") ?? "")).toContain("Dr Kim's Shop");
    expect(reopen.getAttribute("target")).toBe("_blank");
    expect(reopen.getAttribute("rel")).toBe("noopener noreferrer");

    expect(
      screen.getByRole("link", { name: /continue browsing/i }).getAttribute("href"),
    ).toBe("/store/dr_kim");
  });

  it("is public and still renders when opened without store context", () => {
    renderAt("/store/contact-success");

    expect(
      screen.getByText(/Your WhatsApp enquiry has been initiated/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /reopen whatsapp/i })).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /continue browsing/i }).getAttribute("href"),
    ).toBe("/shop");
    // A direct visit is not an order attempt: no conversion may be emitted.
    expect(window.dataLayer ?? []).toHaveLength(0);
  });

  it("never claims the message was sent", () => {
    storeState.data = STORE;

    renderAt("/store/contact-success?store=dr_kim&product=p1");

    expect(screen.getByText(/not that a message was sent/i)).toBeInTheDocument();
    expect(screen.getByText(/WhatsApp opens in a separate tab/i)).toBeInTheDocument();
    expect(screen.getAllByText("Send").length).toBeGreaterThan(0);
    expect(screen.queryByText(/your message (has been|was) sent/i)).not.toBeInTheDocument();
  });
});
