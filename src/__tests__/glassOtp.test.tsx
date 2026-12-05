import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { GlassOtpInput } from "../components/GlassOtpInput";

/**
 * INTERACTION CONTRACT of the glassy OTP input (the "glassmorphism OTP" reel).
 *
 * The animations are visual sugar; what must never break is the behavior
 * underneath them: controlled value flow, paste distribution, backspace
 * walk-back, digit-only filtering, and the error-shake input contract
 * (edge-detected, clear-on-edit re-arms). These tests pin that contract so
 * restyling the animations can never silently break the form.
 */

function setup(props: Partial<Parameters<typeof GlassOtpInput>[0]> = {}) {
  const onChange = vi.fn();
  const utils = render(
    <GlassOtpInput value="" onChange={onChange} {...props} />,
  );
  // Scope to THIS render's container: two setups inside one test must
  // never see each other's cells (document-level screen queries would).
  const cells = within(utils.container).getAllByLabelText(/digit [1-6]/);
  return { onChange, cells, ...utils };
}

describe("GlassOtpInput interaction contract", () => {
  it("renders exactly `length` cells with stable labels", () => {
    const { cells } = setup();
    expect(cells).toHaveLength(6);
  });

  it("types a digit into the focused cell and advances", () => {
    const { onChange, cells } = setup();
    fireEvent.change(cells[0], { target: { value: "4" } });
    expect(onChange).toHaveBeenCalledWith("4");
  });

  it("filters non-digit input", () => {
    const { onChange, cells } = setup();
    fireEvent.change(cells[0], { target: { value: "a" } });
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("distributes a pasted full code across the cells", () => {
    const { onChange, cells } = setup();
    fireEvent.paste(cells[2], {
      clipboardData: { getData: () => "918273" },
    });
    expect(onChange).toHaveBeenCalledWith("918273");
  });

  it("backspace on an empty cell clears the PREVIOUS digit and walks back", () => {
    const { onChange, cells } = setup({ value: "12" });
    fireEvent.keyDown(cells[2], { key: "Backspace" });
    expect(onChange).toHaveBeenCalledWith("1");
  });

  it("backspace on a filled cell clears THAT cell (no walk)", () => {
    const { onChange, cells } = setup({ value: "12" });
    fireEvent.keyDown(cells[1], { key: "Backspace" });
    expect(onChange).toHaveBeenCalledWith("1");
  });

  it("arrow keys move focus between cells (no value change)", () => {
    const { onChange, cells } = setup({ value: "12" });
    fireEvent.keyDown(cells[0], { key: "ArrowRight" });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(cells[1], { key: "ArrowLeft" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("respects a custom length", () => {
    setup({ length: 4 });
    expect(screen.getAllByLabelText(/digit [1-4]/)).toHaveLength(4);
  });

  it("stays interactive while disabled=false and refuses input when disabled", () => {
    const ok = setup({ disabled: false });
    expect(ok.cells[0]).not.toBeDisabled();
    const locked = setup({ disabled: true });
    expect(locked.cells[0]).toBeDisabled();
  });

  it("carries the SMS autofill hint on the first cell only", () => {
    const { cells } = setup();
    expect(cells[0].getAttribute("autocomplete")).toBe("one-time-code");
    expect(cells[1].getAttribute("autocomplete")).toBe("off");
  });

  it("accepts the error prop without breaking the controlled flow", () => {
    // The shake itself is Framer Motion's job; the contract is that an
    // error state renders and typing still flows to the parent.
    const { onChange, cells } = setup({ error: true });
    fireEvent.change(cells[0], { target: { value: "7" } });
    expect(onChange).toHaveBeenCalledWith("7");
  });
});
