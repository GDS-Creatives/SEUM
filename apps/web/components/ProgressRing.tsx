"use client";

import { useMemo } from "react";

interface ProgressRingProps {
  /** Percentage 0-100 */
  percent: number;
  /** Label shown above the ring (e.g. "Trip Completion") */
  label: string;
  /** Optional sub-label shown below the percent (e.g. "6 of 8 legs") */
  subLabel?: string;
  /** Ring size in pixels */
  size?: number;
  /** Stroke thickness */
  strokeWidth?: number;
  /** Color of the filled portion */
  color?: string;
  /** Track (background) color */
  trackColor?: string;
  /** Show percentage text inside ring */
  showPercent?: boolean;
}

export default function ProgressRing({
  percent,
  label,
  subLabel,
  size = 72,
  strokeWidth = 6,
  color = "#2563eb",
  trackColor = "#e5e7eb",
  showPercent = true,
}: ProgressRingProps) {
  const radius = (size - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percent / 100) * circumference;

  const viewBox = `0 0 ${size} ${size}`;
  const cx = size / 2;
  const cy = size / 2;

  const ringStyle = useMemo(
    () => ({
      stroke: color,
      strokeDasharray: circumference,
      strokeDashoffset: offset,
      transition: "stroke-dashoffset 0.5s ease-out",
    }),
    [circumference, offset, color]
  );

  const trackStyle = useMemo(
    () => ({
      stroke: trackColor,
      strokeDasharray: circumference,
      strokeDashoffset: 0,
    }),
    [circumference, trackColor]
  );

  const centerStyle = useMemo(
    () => ({
      fill: "none",
      stroke: color,
      strokeWidth: strokeWidth,
      strokeDasharray: circumference,
      strokeDashoffset: offset,
    }),
    [circumference, offset, strokeWidth, color]
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
      <svg viewBox={viewBox} width={size} height={size}>
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={strokeWidth}
          style={{ transform: "rotate(-90deg)", transformOrigin: `${cx}px ${cy}px` }}
        />
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          style={{
            transform: "rotate(-90deg)",
            transformOrigin: `${cx}px ${cy}px`,
            ...ringStyle,
          }}
        />
        {showPercent && (
          <text
            x={cx}
            y={cy + 5}
            textAnchor="middle"
            fontSize={Math.max(10, size / 6)}
            fontWeight="700"
            fill="#111"
          >
            {Math.round(percent)}%
          </text>
        )}
      </svg>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em", color: "#6b7280", marginBottom: 2 }}>
          {label}
        </div>
        {subLabel && (
          <div style={{ fontSize: 9, color: "#9ca3af" }}>{subLabel}</div>
        )}
      </div>
    </div>
  );
}
