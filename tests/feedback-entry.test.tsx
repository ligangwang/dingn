import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { FeedbackCover } from "../src/components/feedback-cover";
import { FeedbackTip } from "../src/components/feedback-tip";
import {
  feedbackKey,
  feedbackQuery,
  feedbackGame,
  feedbackSubject,
} from "../src/lib/feedback-game";
import { safeDestination } from "../src/lib/models";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
});

it("keeps feedback separate from the play link and preserves ordinary taps and scrolling", () => {
  vi.useFakeTimers();
  const launch = vi.fn();
  render(
    <FeedbackCover title="Dingn World" game={{ id: "world" }}>
      <button onClick={launch}>Play</button>
    </FeedbackCover>,
  );
  const play = screen.getByText("Play"),
    link = screen.getByRole("link", { name: "Feedback · Dingn World" });
  expect(play.contains(link)).toBe(false);
  expect(link.getAttribute("href")).toBe("/feedback/?game=world");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  const touch = {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: 20,
    clientY: 10,
  };
  fireEvent.pointerDown(play, touch);
  fireEvent.pointerUp(play, touch);
  fireEvent.click(play, { detail: 1 });
  expect(launch).toHaveBeenCalledTimes(1);
  fireEvent.pointerDown(play, touch);
  fireEvent.pointerMove(play, { ...touch, clientY: 80 });
  act(() => vi.advanceTimersByTime(630));
  expect(link.parentElement?.hasAttribute("data-held")).toBe(false);
  fireEvent.pointerDown(play, touch);
  act(() => vi.advanceTimersByTime(630));
  fireEvent.pointerUp(play, touch);
  fireEvent.click(play, { detail: 1 });
  expect(launch).toHaveBeenCalledTimes(1);
  expect(link.parentElement?.hasAttribute("data-held")).toBe(true);
  fireEvent.pointerDown(document.body, touch);
  expect(link.parentElement?.hasAttribute("data-held")).toBe(false);
});

it("only prompts once on an interactive login, with a dismiss button and no blocked navigation", () => {
  const { rerender } = render(<FeedbackTip uid="player" path="/" />);
  expect(screen.queryByRole("status")).toBeNull();
  sessionStorage.setItem(feedbackKey, "player");
  rerender(<FeedbackTip uid="player" path="/signin/" />);
  expect(screen.queryByRole("status")).toBeNull();
  rerender(<FeedbackTip uid="player" path="/play/dingndrive/" />);
  expect(screen.getByRole("status").textContent).toContain("press and hold");
  expect(sessionStorage.getItem(feedbackKey)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  sessionStorage.setItem(feedbackKey, "player");
  rerender(<FeedbackTip uid="player" path="/" />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(sessionStorage.getItem(feedbackKey)).toBeNull();
  vi.useFakeTimers();
  sessionStorage.setItem(feedbackKey, "another");
  rerender(<FeedbackTip uid="another" path="/zh/" />);
  expect(screen.getByRole("status")).toBeDefined();
  act(() => vi.advanceTimersByTime(8100));
  expect(screen.queryByRole("status")).toBeNull();
});

it("carries public release metadata without copying an invite, message or location", () => {
  const tag = "?game=world&city=sf&version=0.2.13";
  const report = feedbackGame(tag + "&person=5&x=72&text=private&meet=1");
  expect(feedbackQuery(report!)).toBe(tag);
  expect(feedbackSubject(report)).toBe(
    "[Dingn World · San Francisco · 0.2.13]",
  );
  expect(feedbackSubject(feedbackGame("?game=world&city=nyc"))).toBe(
    "[Dingn World · New York]",
  );
  expect(feedbackQuery({ id: "memory", city: "sf", version: "broken" })).toBe(
    "?game=memory",
  );
  expect(feedbackGame("?game=hack%0aname")).toBeNull();
  expect(safeDestination("/zh/feedback/" + tag + "&unused=user")).toBe(
    "/zh/feedback/" + tag,
  );
});

it("resumes a catalog game, drive location or shared challenge in the player's language", () => {
  const challenge =
    "/es/play/orbits/?c=Xq3v9TzK1bWm&r=1234567890&v=3.2.1&ref=itch";
  expect(safeDestination(challenge + "&email=pat%40example.com#extras")).toBe(
    challenge,
  );
  const trip = "/zh/play/dingndrive/?course=city&at=407&light=sunset&fog=1";
  expect(safeDestination(trip + "&user=1")).toBe(trip);
  expect(
    safeDestination("/play/orbits/?course=city&ref=%2F%2Fexample.com&r=0&c=no"),
  ).toBe("/play/orbits/");
  for (const address of [
    "//site.example/play/memory/",
    "/zh//site.example",
    "/play/../bad/",
    "/play/g%2Fhh/",
    "/play/games\\x",
    "https://example.com/feedback/",
    "/feedback/next/",
  ]) {
    expect(safeDestination(address, "es")).toBe("/es/");
  }
});
