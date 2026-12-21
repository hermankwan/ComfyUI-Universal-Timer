// © 2026 Herman Kwan | Released under the MIT License
// web/js/timer_ui.js
// Dombox SVG LED view with ImageSeq Timer spacing and room for the passthrough row.
// @layer ui
// @version v0.3.0.20261219.3 | @date 2026-12-19 | Stage 3.1 layout matched to ImageSeq Timer, taller initial node

import { createNodeUIDOMBox } from "./core/dombox.js";

const COLOR_PALETTE = ["#FFFFFF", "#00BFFF", "#00FF88", "#FFCC00", "#FF007F"];
const SEGMENT_MAP = {
  "0": [1, 1, 1, 1, 1, 1, 0],
  "1": [0, 1, 1, 0, 0, 0, 0],
  "2": [1, 1, 0, 1, 1, 0, 1],
  "3": [1, 1, 1, 1, 0, 0, 1],
  "4": [0, 1, 1, 0, 0, 1, 1],
  "5": [1, 0, 1, 1, 0, 1, 1],
  "6": [1, 0, 1, 1, 1, 1, 1],
  "7": [1, 1, 1, 0, 0, 0, 0],
  "8": [1, 1, 1, 1, 1, 1, 1],
  "9": [1, 1, 1, 1, 0, 1, 1],
  "-": [0, 0, 0, 0, 0, 0, 1],
};
const STATUS_COLORS = {
  READY: "#B0BEC5",
  RUNNING: "#00BFFF",
  INTERRUPT: "#FFCC00",
  ERROR: "#FF3333",
  COMPLETED: "#00FF88",
};
const SVG_NS = "http://www.w3.org/2000/svg";

// Extra parameter and passthrough rows over the ImageSeq Timer height;
// the panel floor stays 126 because the slot row raises the dombox top,
// so a taller floor would double-count it past the initial node height.
export const INITIAL_NODE_SIZE = [290, 245];
export const PANEL_MIN_HEIGHT = 126;

// Vertical rhythm matches the ImageSeq Timer exactly and stays unit testable.
export const TIMER_UI_LAYOUT = {
  viewBox: [360, 184],
  modeY: 25,
  ledY: 52,
  ledHeight: 43,
  swatchY: 118,
  counterY: 156,
};

let timerUiSeq = 0;

function createGlowFilter(glowFilterId) {
  const defs = document.createElementNS(SVG_NS, "defs");
  const glowFilter = document.createElementNS(SVG_NS, "filter");
  glowFilter.setAttribute("id", glowFilterId);
  glowFilter.setAttribute("x", "-25%");
  glowFilter.setAttribute("y", "-25%");
  glowFilter.setAttribute("width", "150%");
  glowFilter.setAttribute("height", "150%");
  const feBlur = document.createElementNS(SVG_NS, "feGaussianBlur");
  feBlur.setAttribute("in", "SourceGraphic");
  feBlur.setAttribute("stdDeviation", "1.8");
  feBlur.setAttribute("result", "blur");
  const feMerge = document.createElementNS(SVG_NS, "feMerge");
  const feMergeBlur = document.createElementNS(SVG_NS, "feMergeNode");
  feMergeBlur.setAttribute("in", "blur");
  const feMergeSrc = document.createElementNS(SVG_NS, "feMergeNode");
  feMergeSrc.setAttribute("in", "SourceGraphic");
  feMerge.append(feMergeBlur, feMergeSrc);
  glowFilter.append(feBlur, feMerge);
  defs.appendChild(glowFilter);
  return defs;
}

function drawDigitSvg(group, x, y, w, h, char, activeColor, isFlashing, glowFilterId) {
  const segments = SEGMENT_MAP[char] || SEGMENT_MAP["0"];
  const t = 3.4;
  const g = 1.6;
  const midY = y + h / 2;
  const vertH = Math.max(4, h / 2 - t - t / 2 - 2 * g + 0.6);
  const topY = y + t + g;
  const bottomY = midY + t / 2 + g - 0.3;
  const hWidth = Math.max(4, w - 2 * t - 2.2);
  const hStartX = x + t + 1.1;
  const defsRects = [
    [hStartX, y, hWidth, t],
    [x + w - t, topY, t, vertH],
    [x + w - t, bottomY, t, vertH],
    [hStartX, y + h - t, hWidth, t],
    [x, bottomY, t, vertH],
    [x, topY, t, vertH],
    [hStartX, midY - t / 2, hWidth, t],
  ];
  const nextRects = defsRects.map((d, idx) => {
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", d[0]);
    rect.setAttribute("y", d[1]);
    rect.setAttribute("width", d[2]);
    rect.setAttribute("height", d[3]);
    rect.setAttribute("rx", "1.5");
    rect.setAttribute("ry", "1.5");
    rect.style.pointerEvents = "none";
    const lit = segments[idx] === 1;
    rect.setAttribute("fill", activeColor);
    if (lit) {
      rect.setAttribute("opacity", isFlashing ? "0.22" : "0.96");
      if (!isFlashing) rect.setAttribute("filter", `url(#${glowFilterId})`);
    } else {
      rect.setAttribute("opacity", "0.14");
    }
    return rect;
  });
  group.replaceChildren(...nextRects);
}

