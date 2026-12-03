import { heatLabel } from "@/lib/markets";

export function HeatGauge({ probability }: { probability: number }) {
  return (
    <span className="block">
      <span className="flex justify-between text-sm">
        <span className="text-lichen">Chance it happens</span>
        <span className="font-medium">{heatLabel(probability)} · {Math.round(probability * 100)}%</span>
      </span>
      <span aria-hidden className="heat-bar relative mt-2.5 block h-2 rounded-full">
        <span
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[4px] border-ink bg-white"
          style={{ left: `${Math.min(96, Math.max(4, probability * 100))}%` }}
        />
      </span>
    </span>
  );
}
