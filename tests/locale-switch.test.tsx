import React from "react";
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  LanguageSwitcher,
  LocaleProvider,
  Text,
} from "../src/components/locale";
import es from "../locales/es.json";
import ar from "../locales/ar.json";
import ur from "../locales/ur-PK.json";

// The router's view of the address, which catches up after a switch.
const nav = vi.hoisted(() => ({ path: "/es/casual/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  history.replaceState({}, "", "/");
});

test.each([ar, ur])(
  "switching into $lang applies RTL until switching back",
  async (pack) => {
    nav.path = "/casual/";
    history.replaceState({}, "", "/casual/?sort=new#games");
    render(
      <LocaleProvider>
        <LanguageSwitcher />
        <Text>Sign in</Text>
      </LocaleProvider>,
    );

    const user = userEvent.setup();
    const switcher = screen.getByRole("combobox", { name: "Language" });
    await user.selectOptions(switcher, pack.lang);
    await waitFor(() => expect(document.documentElement.dir).toBe("rtl"));
    expect(document.documentElement.lang).toBe(pack.lang);
    expect(screen.getByRole("combobox", { name: pack.strings.Language })).toBe(
      switcher,
    );
    expect(screen.getByText(pack.strings["Sign in"])).toBeTruthy();
    expect(location.pathname + location.search + location.hash).toBe(
      pack.path + "/casual/?sort=new#games",
    );

    await user.selectOptions(switcher, "en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(location.pathname).toBe("/casual/");
  },
);

test("switching away from a language page holds once the router catches up", async () => {
  nav.path = "/es/casual/";
  history.replaceState({}, "", "/es/casual/");
  // A new element each time, so React renders the provider again.
  const page = () => (
    <LocaleProvider locale="es" strings={es.strings}>
      <LanguageSwitcher />
      <Text>Sign in</Text>
    </LocaleProvider>
  );
  const { rerender } = render(page());
  expect(screen.getByText(es.strings["Sign in"])).toBeTruthy();
  await userEvent.setup().selectOptions(screen.getByRole("combobox"), "en");
  expect(location.pathname).toBe("/casual/");
  expect(screen.getByText("Sign in")).toBeTruthy();
  // The router now reports the new address: still English.
  nav.path = "/casual/";
  rerender(page());
  expect(screen.getByText("Sign in")).toBeTruthy();
  expect(document.documentElement.lang).toBe("en");
});
