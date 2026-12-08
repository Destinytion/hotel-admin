"use client";

import { useEffect, useEffectEvent } from "react";

/*
  On a phone, Back closes whatever is open over the page (a sheet, a menu, a
  full-screen panel) instead of leaving the page.

  Opening one adds an entry to the browser's history for the same address;
  Back takes that entry off and the thing closes. Closing it by hand (Done,
  the cross, a tap outside) takes the entry off too, so Back is never left
  with a press that does nothing.

  Next.js keeps its own notes in each history entry and copies them into
  entries added this way, so going back over one does not reload the page.
*/

/** Phones are narrower than this; from here up nothing here applies. */
export const PHONE = "(max-width: 767.98px)";

type Owner = { id: number; close: () => void };

/** What is open and owns the history entry, if anything. */
let active: Owner | null = null;
/** A step back of ours is on its way; the browser tells us when it lands. */
let unwinding = false;
/** Something asked to open while that step was on its way: it waits for it to land. */
let queued: { close: () => void; take: () => void } | null = null;
let listening = false;
let lastId = 0;

function landed() {
  unwinding = false;
  const next = queued;
  queued = null;
  next?.take();
}

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("popstate", () => {
    // Our own step back, after a close by hand: nothing to close.
    if (unwinding) return landed();
    // Back was pressed: close what is open.
    const was = active;
    active = null;
    was?.close();
  });
}

function claim(close: () => void) {
  listen();
  const take = () => {
    // Something opened over what was already open: it takes over the same entry.
    if (active) {
      active = { id: active.id, close };
      return;
    }
    const id = ++lastId;
    window.history.pushState({ backCloses: id }, "");
    active = { id, close };
  };
  if (unwinding) queued = { close, take };
  else take();
}

function release(close: () => void) {
  if (queued?.close === close) queued = null;
  if (active?.close !== close) return;
  const { id } = active;
  active = null;
  // Only while still on the entry it added. After a move to another screen that entry is behind us, and a step back would undo the move.
  if (window.history.state?.backCloses !== id) return;
  unwinding = true;
  window.history.back();
  // The browser always reports the step; this is only so a missed report cannot leave things waiting.
  window.setTimeout(() => {
    if (unwinding) landed();
  }, 1000);
}

/**
 * For a link inside a menu that is open: the menu lets go of its history entry
 * without stepping back, and the link (given `replace`) puts the new screen in
 * its place. Back from the new screen then goes to the screen the menu was on.
 */
export function leaveByLink() {
  active = null;
  queued = null;
}

/** While `open` on a phone, Back calls `close` instead of leaving the page. */
export function useBackCloses(open: boolean, close: () => void, query = PHONE) {
  const onBack = useEffectEvent(close);
  useEffect(() => {
    if (!open || !window.matchMedia(query).matches) return;
    const mine = () => onBack();
    claim(mine);
    return () => release(mine);
  }, [open, query]);
}