function drawColonSvg(group, x, y, w, h, activeColor, isFlashing, glowFilterId) {
  const dotSize = 3.6;
  const cx = x + w / 2 - dotSize / 2;
  const nextDots = [0.31, 0.69].map((ratio) => {
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", cx);
    rect.setAttribute("y", y + h * ratio - dotSize / 2);
    rect.setAttribute("width", dotSize);
    rect.setAttribute("height", dotSize);
    rect.setAttribute("rx", "1.2");
    rect.setAttribute("fill", activeColor);
    rect.setAttribute("opacity", isFlashing ? "0.22" : "0.96");
    rect.style.pointerEvents = "none";
    if (!isFlashing) rect.setAttribute("filter", `url(#${glowFilterId})`);
    return rect;
  });
  group.replaceChildren(...nextDots);
}

function svgText({ x, y, size, fill, anchor = "middle", family = "inherit" }) {
  const txt = document.createElementNS(SVG_NS, "text");
  txt.setAttribute("x", x);
  txt.setAttribute("y", y);
  txt.setAttribute("text-anchor", anchor);
  txt.setAttribute("font-family", family);
  txt.setAttribute("font-size", size);
  txt.setAttribute("font-weight", "700");
  txt.setAttribute("fill", fill);
  txt.style.pointerEvents = "none";
  return txt;
}

