// Quota tracker wide mode: the page (ProviderLimits) requests the mode, hides
// the sidebar, and browser fullscreen is only the bonus on top. The pure
// decision logic and the module-level page request are exercised directly in
// the node environment (no DOM); the React components are asserted at the
// source level, in the style of gateway-keys-card.test.js.
// subscribeQuotaFullscreen needs a document/window, so those cases install
// minimal spies with vi.stubGlobal.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import {
  QUOTA_FULLSCREEN_EVENT,
  enterQuotaFullscreen,
  exitQuotaFullscreen,
  fullscreenActiveAfterEvent,
  readFullscreenActive,
  requestedQuotaFullscreen,
  subscribeQuotaFullscreen,
} from "@/shared/hooks/useQuotaFullscreen";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf-8");
const hookSource = read("../../src/shared/hooks/useQuotaFullscreen.js");
const indexSource = read(
  "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/index.js"
);
const layoutSource = read("../../src/shared/components/layouts/DashboardLayout.js");

const LOCALES = [
  "ar", "bn", "cs", "da", "de", "el", "es", "fa", "fi", "fr", "he", "hi", "hu",
  "id", "it", "ja", "km", "ko", "nl", "no", "pl", "pt-BR", "pt-PT", "ro", "ru",
  "sv", "th", "tl", "tr", "uk", "ur", "vi", "zh-CN", "zh-TW",
];

// Minimal DOM stand-in: add/removeEventListener spies that record (and can
// fire) the registered handlers, plus a mutable fullscreenElement. Enough for
// subscribeQuotaFullscreen and the publish() path of enter/exit.
function stubDom(initialFullscreenElement = null) {
  const docHandlers = [];
  const winHandlers = [];
  const documentStub = {
    fullscreenElement: initialFullscreenElement,
    documentElement: { requestFullscreen: vi.fn(() => Promise.resolve()) },
    exitFullscreen: vi.fn(() => Promise.resolve()),
    addEventListener: vi.fn((type, handler) => docHandlers.push([type, handler])),
    removeEventListener: vi.fn((type, handler) => {
      const index = docHandlers.findIndex(([t, h]) => t === type && h === handler);
      if (index !== -1) docHandlers.splice(index, 1);
    }),
    dispatchEvent: vi.fn(),
  };
  const windowStub = {
    addEventListener: vi.fn((type, handler) => winHandlers.push([type, handler])),
    removeEventListener: vi.fn((type, handler) => {
      const index = winHandlers.findIndex(([t, h]) => t === type && h === handler);
      if (index !== -1) winHandlers.splice(index, 1);
    }),
    dispatchEvent: vi.fn(),
  };
  vi.stubGlobal("document", documentStub);
  vi.stubGlobal("window", windowStub);
  return {
    documentStub,
    windowStub,
    fireDocumentEvent: (type) =>
      docHandlers.filter(([t]) => t === type).forEach(([, handler]) => handler()),
    fireWindowEvent: (type) =>
      winHandlers.filter(([t]) => t === type).forEach(([, handler]) => handler()),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  // Reset the module-level page request between cases; safe without a DOM.
  exitQuotaFullscreen();
});

describe("fullscreenActiveAfterEvent", () => {
  it("treats browser fullscreen as active, whatever the page requested", () => {
    expect(fullscreenActiveAfterEvent(true, true)).toBe(true);
    expect(fullscreenActiveAfterEvent(false, true)).toBe(true);
    expect(fullscreenActiveAfterEvent(undefined, true)).toBe(true);
  });

  it("falls back to the page request when the browser is not fullscreen", () => {
    // The browser refused fullscreen (embedded browser, permission policy, a
    // user who declined): the wide mode must survive on the request alone.
    expect(fullscreenActiveAfterEvent(true, false)).toBe(true);
    expect(fullscreenActiveAfterEvent(false, false)).toBe(false);
  });

  it("treats anything but strict true as not fullscreen", () => {
    expect(fullscreenActiveAfterEvent(false, undefined)).toBe(false);
    expect(fullscreenActiveAfterEvent(false, null)).toBe(false);
    expect(fullscreenActiveAfterEvent(false, false)).toBe(false);
    // Non-fullscreen means the page request decides, even for loose values.
    expect(fullscreenActiveAfterEvent(true, undefined)).toBe(true);
    expect(fullscreenActiveAfterEvent(true, null)).toBe(true);
  });
});

