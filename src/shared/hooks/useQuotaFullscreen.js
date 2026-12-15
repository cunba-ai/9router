"\"use client\"";

import { useCallback, useEffect, useState } from "react";

// Quota tracker "wide" mode: the page (ProviderLimits) asks for browser
// fullscreen and hides the desktop sidebar. Hiding the sidebar needs no
// browser permission, so the mode still works where the Fullscreen API is
// refused (embedded browsers, a permission policy, a user who declined);
// the browser fullscreen is simply the extra that is granted when it can be.
export const QUOTA_FULLSCREEN_EVENT = "quota-fullscreen-change";

// Whether the page itself asked for the mode. Module-level so the layout and
// the hook see the same answer between events.
let requestedActive = false;
export function requestedQuotaFullscreen() {
  return requestedActive;
}

// Single decision for "is the page in wide mode right now". A fullscreen
// element always wins: once the browser is fullscreen the page is in the mode
// whatever was requested. When the browser is NOT fullscreen, the page's own
// request decides. Every real browser exit (Esc, F11, the browser's own
// control) goes through exitQuotaFullscreen below, which clears the request,
// so a stale request can never keep the sidebar hidden.
export function fullscreenActiveAfterEvent(requested, hasFullscreenElement) {
  if (hasFullscreenElement === true) return true;
  return requested === true;
}

// SSR-safe read of the current mode: browser fullscreen, else the page's request.
export function readFullscreenActive() {
  if (typeof document === "undefined") return false;
  return fullscreenActiveAfterEvent(requestedActive, document.fullscreenElement != null);
}

function publish() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(QUOTA_FULLSCREEN_EVENT, { detail: { active: readFullscreenActive() } }));
}

// Leave the mode: clear the request first so a concurrent fullscreenchange
// already sees the right answer, then exit browser fullscreen if it is on.
export function exitQuotaFullscreen() {
  requestedActive = false;
  publish();
  if (typeof document !== "undefined" && document.fullscreenElement != null) {
    document.exitFullscreen().catch(() => {});
  }
}

// Enter the mode: record the request, tell the layout, and ask the browser
// for fullscreen on top. A refused request leaves the wide mode in place.
export function enterQuotaFullscreen() {
  requestedActive = true;
  publish();
  if (typeof document === "undefined") return;
  document.documentElement.requestFullscreen().catch(() => {});
}

// Subscribe to every change of the wide mode. Owns the one rule about the
// browser's own fullscreen exits (Esc, F11, another document took it): they
// end the page request, so the sidebar always comes back. Returns unsubscribe.
export function subscribeQuotaFullscreen(onChange) {
  let wasFullscreen = typeof document !== "undefined" && document.fullscreenElement != null;
  const onFullscreenChange = () => {
    const isFullscreen = document.fullscreenElement != null;
    if (wasFullscreen && !isFullscreen) requestedActive = false;
    wasFullscreen = isFullscreen;
    onChange();
  };
  const onPageEvent = () => onChange();
  document.addEventListener("fullscreenchange", onFullscreenChange);
  window.addEventListener(QUOTA_FULLSCREEN_EVENT, onPageEvent);
  return () => {
    document.removeEventListener("fullscreenchange", onFullscreenChange);
    window.removeEventListener(QUOTA_FULLSCREEN_EVENT, onPageEvent);
  };
}

/**
 * Tracks the wide mode for the quota tracker page.
 * @returns {{ active: boolean, toggle: () => void, supported: boolean }}
 */
export function useQuotaFullscreen() {
  const [active, setActive] = useState(readFullscreenActive);

  useEffect(() => subscribeQuotaFullscreen(() => setActive(readFullscreenActive())), []);

  const toggle = useCallback(() => {
    if (readFullscreenActive()) exitQuotaFullscreen();
    else enterQuotaFullscreen();
  }, []);

  const supported = typeof document !== "undefined";
  return { active, toggle, supported };
}
