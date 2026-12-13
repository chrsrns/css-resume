import { afterEach, describe, expect, it } from "vitest";
import { collectPrintOverflowOffenders } from "../scripts/render-pdf.js";

const setBox = (
  element,
  {
    clientHeight,
    clientWidth,
    overflowX = "hidden",
    overflowY = "hidden",
    scrollHeight,
    scrollWidth,
  },
) => {
  element.style.overflowX = overflowX;
  element.style.overflowY = overflowY;
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: clientHeight },
    clientWidth: { configurable: true, value: clientWidth },
    scrollHeight: { configurable: true, value: scrollHeight },
    scrollWidth: { configurable: true, value: scrollWidth },
  });
};

afterEach(() => {
  document.body.innerHTML = "";
  document.body.removeAttribute("style");
});

describe("collectPrintOverflowOffenders", () => {
  it("detects body vertical and horizontal overflow beyond the 1px epsilon", () => {
    setBox(document.body, {
      clientHeight: 100,
      clientWidth: 100,
      scrollHeight: 102,
      scrollWidth: 102,
    });

    const offenders = collectPrintOverflowOffenders();
    expect(offenders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ axis: "y", tagName: "BODY" }),
        expect.objectContaining({ axis: "x", tagName: "BODY" }),
      ]),
    );
  });

  it("detects body overflow even when computed body overflow is visible", () => {
    setBox(document.body, {
      clientHeight: 100,
      clientWidth: 100,
      overflowX: "visible",
      overflowY: "visible",
      scrollHeight: 102,
      scrollWidth: 102,
    });

    const offenders = collectPrintOverflowOffenders();
    expect(offenders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ axis: "y", tagName: "BODY" }),
        expect.objectContaining({ axis: "x", tagName: "BODY" }),
      ]),
    );
  });

  it("tolerates overflow at exactly the 1px epsilon", () => {
    setBox(document.body, {
      clientHeight: 100,
      clientWidth: 100,
      scrollHeight: 101,
      scrollWidth: 101,
    });

    expect(collectPrintOverflowOffenders()).toEqual([]);
  });

  it("checks elements using overflow hidden or clip", () => {
    setBox(document.body, {
      clientHeight: 1000,
      clientWidth: 1000,
      scrollHeight: 1000,
      scrollWidth: 1000,
    });
    const hidden = document.createElement("div");
    hidden.id = "hiddenCard";
    document.body.append(hidden);
    const clip = document.createElement("div");
    clip.id = "clipCard";
    document.body.append(clip);

    setBox(hidden, {
      clientHeight: 100,
      clientWidth: 100,
      overflowX: "hidden",
      overflowY: "hidden",
      scrollHeight: 120,
      scrollWidth: 100,
    });
    setBox(clip, {
      clientHeight: 100,
      clientWidth: 100,
      overflowX: "clip",
      overflowY: "clip",
      scrollHeight: 100,
      scrollWidth: 120,
    });

    const offenders = collectPrintOverflowOffenders();
    expect(offenders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ axis: "y", id: "hiddenCard" }),
        expect.objectContaining({ axis: "x", id: "clipCard" }),
      ]),
    );
  });

  it("ignores elements whose computed overflow is visible", () => {
    setBox(document.body, {
      clientHeight: 1000,
      clientWidth: 1000,
      scrollHeight: 1000,
      scrollWidth: 1000,
    });
    const visible = document.createElement("div");
    document.body.append(visible);
    setBox(visible, {
      clientHeight: 100,
      clientWidth: 100,
      overflowX: "visible",
      overflowY: "visible",
      scrollHeight: 500,
      scrollWidth: 500,
    });

    expect(collectPrintOverflowOffenders()).toEqual([]);
  });

  it("ignores display-none subtrees even when their measurements overflow", () => {
    setBox(document.body, {
      clientHeight: 1000,
      clientWidth: 1000,
      scrollHeight: 1000,
      scrollWidth: 1000,
    });
    const parent = document.createElement("div");
    parent.style.display = "none";
    const child = document.createElement("div");
    parent.append(child);
    document.body.append(parent);
    setBox(child, {
      clientHeight: 100,
      clientWidth: 100,
      scrollHeight: 500,
      scrollWidth: 500,
    });

    expect(collectPrintOverflowOffenders()).toEqual([]);
  });
});
