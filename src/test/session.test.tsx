import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { SessionProvider, useSession } from "@/auth/session";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const SIGNED_IN = { authenticated: true, csrf_token: "a", language: "mk", user: { id: 1, username: "ana" }, mfa: { pending: false },
  session: { idle_timeout: 0, idle_warning: 0, keepalive_interval: 0 }, access: { codes: [] } };
const SIGNED_OUT = { authenticated: false, csrf_token: "b", language: "mk", session: { idle_timeout: 0, idle_warning: 0, keepalive_interval: 0 } };

function Who() {
  const { session, logout, setLanguage } = useSession();
  return (
    <div>
      <p>{session ? (session.authenticated ? "signed in" : "signed out") : "loading"}</p>
      <button type="button" onClick={() => void logout()}>out</button>
      <button type="button" onClick={() => void setLanguage("en")}>en</button>
    </div>
  );
}

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["other"], 1);
  render(<QueryClientProvider client={qc}><SessionProvider><Who /></SessionProvider></QueryClientProvider>);
  return qc;
}

afterEach(() => vi.restoreAllMocks());

describe("session", () => {
  it("signing out shows the signed-out state at once and forgets the rest of the cache", async () => {
    let signedIn = true;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/logout/") && init?.method === "POST") { signedIn = false; return json({ ok: true, redirect: null, csrf_token: "b" }); }
      return json(signedIn ? SIGNED_IN : SIGNED_OUT);
    });
    const qc = wrap();
    expect(await screen.findByText("signed in")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "out" }));
    expect(await screen.findByText("signed out")).toBeInTheDocument();
    expect(qc.getQueryData(["other"])).toBeUndefined();
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith("/auth/logout/") && i?.method === "POST")).toBe(true);
  });

  it("tells the server the language chosen while signed out, so it does not switch back", async () => {
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, reload } as Location);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/auth/language/") ? json({ ok: true, language: "en" }) : json(SIGNED_OUT));
    wrap();
    expect(await screen.findByText("signed out")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "en" }));
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/auth/language/"));
    expect(call?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ language: "en" });
    expect(reload).toHaveBeenCalled();
  });
});
