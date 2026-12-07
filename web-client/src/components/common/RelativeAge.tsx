import React from 'react';
import { useClockTick } from '../../hooks/useClockTick';
import { formatRelativeAge } from '../../utils/formatters';

interface RelativeAgeProps {
  iso: string | null | undefined;
  nowMs?: number;
  intervalMs?: number;
}

/**
 * Leaf timestamp display that subscribes to the shared clock ticker only when
 * an explicit `nowMs` override is not provided.
 */
export const RelativeAge: React.FC<RelativeAgeProps> = ({
  iso,
  nowMs,
  intervalMs = 1000
}) => {
  const tickedNow = useClockTick(nowMs === undefined && Boolean(iso), intervalMs);
  return <>{formatRelativeAge(iso, nowMs ?? tickedNow)}</>;
};