describe("page request state", () => {
  it("starts inactive", () => {
    exitQuotaFullscreen();
    expect(requestedQuotaFullscreen()).toBe(false);
    expect(readFullscreenActive()).toBe(false);
  });

  it("enterQuotaFullscreen records the request; without a DOM readFullscreenActive stays false", () => {
    exitQuotaFullscreen();
    enterQuotaFullscreen();
    expect(requestedQuotaFullscreen()).toBe(true);
    // No document in the node environment, which is exactly the SSR path the
    // guard must cover: readFullscreenActive refuses to report a mode it
    // cannot ground in a DOM, even though the request is set.
    expect(readFullscreenActive()).toBe(false);
  });

  it("with a DOM, the request alone keeps the mode on when the browser refused", () => {
    exitQuotaFullscreen();
    const { documentStub, windowStub } = stubDom(null);
    enterQuotaFullscreen();
    expect(requestedQuotaFullscreen()).toBe(true);
    // fullscreenElement is still null (request refused or unsupported), yet
    // the page request turns the mode on — the fallback rule.
    expect(readFullscreenActive()).toBe(true);
    expect(documentStub.documentElement.requestFullscreen).toHaveBeenCalledTimes(1);
    // publish() told the listeners with the DOM-grounded answer
    expect(windowStub.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(windowStub.dispatchEvent.mock.calls[0][0].detail.active).toBe(true);
  });

  it("exitQuotaFullscreen clears the request and leaves browser fullscreen", () => {
    exitQuotaFullscreen();
    const { documentStub } = stubDom({});
    enterQuotaFullscreen();
    exitQuotaFullscreen();
    expect(requestedQuotaFullscreen()).toBe(false);
    // A real exit clears fullscreenElement; simulate it before re-reading.
    documentStub.fullscreenElement = null;
    expect(readFullscreenActive()).toBe(false);
    expect(documentStub.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it("tolerates repeated enters", () => {
    exitQuotaFullscreen();
    expect(() => {
      enterQuotaFullscreen();
      enterQuotaFullscreen();
    }).not.toThrow();
    expect(requestedQuotaFullscreen()).toBe(true);
  });
});

describe("readFullscreenActive", () => {
  it("is false without a DOM (node test environment / SSR)", () => {
    exitQuotaFullscreen();
    expect(readFullscreenActive()).toBe(false);
  });

  it("re-reads document.fullscreenElement instead of a cached boolean", () => {
    expect(hookSource).toContain("document.fullscreenElement != null");
    expect(hookSource).toContain('if (typeof document === "undefined") return false;');
  });
});

describe("subscribeQuotaFullscreen", () => {
  it("registers fullscreenchange on document and the page event on window", () => {
    exitQuotaFullscreen();
    const { documentStub, windowStub } = stubDom(null);
    subscribeQuotaFullscreen(() => {});
    expect(documentStub.addEventListener).toHaveBeenCalledWith(
      "fullscreenchange",
      expect.any(Function)
    );
    expect(windowStub.addEventListener).toHaveBeenCalledWith(
      QUOTA_FULLSCREEN_EVENT,
      expect.any(Function)
    );
    expect(QUOTA_FULLSCREEN_EVENT).toBe("quota-fullscreen-change");
  });

  it("unsubscribe removes exactly the two listeners it added", () => {
    exitQuotaFullscreen();
    const { documentStub, windowStub } = stubDom(null);
    const unsubscribe = subscribeQuotaFullscreen(() => {});
    const [, addedDocHandler] = documentStub.addEventListener.mock.calls[0];
    const [, addedWinHandler] = windowStub.addEventListener.mock.calls[0];
    unsubscribe();
    expect(documentStub.removeEventListener).toHaveBeenCalledWith("fullscreenchange", addedDocHandler);
    expect(windowStub.removeEventListener).toHaveBeenCalledWith(QUOTA_FULLSCREEN_EVENT, addedWinHandler);
  });

  it("the browser's own exit (Esc/F11) ends the page request", () => {
    exitQuotaFullscreen();
    const dom = stubDom({}); // browser currently fullscreen
    const onChange = vi.fn();
    subscribeQuotaFullscreen(onChange);
    enterQuotaFullscreen();
    expect(requestedQuotaFullscreen()).toBe(true);
    dom.documentStub.fullscreenElement = null; // Esc pressed
    dom.fireDocumentEvent("fullscreenchange");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(requestedQuotaFullscreen()).toBe(false);
  });

  it("the browser entering fullscreen leaves the page request untouched", () => {
    exitQuotaFullscreen();
    const dom = stubDom(null);
    const onChange = vi.fn();
    subscribeQuotaFullscreen(onChange);
    enterQuotaFullscreen();
    expect(requestedQuotaFullscreen()).toBe(true);
    dom.documentStub.fullscreenElement = {}; // the browser granted fullscreen
    dom.fireDocumentEvent("fullscreenchange");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(requestedQuotaFullscreen()).toBe(true);
  });

  it("the page event reaches onChange", () => {
    exitQuotaFullscreen();
    const dom = stubDom(null);
    const onChange = vi.fn();
    subscribeQuotaFullscreen(onChange);
    dom.fireWindowEvent(QUOTA_FULLSCREEN_EVENT);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("useQuotaFullscreen hook wiring", () => {
  it("exports the event name and the request reader; the old dispatcher is gone", () => {
    expect(QUOTA_FULLSCREEN_EVENT).toBe("quota-fullscreen-change");
    expect(hookSource).toContain("export function requestedQuotaFullscreen()");
    expect(hookSource).not.toContain("requestQuotaFullscreen");
  });

  it("derives support from the document itself, not fullscreenEnabled", () => {
    // Hiding the sidebar needs no browser permission, so the mode works where
    // the Fullscreen API is refused.
    expect(hookSource).toContain('const supported = typeof document !== "undefined";');
    expect(hookSource).not.toContain("fullscreenEnabled");
  });

  it("toggle reads the live mode and never dispatches an extra event", () => {
    expect(hookSource).toContain("if (readFullscreenActive()) exitQuotaFullscreen();");
    expect(hookSource).toContain("else enterQuotaFullscreen();");
    const toggleStart = hookSource.indexOf("const toggle = useCallback");
    const supportedStart = hookSource.indexOf("const supported =");
    expect(hookSource.slice(toggleStart, supportedStart)).not.toContain("dispatchEvent");
  });

  it("asks the browser for fullscreen on enter and swallows rejections", () => {
    expect(hookSource).toContain("document.documentElement.requestFullscreen().catch(() => {});");
    expect(hookSource).toContain("document.exitFullscreen().catch(() => {});");
    // A refused request leaves the wide mode in place.
    expect(hookSource).toContain("A refused request leaves the wide mode in place.");
  });

  it("owns the Esc rule in one place", () => {
    expect(hookSource).toContain("if (wasFullscreen && !isFullscreen) requestedActive = false;");
  });
});

describe("ProviderLimits source", () => {
  it("imports useQuotaFullscreen and exitQuotaFullscreen, not the removed dispatcher", () => {
    expect(indexSource).toContain('from "@/shared/hooks/useQuotaFullscreen"');
    expect(indexSource).toContain("useQuotaFullscreen");
    expect(indexSource).toContain("exitQuotaFullscreen");
    expect(indexSource).not.toContain("requestQuotaFullscreen");
  });

  it("places the fullscreen button between Auto-refresh and Refresh all", () => {
    const autoRefreshPos = indexSource.indexOf('title={autoRefresh ? "Disable auto-refresh"');
    const fullscreenPos = indexSource.indexOf(
      "{/* Fullscreen toggle: browser fullscreen collapses the sidebar */}"
    );
    const refreshAllPos = indexSource.indexOf("onClick={() => refreshAll(true)}");
    expect(autoRefreshPos).toBeGreaterThan(-1);
    expect(fullscreenPos).toBeGreaterThan(autoRefreshPos);
    expect(refreshAllPos).toBeGreaterThan(fullscreenPos);
  });

  it("toggles through the hook with an accessible pressed state", () => {
    expect(indexSource).toContain("const fullscreen = useQuotaFullscreen();");
    expect(indexSource).toContain("onClick={fullscreen.toggle}");
    expect(indexSource).toContain("aria-pressed={fullscreen.active}");
    expect(indexSource).toContain("fullscreen.supported && (");
  });

  it("swaps the icon with the mode", () => {
    expect(indexSource).toContain('{fullscreen.active ? "fullscreen_exit" : "fullscreen"}');
  });

  it("translates the labels", () => {
    expect(indexSource).toContain('translate("Fullscreen")');
    expect(indexSource).toContain('translate("Exit fullscreen")');
  });

  it("exits fullscreen on unmount", () => {
    // Leaving the page drops browser fullscreen and clears the page request.
    expect(indexSource).toContain("useEffect(() => () => exitQuotaFullscreen(), []);");
  });
});

describe("DashboardLayout source", () => {
  it("subscribes through the hook module instead of raw listeners", () => {
    expect(layoutSource).toContain(
      "subscribeQuotaFullscreen(() => setQuotaFullscreen(readFullscreenActive()))"
    );
    expect(layoutSource).not.toContain("window.addEventListener(QUOTA_FULLSCREEN_EVENT");
    expect(layoutSource).not.toContain('document.addEventListener("fullscreenchange"');
  });

  it("hides the desktop sidebar only while quota fullscreen is active", () => {
    expect(layoutSource).toContain("{!quotaFullscreenActive && (");
    expect(layoutSource).toContain('className="hidden lg:flex p-3 pr-0"');
  });

  it("derives the flag from the quota route (no effect reset)", () => {
    expect(layoutSource).toContain(
      'const quotaFullscreenActive = quotaFullscreen && pathname === "/dashboard/quota";'
    );
  });

  it("drops the max-w-7xl clamp while fullscreen, keeps it otherwise", () => {
    expect(layoutSource).toContain('quotaFullscreenActive ? "w-full" : "max-w-7xl mx-auto"');
    expect(layoutSource).toContain('"flex-1 w-full h-full flex flex-col"');
  });
});

describe("quota-fullscreen translations", () => {
  it.each(LOCALES)("covers both literals in %s", (locale) => {
    const dict = JSON.parse(read(`../../public/i18n/literals/${locale}.json`));
    expect(dict, `${locale}: missing "Fullscreen"`).toHaveProperty("Fullscreen");
    expect(dict, `${locale}: missing "Exit fullscreen"`).toHaveProperty("Exit fullscreen");
    expect(dict["Fullscreen"].trim()).not.toBe("");
    expect(dict["Exit fullscreen"].trim()).not.toBe("");
  });

  it("translates the labels into zh-CN", () => {
    const dict = JSON.parse(read("../../public/i18n/literals/zh-CN.json"));
    expect(dict["Fullscreen"]).toBe("全屏");
    expect(dict["Exit fullscreen"]).toBe("退出全屏");
  });
});