// Builds the panel once per node; render(view) only updates SVG state.
export function createTimerUI(node, callbacks = {}) {
  const cleanupFns = [];
  let disposed = false;
  timerUiSeq += 1;
  const glowFilterId = `utimer-led-glow-${node.id ?? "n"}-${timerUiSeq}`;
  const { modeY, ledY, ledHeight, swatchY, counterY } = TIMER_UI_LAYOUT;

  const dombox = createNodeUIDOMBox(node, {
    widgetName: "utimer_dombox",
    initialWidth: INITIAL_NODE_SIZE[0],
    initialHeight: INITIAL_NODE_SIZE[1],
    boxBg: "#000000",
    upperDOM: { visible: true, flex: true },
    lowerDOM: { visible: false, flex: false },
    flushUpper: true,
    minHeight: PANEL_MIN_HEIGHT,
  });
  const { upperDOM } = dombox;
  upperDOM.style.background = "#000000";

  const container = document.createElement("div");
  container.className = "utimer-container";
  container.style.cssText = `
    display: flex; align-items: center; justify-content: center;
    width: 100%; height: 100%; min-width: 0; min-height: 0;
    flex: 1 1 auto; background: #000000; overflow: hidden; cursor: crosshair;
  `;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${TIMER_UI_LAYOUT.viewBox[0]} ${TIMER_UI_LAYOUT.viewBox[1]}`);
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.style.cssText =
    "width: 100%; height: 100%; min-width: 0; min-height: 0; flex: 1 1 auto; cursor: crosshair; background: #000000; display: block;";
  container.appendChild(svg);
  upperDOM.appendChild(container);
  svg.appendChild(createGlowFilter(glowFilterId));

  // --- Mode Tabs ---
  const modesGroup = document.createElementNS(SVG_NS, "g");
  svg.appendChild(modesGroup);
  const modeData = [
    { name: "ETA", x: 95, w: 35 },
    { name: "COMPUTE", x: 173, w: 80 },
    { name: "TOTAL", x: 258, w: 55 },
  ];
  const modeTextElements = {};
  for (const m of modeData) {
    const hit = document.createElementNS(SVG_NS, "rect");
    hit.setAttribute("x", m.x - m.w / 2);
    hit.setAttribute("y", modeY - 18);
    hit.setAttribute("width", m.w);
    hit.setAttribute("height", 26);
    hit.setAttribute("fill", "transparent");
    hit.style.cssText = "cursor: pointer; pointer-events: auto;";
    const onClick = (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (!disposed) callbacks.onModeChanged?.(m.name);
    };
    hit.addEventListener("click", onClick);
    cleanupFns.push(() => hit.removeEventListener("click", onClick));
    modesGroup.appendChild(hit);
    const txt = svgText({ x: m.x, y: modeY, size: "13.5", fill: "#5A5A5A" });
    txt.setAttribute("letter-spacing", "0.8");
    txt.textContent = m.name;
    modesGroup.appendChild(txt);
    modeTextElements[m.name] = txt;
  }
  for (const sepX of [123, 223]) {
    const sep = svgText({ x: sepX, y: modeY, size: "13.5", fill: "#383838" });
    sep.setAttribute("font-weight", "600");
    sep.textContent = "|";
    modesGroup.appendChild(sep);
  }

  // --- LED Digits ---
  const ledGroup = document.createElementNS(SVG_NS, "g");
  svg.appendChild(ledGroup);
  const digitWidth = 24;
  const digitGap = 7;
  const colonWidth = 12;
  const totalLedW = 6 * digitWidth + 7 * digitGap + 2 * colonWidth;
  const ledStartX = (360 - totalLedW) / 2;
  const digitGroups = [];
  let currX = ledStartX;
  for (const char of "00:00:00") {
    const g = document.createElementNS(SVG_NS, "g");
    ledGroup.appendChild(g);
    digitGroups.push({ type: char === ":" ? "colon" : "digit", el: g, x: currX });
    currX += (char === ":" ? colonWidth : digitWidth) + digitGap;
  }
  const ledHitBox = document.createElementNS(SVG_NS, "rect");
  ledHitBox.setAttribute("x", ledStartX - 10);
  ledHitBox.setAttribute("y", ledY - 8);
  ledHitBox.setAttribute("width", totalLedW + 20);
  ledHitBox.setAttribute("height", ledHeight + 16);
  ledHitBox.setAttribute("fill", "transparent");
  ledHitBox.style.cssText = "cursor: pointer; pointer-events: auto;";
  const ledTitle = document.createElementNS(SVG_NS, "title");
  ledTitle.textContent = "COMPUTE click: pause/resume | double-click: reset";
  ledHitBox.appendChild(ledTitle);
  svg.appendChild(ledHitBox);
  const onLedClick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (!disposed) callbacks.onLedClick?.(Date.now());
  };
  const onEnter = () => { container.style.cursor = "pointer"; };
  const onLeave = () => { container.style.cursor = "crosshair"; };
  ledHitBox.addEventListener("click", onLedClick);
  ledHitBox.addEventListener("pointerenter", onEnter);
  ledHitBox.addEventListener("pointerleave", onLeave);
  cleanupFns.push(() => {
    ledHitBox.removeEventListener("click", onLedClick);
    ledHitBox.removeEventListener("pointerenter", onEnter);
    ledHitBox.removeEventListener("pointerleave", onLeave);
  });

  // --- Color Swatches ---
  const swatchesGroup = document.createElementNS(SVG_NS, "g");
  svg.appendChild(swatchesGroup);
  const swatchSize = 9;
  const swatchGap = 10;
  const totalSwatchesW = COLOR_PALETTE.length * swatchSize + (COLOR_PALETTE.length - 1) * swatchGap;
  const swatchesStartX = (360 - totalSwatchesW) / 2;
  const swatchRects = [];
  COLOR_PALETTE.forEach((color, index) => {
    const sx = swatchesStartX + index * (swatchSize + swatchGap);
    const hit = document.createElementNS(SVG_NS, "rect");
    hit.setAttribute("x", sx - 6);
    hit.setAttribute("y", swatchY - 6);
    hit.setAttribute("width", swatchSize + 12);
    hit.setAttribute("height", swatchSize + 12);
    hit.setAttribute("fill", "transparent");
    hit.style.cssText = "cursor: pointer; pointer-events: auto;";
    const onClick = (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (!disposed) callbacks.onColorChanged?.(color);
    };
    hit.addEventListener("click", onClick);
    hit.addEventListener("pointerenter", onEnter);
    hit.addEventListener("pointerleave", onLeave);
    cleanupFns.push(() => {
      hit.removeEventListener("click", onClick);
      hit.removeEventListener("pointerenter", onEnter);
      hit.removeEventListener("pointerleave", onLeave);
    });
    swatchesGroup.appendChild(hit);
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", sx);
    rect.setAttribute("y", swatchY);
    rect.setAttribute("width", swatchSize);
    rect.setAttribute("height", swatchSize);
    rect.setAttribute("rx", "2");
    rect.setAttribute("fill", color);
    rect.style.pointerEvents = "none";
    swatchesGroup.appendChild(rect);
    const border = document.createElementNS(SVG_NS, "rect");
    border.setAttribute("x", sx - 1.6);
    border.setAttribute("y", swatchY - 1.6);
    border.setAttribute("width", swatchSize + 3.2);
    border.setAttribute("height", swatchSize + 3.2);
    border.setAttribute("rx", "2.6");
    border.setAttribute("fill", "none");
    border.setAttribute("stroke", "rgba(255,255,255,0.85)");
    border.setAttribute("stroke-width", "1.1");
    border.style.pointerEvents = "none";
    swatchesGroup.appendChild(border);
    swatchRects.push({ color, border });
  });

  // --- Counter ---
  const counterGroup = document.createElementNS(SVG_NS, "g");
  svg.appendChild(counterGroup);
  const counterOpts = { y: counterY, size: "17.5", family: "monospace" };
  const leftBracket = svgText({ ...counterOpts, x: 0, fill: "#666666", anchor: "end" });
  leftBracket.textContent = "[";
  const counterText = svgText({ ...counterOpts, x: 180, fill: "#B0BEC5" });
  const rightBracket = svgText({ ...counterOpts, x: 0, fill: "#666666", anchor: "start" });
  rightBracket.textContent = "]";
  const unitText = svgText({ ...counterOpts, x: 0, fill: "#888888", anchor: "start" });
  counterGroup.append(leftBracket, counterText, rightBracket, unitText);

  let lastRenderKey = "";
  const render = (view = {}) => {
    if (disposed) return;
    const activeColor = view.activeColor || "#FFFFFF";
    const timeStr = view.timeStr || "00:00:00";
    const isFlashing = !!view.flashTime && Date.now() - view.flashTime < 150;
    // Identical frames skip SVG rebuilds so the 100ms refresh stays cheap.
    const key = [timeStr, view.displayText, view.unitLabel, view.status,
      view.displayMode, activeColor, isFlashing].join("|");
    if (key === lastRenderKey) return;
    lastRenderKey = key;

    for (let i = 0; i < timeStr.length; i += 1) {
      const item = digitGroups[i];
      if (!item) continue;
      if (item.type === "colon") {
        drawColonSvg(item.el, item.x, ledY, colonWidth, ledHeight, activeColor, isFlashing, glowFilterId);
      } else {
        drawDigitSvg(item.el, item.x, ledY, digitWidth, ledHeight, timeStr[i], activeColor, isFlashing, glowFilterId);
      }
    }
    for (const m of modeData) {
      modeTextElements[m.name].setAttribute(
        "fill", view.displayMode === m.name ? "#00BFFF" : "#5A5A5A");
    }
    const currentColor = activeColor.toUpperCase();
    for (const s of swatchRects) {
      s.border.style.display = s.color.toUpperCase() === currentColor ? "block" : "none";
    }
    const inner = ` ${view.displayText || "0 / 0"} `;
    const unit = view.unitLabel ? ` ${view.unitLabel}` : "";
    counterText.textContent = inner;
    counterText.setAttribute("fill", STATUS_COLORS[view.status] || "#00BFFF");
    unitText.textContent = unit;
    // Monospace advance estimate centers brackets, count, and unit as one group.
    const approxWidth = (inner.length + 2 + unit.length) * 10.5;
    const startX = 180 - approxWidth / 2;
    leftBracket.setAttribute("x", startX + 8);
    counterText.setAttribute("x", startX + 10.5 + (inner.length * 10.5) / 2);
    rightBracket.setAttribute("x", startX + 10.5 + inner.length * 10.5);
    unitText.setAttribute("x", startX + 21 + inner.length * 10.5);
  };

  const destroy = () => {
    if (disposed) return;
    disposed = true;
    while (cleanupFns.length > 0) {
      try { cleanupFns.pop()(); } catch { /* Listener already gone. */ }
    }
    dombox.destroy();
  };

  return { render, destroy, dombox };
}
