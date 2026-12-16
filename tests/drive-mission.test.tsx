import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AdminFunnel } from "../src/components/admin-funnel";
import { trackDrivePlay } from "../src/lib/funnel";
import { consentKey } from "../src/lib/analytics";

const mocks = vi.hoisted(() => ({
  session: { user: { uid: "admin" }, ready: true, isAdmin: true },
  getFunnel: vi.fn(),
}));
vi.mock("../src/components/session", () => ({
  useSession: () => mocks.session,
}));
vi.mock("../src/lib/admin-games", () => ({ getFunnel: mocks.getFunnel }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});
it("respects opt-out and the mission window", () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetch);
  const day = new Date("2026-12-17");
  localStorage.setItem(consentKey, "denied");
  trackDrivePlay(day);
  localStorage.removeItem(consentKey);
  trackDrivePlay(new Date("2027-01-15"));
  expect(fetch).not.toHaveBeenCalled();
  trackDrivePlay(day);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe("/api/drive/played");
});
it("shows only acquired drivers in the mission progress bar", async () => {
  mocks.getFunnel.mockResolvedValue({
    sources: {},
    games: {},
    drive: {
      observed: true,
      from: "2026-12-16",
      through: "2027-01-14",
      goal: 100,
      acquired: 3,
      registered: 11,
      returned: 1,
      daily: {},
      sources: { friends_bridge01: 2 },
    },
  });
  render(<AdminFunnel />);
  expect(
    ((await screen.findByRole("progressbar")) as HTMLProgressElement).value,
  ).toBe(3);
  expect(screen.getByText("97")).toBeTruthy();
  expect(screen.getByText(/friends_bridge01/)).toBeTruthy();
});
