import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Feedback } from "../src/components/feedback";
const mocks = vi.hoisted(() => ({
  submitFeedback: vi.fn(),
  login: vi.fn(),
  user: { uid: "user1" } as { uid: string } | null,
}));
vi.mock("../src/lib/feedback", () => mocks);
vi.mock("../src/components/session", () => ({
  useSession: () => ({ user: mocks.user, ready: true, login: mocks.login }),
}));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user = { uid: "user1" };
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  sessionStorage.clear();
});
it("waits for the saved submission before confirming and blocks duplicate clicks", async () => {
  let resolve!: () => void;
  mocks.submitFeedback.mockImplementation(
    () =>
      new Promise<void>((r) => {
        resolve = r;
      }),
  );
  render(<Feedback />);
  const user = userEvent.setup();
  await user.type(
    screen.getByLabelText("Your feedback"),
    "Please add daily challenges.",
  );
  await user.dblClick(screen.getByRole("button", { name: "Submit feedback" }));
  expect(mocks.submitFeedback).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("status")).toBeNull();
  resolve();
  expect((await screen.findByRole("status")).textContent).toContain("saved");
});
it("retains the draft on a failed save so it can be retried", async () => {
  mocks.submitFeedback.mockRejectedValue(new Error("unavailable"));
  render(<Feedback />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Your feedback"), "My suggestion");
  await user.click(screen.getByRole("button", { name: "Submit feedback" }));
  await screen.findByRole("alert");
  expect(
    (screen.getByLabelText("Your feedback") as HTMLTextAreaElement).value,
  ).toBe("My suggestion");
  expect(screen.queryByRole("status")).toBeNull();
});
it("requires sign-in and preserves a draft when sign-in is cancelled", async () => {
  mocks.user = null;
  mocks.login.mockRejectedValue({ code: "auth/popup-closed-by-user" });
  render(<Feedback />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Your feedback"), "A draft");
  await user.click(
    screen.getByRole("button", { name: "Continue with Google" }),
  );
  await screen.findByRole("alert");
  expect(mocks.submitFeedback).not.toHaveBeenCalled();
  expect(
    (screen.getByLabelText("Your feedback") as HTMLTextAreaElement).value,
  ).toBe("A draft");
});
it("restores an email draft only to the selected game and sends only on explicit submit", async () => {
  const destination = "/feedback/?game=world&city=nyc&version=0.2.0";
  window.history.replaceState(null, "", destination + "&person=9&chat=private");
  mocks.user = null;
  const first = render(<Feedback />);
  const user = userEvent.setup();
  const subject = "[Dingn World · New York · 0.2.0]";
  expect(screen.getByText(subject)).toBeDefined();
  const draft = screen.getByLabelText("Your feedback") as HTMLTextAreaElement;
  expect(draft.maxLength + subject.length + 1).toBe(5000);
  await user.type(draft, "More cabs at night");
  const link = screen.getByRole("link", {
    name: "Sign in with email",
  }) as HTMLAnchorElement;
  expect(new URL(link.href).searchParams.get("next")).toEqual(destination);
  link.addEventListener("click", (e) => e.preventDefault());
  await user.click(link);
  first.unmount();
  mocks.user = { uid: "player1" };
  window.history.replaceState(null, "", destination);
  render(<Feedback />);
  expect(
    (screen.getByLabelText("Your feedback") as HTMLTextAreaElement).value,
  ).toBe("More cabs at night");
  expect(sessionStorage.getItem("dingn.feedback.draft")).toBeNull();
  expect(mocks.submitFeedback).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Submit feedback" }));
  expect(mocks.submitFeedback).toHaveBeenCalledTimes(1);
  expect(mocks.submitFeedback).toHaveBeenCalledWith(
    "player1",
    subject + "\nMore cabs at night",
  );
});
it("discards an expired or unrelated email draft", () => {
  window.history.replaceState(null, "", "/feedback/?game=memory");
  for (const [forGame, time] of [
    ["[world]", Date.now()],
    ["[memory]", Date.now() - 16 * 60 * 1000],
  ]) {
    sessionStorage.setItem(
      "dingn.feedback.draft",
      JSON.stringify({ forGame, time, draft: "Another game" }),
    );
    const panel = render(<Feedback />);
    expect(
      (screen.getByLabelText("Your feedback") as HTMLTextAreaElement).value,
    ).toBe("");
    panel.unmount();
  }
});
