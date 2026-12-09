import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "@/api/client";

const session = vi.hoisted(() => ({
  value: {
    session: null as null | Record<string, unknown>,
    login: vi.fn(),
    verifyMfa: vi.fn(),
    logout: vi.fn(async () => undefined),
    setLanguage: vi.fn(async () => undefined),
  },
}));
vi.mock("@/auth/session", () => ({ useSession: () => session.value }));

import { Login } from "@/screens/Login";

afterEach(() => {
  session.value.session = null;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("Login", () => {
  it("greets by the hour, with today's date and the time, and turns with the clock", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 9, 17, 59, 30) });
    try {
      render(<Login />);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Добар ден");
      expect(screen.queryByText("Најава")).not.toBeInTheDocument();
      expect(screen.getByText("среда, 9 декември 2026")).toBeInTheDocument();
      expect(screen.getByText((_, el) => el?.tagName === "TIME" && el.textContent === "17:59")).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(31_000); });
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Добра вечер");
      expect(screen.getByText((_, el) => el?.tagName === "TIME" && el.textContent === "18:00")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers an empty form at the field that needs it", async () => {
    render(<Login />);
    await userEvent.click(screen.getByRole("button", { name: "Најави се" }));
    const username = screen.getByLabelText("Корисничко име");
    expect(username).toHaveAttribute("aria-invalid", "true");
    expect(username).toHaveFocus();
    expect(screen.getByText("Внесете корисничко име.")).toBeInTheDocument();

    await userEvent.type(username, "ana");
    expect(screen.queryByText("Внесете корисничко име.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Најави се" }));
    expect(screen.getByLabelText("Лозинка")).toHaveFocus();
    expect(screen.getByText("Внесете лозинка.")).toBeInTheDocument();
    expect(session.value.login).not.toHaveBeenCalled();
  });

  it("keeps the username after a wrong password and readies the password again", async () => {
    session.value.login.mockRejectedValueOnce(new ApiError(400, { detail: "Погрешно корисничко име или лозинка." }));
    render(<Login />);
    await userEvent.type(screen.getByLabelText("Корисничко име"), " ana ");
    await userEvent.type(screen.getByLabelText("Лозинка"), "wrong{Enter}");
    expect(session.value.login).toHaveBeenCalledWith("ana", "wrong", false);
    expect(await screen.findByRole("alert")).toHaveTextContent("Погрешно корисничко име или лозинка.");
    expect(screen.getByLabelText("Корисничко име")).toHaveValue("ana");
    expect(screen.getByLabelText("Лозинка")).toHaveFocus();
  });

  it("shows and hides the password, and warns when Caps Lock is on", async () => {
    render(<Login />);
    const password = screen.getByLabelText("Лозинка");
    await userEvent.click(screen.getByRole("button", { name: "Прикажи лозинка" }));
    expect(password).toHaveAttribute("type", "text");
    // happy-dom knows no Caps Lock: the browser's answer is stubbed
    let caps = true;
    vi.spyOn(KeyboardEvent.prototype, "getModifierState").mockImplementation((key) => key === "CapsLock" && caps);
    fireEvent.keyDown(password, { key: "A" });
    expect(screen.getByText("Caps Lock е вклучен.")).toBeInTheDocument();
    expect(password.getAttribute("aria-describedby")).toContain("caps-lock");
    caps = false;
    fireEvent.keyUp(password, { key: "CapsLock" });
    expect(screen.queryByText("Caps Lock е вклучен.")).not.toBeInTheDocument();
  });

  it("sends the two-step code on its sixth digit, pasted with spaces", async () => {
    session.value.session = { authenticated: true, mfa: { pending: true } };
    session.value.verifyMfa.mockResolvedValueOnce({});
    render(<Login />);
    expect(screen.getByText("Чекор 2 од 2")).toBeInTheDocument();
    const code = screen.getByLabelText("Код");
    await userEvent.click(code);
    await userEvent.paste("123 456");
    await waitFor(() => expect(session.value.verifyMfa).toHaveBeenCalledWith("123456"));
    expect(session.value.verifyMfa).toHaveBeenCalledTimes(1);
  });

  it("shows the code digit by digit in six boxes and clears them after a wrong code", async () => {
    session.value.session = { authenticated: true, mfa: { pending: true } };
    session.value.verifyMfa.mockRejectedValueOnce(new ApiError(400, { detail: "Погрешен код." }));
    const { container } = render(<Login />);
    const code = screen.getByLabelText("Код");
    await userEvent.type(code, "12a3");
    const boxes = () => [...container.querySelectorAll(".ea-otp-box")].map((b) => b.textContent);
    expect(boxes()).toEqual(["1", "2", "3", "", "", ""]);
    await userEvent.type(code, "456");
    expect(await screen.findByRole("alert")).toHaveTextContent("Погрешен код.");
    expect(boxes()).toEqual(["", "", "", "", "", ""]);
    expect(code).toHaveFocus();
  });

  it("waits for a connection instead of sending while offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(<Login />);
    expect(screen.getByText("Нема интернет врска")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Корисничко име"), "ana");
    await userEvent.type(screen.getByLabelText("Лозинка"), "secret{Enter}");
    expect(session.value.login).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(screen.queryByText("Нема интернет врска")).not.toBeInTheDocument();
  });
});
