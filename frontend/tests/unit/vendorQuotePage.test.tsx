/** The vendor's no-account quote page (/?quote=<secret>): shows the item, sends a price or "can't quote". */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const answer = vi.fn().mockResolvedValue(null);
let info: unknown;
vi.mock("convex/react", () => ({ useQuery: () => info, useMutation: () => answer }));
import VendorQuotePage from "../../src/pages/VendorQuotePage";

const page = (over: object = {}) => ({
  lab: "Example Lab", vendor: "Example Vendor", status: "sent", closed: false,
  item: { name: "Pipette tips", catalog: "T-200", size: "", quantity: 4, unit: "boxes", cas: "" },
  answer: { unit_price: null, lead_time_days: null, quote_number: null, valid_until: null, note: null },
  ...over,
});

afterEach(() => { cleanup(); answer.mockClear(); });

describe("VendorQuotePage", () => {
  it("shows the item and sends the vendor's price, lead time and quote number", async () => {
    info = page();
    render(<VendorQuotePage link="abc" />);
    expect(screen.getByText("Pipette tips")).toBeTruthy();
    expect(screen.getByText("4 boxes")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Price per unit (USD)"), { target: { value: "12.5" } });
    fireEvent.change(screen.getByLabelText("Lead time (days)"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Quote number"), { target: { value: "Q-9" } });
    fireEvent.click(screen.getByRole("button", { name: "Send quote" }));
    await waitFor(() => expect(answer).toHaveBeenCalledWith({ link: "abc", unit_price: 12.5, lead_time_days: 3, quote_number: "Q-9", valid_until: undefined, note: undefined }));
    expect(await screen.findByText(/Example Lab has your quote/)).toBeTruthy();
  });

  it("lets the vendor say they can't quote it", async () => {
    info = page();
    render(<VendorQuotePage link="abc" />);
    fireEvent.click(screen.getByRole("button", { name: "We can't quote this" }));
    await waitFor(() => expect(answer).toHaveBeenCalledWith({ link: "abc", decline: true, note: undefined }));
  });

  it("fills in the quote sent before, and stops once the lab has ordered", () => {
    info = page({ status: "answered", answer: { unit_price: 9, lead_time_days: 2, quote_number: "Q-1", valid_until: null, note: null } });
    const { unmount } = render(<VendorQuotePage link="abc" />);
    expect((screen.getByLabelText("Price per unit (USD)") as HTMLInputElement).value).toBe("9");
    expect(screen.getByText(/You already sent a quote/)).toBeTruthy();
    unmount();
    info = page({ closed: true });
    render(<VendorQuotePage link="abc" />);
    expect(screen.queryByRole("button", { name: "Send quote" })).toBeNull();
    expect(screen.getByText(/already ordered or closed/)).toBeTruthy();
  });

  it("explains a wrong or old link", () => {
    info = null;
    render(<VendorQuotePage link="abc" />);
    expect(screen.getByText("This quote link does not work")).toBeTruthy();
  });
});
