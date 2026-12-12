/** Company-name box on Add Supplier: suggests directory vendors as you type and hands back the picked entry. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import VendorNameInput from "../../src/components/VendorNameInput";

function Harness({ onPick }: { onPick: (e: { website: string; category: string }) => void }) {
  const [v, setV] = useState("");
  return <VendorNameInput value={v} onChange={setV} onPick={onPick} />;
}
afterEach(cleanup);

describe("VendorNameInput", () => {
  it("lists vendors on focus and narrows them as you type", () => {
    render(<Harness onPick={() => {}} />);
    const box = screen.getByRole("combobox");
    fireEvent.focus(box);
    expect(screen.getAllByRole("option").length).toBe(8);
    fireEvent.change(box, { target: { value: "sigma" } });
    expect(screen.getAllByRole("option")[0].textContent).toContain("Sigma-Aldrich");
  });

  it("picking one fills the name and hands back its website and category", () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const box = screen.getByRole("combobox") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "sigma" } });
    fireEvent.mouseDown(screen.getAllByRole("option")[0]);
    expect(box.value).toBe("Sigma-Aldrich (Merck)");
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ website: "https://www.sigmaaldrich.com", category: "Chemicals & Reagents" }));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("works from the keyboard and still takes a name that isn't listed", () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const box = screen.getByRole("combobox") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "thermo" } });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toMatch(/Thermo/);
    expect(onPick).toHaveBeenCalledTimes(1);
    fireEvent.change(box, { target: { value: "Local Glass Shop" } });
    expect(box.value).toBe("Local Glass Shop");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
