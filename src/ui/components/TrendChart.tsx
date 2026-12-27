import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Trend } from '../api';
import { flagLabel, formatDate, isOutsideRange } from '../format';

const HEIGHT = 240;
const MARGIN = { top: 18, right: 78, bottom: 30, left: 44 };

/** Round tick values that cover low to high. */
export function ticks(low: number, high: number): number[] {
  const span = high - low || Math.abs(high) || 1;
  const rough = span / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? 10 * power;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  return Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toPrecision(12)));
}

function useWidth() {
  const element = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (!element.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  return { element, width };
}

export function TrendChart({ trend, title }: { trend: Trend; title: string }) {
  const { element, width } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const { points, unit, average, range_low: rangeLow, range_high: rangeHigh } = trend;
  const isPressure = points.some((point) => point.diastolic !== null);

  const limits = [
    ...(rangeHigh === null ? [] : [{ name: 'Upper limit', value: rangeHigh }]),
    ...(rangeLow === null ? [] : [{ name: 'Lower limit', value: rangeLow }]),
  ];
  const values = [
    ...points.flatMap((point) => (point.diastolic === null ? [point.value] : [point.value, point.diastolic])),
    ...limits.map((limit) => limit.value),
  ];
  const scale = ticks(Math.min(...values), Math.max(...values));
  const [bottom, top] = [scale[0]!, scale[scale.length - 1]!];
  const times = points.map((point) => new Date(`${point.date}T00:00:00`).getTime());
  const [start, end] = [times[0]!, times[times.length - 1]!];

  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 50);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = (time: number) => MARGIN.left + (end === start ? 0.5 : (time - start) / (end - start)) * plotWidth;
  const y = (value: number) => MARGIN.top + (1 - (value - bottom) / (top - bottom || 1)) * plotHeight;

  const series = [
    { name: isPressure ? 'Systolic' : title, className: 'series-1', read: (i: number) => points[i]!.value },
    ...(isPressure
      ? [{ name: 'Diastolic', className: 'series-2', read: (i: number) => points[i]!.diastolic ?? points[i]!.value }]
      : []),
  ];
  const last = points.length - 1;

  function follow(event: PointerEvent<SVGSVGElement>) {
    const position = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const distances = times.map((time) => Math.abs(x(time) - position));
    setActive(distances.indexOf(Math.min(...distances)));
  }

  function step(event: KeyboardEvent) {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    setActive((index) => Math.min(last, Math.max(0, (index ?? (move > 0 ? -1 : last + 1)) + move)));
  }

  const point = active === null ? null : points[active];
  const activeX = active === null ? 0 : x(times[active]!);

  return (
    <div className="chart" ref={element}>
      {isPressure && (
        <div className="legend">
          {series.map((item) => (
            <span key={item.name} className={item.className}>
              <i aria-hidden="true" />
              {item.name}
            </span>
          ))}
        </div>
      )}
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`${title}, ${points.length} results from ${formatDate(points[0]!.date)} to ${formatDate(points[last]!.date)}. The table below lists every value.`}
        tabIndex={0}
        onPointerMove={follow}
        onPointerDown={follow}
        onPointerLeave={() => setActive(null)}
        onKeyDown={step}
        onBlur={() => setActive(null)}
      >
        {scale.map((value) => (
          <g key={value}>
            <line className="grid" x1={MARGIN.left} x2={MARGIN.left + plotWidth} y1={y(value)} y2={y(value)} />
            <text x={MARGIN.left - 9} y={y(value) + 4} textAnchor="end">
              {value}
            </text>
          </g>
        ))}
        {limits.map((limit) => (
          <g key={limit.name}>
            <line
              className="limit"
              x1={MARGIN.left}
              x2={MARGIN.left + plotWidth}
              y1={y(limit.value)}
              y2={y(limit.value)}
            />
            <text x={MARGIN.left + 5} y={y(limit.value) - 6}>
              {limit.name} {limit.value}
            </text>
          </g>
        ))}
        {average && (
          <line
            className="average-line"
            x1={MARGIN.left}
            x2={MARGIN.left + plotWidth}
            y1={y(average.value)}
            y2={y(average.value)}
          />
        )}
        <text x={x(start)} y={HEIGHT - 8} textAnchor={last === 0 ? 'middle' : 'start'}>
          {formatDate(points[0]!.date)}
        </text>
        {last > 0 && (
          <text x={x(end)} y={HEIGHT - 8} textAnchor="end">
            {formatDate(points[last]!.date)}
          </text>
        )}
        {active !== null && (
          <line className="crosshair" x1={activeX} x2={activeX} y1={MARGIN.top} y2={MARGIN.top + plotHeight} />
        )}
        {series.map((item) => (
          <g key={item.name} className={item.className}>
            <polyline points={points.map((_, i) => `${x(times[i]!)},${y(item.read(i))}`).join(' ')} />
            {points.map((entry, i) => (
              <circle
                key={entry.id}
                className={isOutsideRange(entry) ? 'outside' : undefined}
                cx={x(times[i]!)}
                cy={y(item.read(i))}
                r={active === i ? 6 : 4.5}
              />
            ))}
            <text className="end-label" x={x(end) + 11} y={y(item.read(last)) + 4}>
              {isPressure ? item.read(last).toFixed(0) : points[last]!.value_text}
            </text>
          </g>
        ))}
        {average && width >= 500 && (
          // On a narrow chart it would cover the results, so the text below names the line there.
          // On the side of the line that the newest result isn't on, at the end the limits don't use.
          <text
            className="average-label"
            x={MARGIN.left + plotWidth - 5}
            y={y(average.value) + (points[last]!.value >= average.value ? 16 : -7)}
            textAnchor="end"
          >
            Your average {average.value_text}
          </text>
        )}
      </svg>
      {point && (
        <div className="chart-tip" style={{ left: Math.min(Math.max(activeX, 75), width - 75) }}>
          <strong>
            {point.value_text} {unit}
          </strong>
          <span>{formatDate(point.date)}</span>
          {point.flag && <span>{flagLabel(point.flag)}</span>}
        </div>
      )}
    </div>
  );
}
