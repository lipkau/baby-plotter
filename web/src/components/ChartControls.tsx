import { REFERENCE_SETS, type ReferenceSetId } from "../growth/reference.ts";
import type { RangePreset } from "../lib/series.ts";
import { useSetting } from "../lib/settings.ts";
import { Control, Segmented } from "./ui.tsx";

export const RANGE_OPTIONS: ReadonlyArray<{ value: RangePreset; label: string; title?: string }> = [
  { value: "fit", label: "Fit", title: "Fit the measurements" },
  { value: "6m", label: "6 mo" },
  { value: "1y", label: "1 y" },
  { value: "2y", label: "2 y" },
  { value: "5y", label: "5 y" },
];

export function useReferenceSet() {
  return useSetting<ReferenceSetId>("reference", "who", ["who", "de"]);
}

export function useRange() {
  return useSetting<RangePreset>("range", "fit", ["fit", "6m", "1y", "2y", "5y"]);
}

export function RangeControl() {
  const [range, setRange] = useRange();
  return (
    <Control label="Range">
      <Segmented label="Age range" value={range} onChange={setRange} options={RANGE_OPTIONS} />
    </Control>
  );
}

export function ReferenceControl() {
  const [set, setSet] = useReferenceSet();
  return (
    <Control label="Reference">
      <Segmented
        label="Reference curves"
        value={set}
        onChange={setSet}
        options={(Object.keys(REFERENCE_SETS) as ReferenceSetId[]).map((id) => ({
          value: id,
          label: REFERENCE_SETS[id].label,
          title: REFERENCE_SETS[id].description,
        }))}
      />
    </Control>
  );
}
