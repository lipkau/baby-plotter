/**
 * Draws a chart panel as it looks on screen (heading, legend, chart and footnote) into a PNG, so it can be
 * pasted into a chat. It reads the rendered page rather than the chart's data, so the image always matches
 * what the person sees.
 */

const PAD = 24;
const GAP = 12;
const SCALE = 2;

// An SVG drawn as an image sees none of the page's style sheets, so each element takes its styles along.
const SVG_STYLES = [
  "display",
  "visibility",
  "opacity",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "shape-rendering",
  "font-family",
  "font-size",
  "font-weight",
  "font-variant-numeric",
];

interface Text {
  font: string;
  color: string;
}

const textStyle = (el: Element): Text => {
  const s = getComputedStyle(el);
  return { font: `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`, color: s.color };
};

export async function chartPng(panel: HTMLElement, heading: string, caption: string): Promise<Blob> {
  const svg = panel.querySelector<SVGSVGElement>(".chart svg");
  const title = panel.querySelector(".section-title");
  if (!svg || !title) throw new Error("The chart is not on the page");
  const legend = panel.querySelector(".legend");
  const foot = panel.querySelector(".chart-foot");
  const chart = await svgImage(svg);
  const width = svg.width.baseVal.value;
  const height = svg.height.baseVal.value;

  const headingStyle = textStyle(title);
  const legendStyle = legend ? textStyle(legend) : headingStyle;
  const footStyle = foot ? textStyle(foot) : headingStyle;
  const keys = [...(legend?.querySelectorAll("li") ?? [])].map((li) => {
    const key = li.querySelector<HTMLElement>(".line-key");
    return {
      text: li.textContent?.trim() ?? "",
      color: key ? getComputedStyle(key).backgroundColor : legendStyle.color,
      opacity: key ? Number(getComputedStyle(key).opacity) : 1,
    };
  });

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw images");

  // Lay out first: the canvas is cleared whenever its size changes.
  ctx.font = footStyle.font;
  const footLines = foot ? wrap(ctx, foot.textContent ?? "", width) : [];
  ctx.font = legendStyle.font;
  const keyRows = rows(
    keys.map((k) => ({ ...k, width: 21 + ctx.measureText(k.text).width })),
    width,
  );
  const headingSize = Number.parseFloat(getComputedStyle(title).fontSize);
  const legendLine = 20;
  const footLine = 18;
  const totalHeight =
    PAD +
    headingSize * 1.4 +
    (keyRows.length ? 6 + keyRows.length * legendLine : 0) +
    GAP +
    height +
    GAP +
    (footLines.length + 1) * footLine +
    PAD;

  canvas.width = (width + 2 * PAD) * SCALE;
  canvas.height = totalHeight * SCALE;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = getComputedStyle(document.documentElement).backgroundColor;
  ctx.fillRect(0, 0, width + 2 * PAD, totalHeight);
  ctx.textBaseline = "middle";

  let y = PAD + (headingSize * 1.4) / 2;
  ctx.font = headingStyle.font;
  ctx.fillStyle = headingStyle.color;
  ctx.fillText(heading, PAD, y);
  y += (headingSize * 1.4) / 2 + 6;

  ctx.font = legendStyle.font;
  for (const row of keyRows) {
    let x = PAD;
    y += legendLine / 2;
    for (const k of row) {
      ctx.globalAlpha = k.opacity;
      ctx.fillStyle = k.color;
      ctx.fillRect(x, y - 1, 14, 2);
      ctx.globalAlpha = 1;
      ctx.fillStyle = legendStyle.color;
      ctx.fillText(k.text, x + 21, y);
      x += k.width + 16;
    }
    y += legendLine / 2;
  }

  y += GAP;
  ctx.drawImage(chart, PAD, y, width, height);
  y += height + GAP;

  ctx.font = footStyle.font;
  ctx.fillStyle = footStyle.color;
  for (const line of [...footLines, caption]) {
    ctx.fillText(line, PAD, y + footLine / 2);
    y += footLine;
  }

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not create the image"))), "image/png"),
  );
}

async function svgImage(source: SVGSVGElement): Promise<HTMLImageElement> {
  const copy = source.cloneNode(true) as SVGSVGElement;
  const from = [source, ...source.querySelectorAll("*")];
  const to = [copy, ...copy.querySelectorAll("*")];
  for (const [i, el] of from.entries()) {
    const s = getComputedStyle(el);
    to[i].setAttribute("style", SVG_STYLES.map((p) => `${p}:${s.getPropertyValue(p)}`).join(";"));
  }
  // The pointer target and the hover marker are not part of the chart.
  for (const el of copy.querySelectorAll(".chart-hit, .chart-active")) el.remove();
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await img.decode();
  return img;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function rows<T extends { width: number }>(items: T[], width: number): T[][] {
  const out: T[][] = [];
  let used = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (used + item.width > width) {
      out.push([]);
      used = 0;
    }
    out.at(-1)?.push(item);
    used += item.width + 16;
  }
  return out;
}

/** Puts the image on the clipboard, or saves it where the browser cannot copy images (or the page is not HTTPS). */
export async function shareImage(png: Promise<Blob>, fileName: string): Promise<"copied" | "saved"> {
  if (window.isSecureContext && typeof ClipboardItem !== "undefined") {
    try {
      // Safari only allows the write while the click is fresh, so it gets the promise, not the finished image.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      return "copied";
    } catch {
      // Refused, for example by Firefox's permission settings: save it instead.
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await png);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return "saved";
}
