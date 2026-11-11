import { Link } from "wouter";

export function Wordmark() {
  return (
    <Link href="/" className="wordmark" aria-label="Baby Plotter, overview">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M5 26c6 0 8-4 10-9s4-9 12-9" className="wordmark-ref" />
        <path d="M5 26c5 0 8-2 10-6s5-8 12-8" className="wordmark-line" />
      </svg>
      Baby Plotter
    </Link>
  );
}
