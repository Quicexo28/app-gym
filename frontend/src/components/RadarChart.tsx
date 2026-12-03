import { normalizeBodyValue } from "../lib/bodyMap";

const SIZE = 320;
const CENTER = SIZE / 2;
const RADIUS = 100;
const LABEL_RADIUS = RADIUS + 22;
const RINGS = [0.25, 0.5, 0.75, 1];

/** Grafico de araña: un eje por entrada, el radio es el valor relativo a la entrada mayor. */
export default function RadarChart({
  axes,
  description,
}: {
  axes: Array<{ key: string; label: string; value: number }>;
  description: string;
}) {
  const point = (index: number, ratio: number, radius = RADIUS): [number, number] => {
    const angle = (index / axes.length) * 2 * Math.PI - Math.PI / 2;
    return [CENTER + Math.cos(angle) * radius * ratio, CENTER + Math.sin(angle) * radius * ratio];
  };
  const max = Math.max(0, ...axes.map((axis) => axis.value));
  const ratios = axes.map((axis) => normalizeBodyValue(axis.value, max));
  const ring = (ratio: number) => axes.map((_, i) => point(i, ratio).join(",")).join(" ");

  return (
    <svg className="radarChart" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={description}>
      {RINGS.map((ratio) => (
        <polygon key={ratio} className="radarRing" points={ring(ratio)} />
      ))}
      {axes.map((axis, i) => {
        const [x, y] = point(i, 1);
        return <line key={axis.key} className="radarAxis" x1={CENTER} y1={CENTER} x2={x} y2={y} />;
      })}
      {max > 0 ? <polygon className="radarArea" points={ratios.map((r, i) => point(i, r).join(",")).join(" ")} /> : null}
      {axes.map((axis, i) => {
        const [x, y] = point(i, ratios[i]);
        const [lx, ly] = point(i, 1, LABEL_RADIUS);
        const anchor = lx < CENTER - 8 ? "end" : lx > CENTER + 8 ? "start" : "middle";
        return (
          <g key={axis.key}>
            <circle className="radarDot" cx={x} cy={y} r={3} />
            <text className="radarLabel" x={lx} y={ly} textAnchor={anchor} dominantBaseline="middle">
              {axis.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
