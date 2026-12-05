/**
 * THE PRODUCT PAGE IS A CATALOGUE, NOT A CHECKOUT.
 *
 * Ordering belongs to the distributor's online mini store. The shared product
 * page must never offer a WhatsApp order button (it used to pick whichever
 * seller had the most views), and a product opened from a mini store should
 * send the visitor back to that store to order.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const responses: Record<string, any> = {};
let currentSearch = "";
const navigateSpy = vi.fn();

vi.mock("react-router", () => ({
  useParams: () => ({ id: "p1" }),
  useNavigate: () => navigateSpy,
  useSearchParams: () => [new URLSearchParams(currentSearch)],
}));

// The generated `api.*` references carry their name on a well-known symbol, so
// the stub can answer per query instead of relying on call order.
vi.mock("@/hooks/useStableQuery", () => ({
  useStableQuery: (ref: any, args: unknown) => {
    if (args === "skip") return { data: undefined, error: undefined };
    const name = ref?.[Symbol.for("functionName")] as string | undefined;
    return { data: name ? responses[name] : undefined, error: undefined };
  },
}));

import ProductDetail from "../pages/ProductDetail";

const PRODUCT = {
  _id: "p1",
  name: "GymEffect Tablets",
  description: "Support for lean muscle and recovery.",
  category: "Sport Fit",
  benefits: ["Lean muscle support"],
  usage: "As directed",
  keyIngredients: ["Whey"],
  frequentlyAskedQuestions: [],
  price: "KES 3,500",
};

describe("product catalogue page", () => {
  afterEach(() => {
    cleanup();
    currentSearch = "";
    navigateSpy.mockReset();
    for (const key of Object.keys(responses)) delete responses[key];
  });

  it("does not offer an order button anywhere on the catalogue page", () => {
    responses["products:get"] = PRODUCT;
    responses["products:list"] = [];

    render(<ProductDetail />);

    expect(screen.getByRole("heading", { name: "GymEffect Tablets" })).toBeInTheDocument();
    expect(screen.getByText(/ordering happens inside the distributor's online mini store/i)).toBeInTheDocument();

    const orderLinks = screen
      .queryAllByRole("link")
      .filter((a) => /order|chat|whatsapp/i.test(a.textContent ?? ""));
    expect(orderLinks).toHaveLength(0);
    expect(screen.queryByText(/order from/i)).toBeNull();
  });

  it("sends a product opened from a mini store back to that store", () => {
    currentSearch = "?store=dr_kim";
    responses["products:get"] = PRODUCT;
    responses["products:list"] = [];

    render(<ProductDetail />);

    const storeButton = screen.getByRole("button", { name: /visit the online store/i });

    fireEvent.click(storeButton);
    expect(navigateSpy).toHaveBeenCalledWith("/store/dr_kim");
  });

  it("sends an unaffiliated catalogue visitor to the store directory", () => {
    responses["products:get"] = PRODUCT;
    responses["products:list"] = [];

    render(<ProductDetail />);

    fireEvent.click(screen.getByRole("button", { name: /browse distributor stores/i }));
    expect(navigateSpy).toHaveBeenCalledWith("/shops");
  });
});
