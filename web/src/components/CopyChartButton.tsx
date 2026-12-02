import { type RefObject, useEffect, useState } from "react";
import { formatDate, todayIso } from "../lib/age.ts";
import { chartPng, shareImage } from "../lib/chartImage.ts";
import { Icon } from "./ui.tsx";

const LABELS = { idle: "Copy image", copied: "Copied", saved: "Saved as PNG", failed: "Could not copy" };

/** Copies the chart panel, as the person sees it, to the clipboard as a PNG. */
export function CopyChartButton({ panel, heading }: { panel: RefObject<HTMLElement | null>; heading: string }) {
  const [status, setStatus] = useState<keyof typeof LABELS>("idle");

  useEffect(() => {
    if (status === "idle") return;
    const t = setTimeout(() => setStatus("idle"), 2500);
    return () => clearTimeout(t);
  }, [status]);

  const copy = async () => {
    const el = panel.current;
    if (!el) return;
    const today = todayIso();
    const slug = heading
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    try {
      setStatus(await shareImage(chartPng(el, heading, `Baby Plotter, ${formatDate(today)}`), `${slug}-${today}.png`));
    } catch {
      setStatus("failed");
    }
  };

  return (
    <button
      type="button"
      className="button button-quiet"
      onClick={copy}
      title="Copy the chart as an image, to paste into a message"
    >
      <Icon name={status === "idle" ? "copy" : status === "failed" ? "close" : "check"} />
      <span aria-live="polite">{LABELS[status]}</span>
    </button>
  );
}
