import React, { useEffect, useRef, useState } from 'react';
import { SplitLayoutMode } from '../types';

export interface SplitPaneItem {
  id: string;
  node: React.ReactNode;
}

interface ResizableSplitPanesProps {
  tabId: string;
  layout: SplitLayoutMode;
  items: SplitPaneItem[];
}

interface ResizableAxisGroupProps {
  cacheKey: string;
  direction: 'row' | 'col';
  items: SplitPaneItem[];
}

const MIN_PANE_PCT = 16;

// Conserva le proporzioni ridimensionate per ogni scheda durante il cambio tab
const splitRatioCache = new Map<string, number[]>();

function makeEqualRatios(count: number): number[] {
  if (count <= 0) return [];
  const base = 100 / count;
  return Array.from({ length: count }, () => base);
}

const ResizableAxisGroup: React.FC<ResizableAxisGroupProps> = ({
  cacheKey,
  direction,
  items,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const fullKey = `${cacheKey}:${items.length}`;

  const [ratios, setRatios] = useState<number[]>(
    () => splitRatioCache.get(fullKey) || makeEqualRatios(items.length)
  );
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);

  useEffect(() => {
    const cached = splitRatioCache.get(fullKey);
    if (cached && cached.length === items.length) {
      setRatios(cached);
    } else {
      const equal = makeEqualRatios(items.length);
      splitRatioCache.set(fullKey, equal);
      setRatios(equal);
    }
  }, [fullKey, items.length]);

  const startResize = (dividerIdx: number, e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const axisSize = direction === 'row' ? rect.width : rect.height;
    if (axisSize <= 0) return;

    const startCoord = direction === 'row' ? e.clientX : e.clientY;
    const startRatios = ratios.length === items.length ? [...ratios] : makeEqualRatios(items.length);
    const pairTotal = startRatios[dividerIdx] + startRatios[dividerIdx + 1];

    setDraggingIndex(dividerIdx);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = direction === 'row' ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';

    const handleMove = (moveEvent: PointerEvent) => {
      const currentCoord = direction === 'row' ? moveEvent.clientX : moveEvent.clientY;
      const deltaPct = ((currentCoord - startCoord) / axisSize) * 100;

      const minBound = Math.min(MIN_PANE_PCT, pairTotal / 2);
      const maxBound = pairTotal - minBound;
      const nextFirst = Math.max(
        minBound,
        Math.min(maxBound, startRatios[dividerIdx] + deltaPct)
      );
      const nextSecond = pairTotal - nextFirst;

      const updated = [...startRatios];
      updated[dividerIdx] = nextFirst;
      updated[dividerIdx + 1] = nextSecond;

      splitRatioCache.set(fullKey, updated);
      setRatios(updated);
    };

    const handleUp = () => {
      setDraggingIndex(null);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleResetEqual = () => {
    const equal = makeEqualRatios(items.length);
    splitRatioCache.set(fullKey, equal);
    setRatios(equal);
  };

  const isRow = direction === 'row';
  const effectiveRatios =
    ratios.length === items.length ? ratios : makeEqualRatios(items.length);

  return (
    <div
      ref={containerRef}
      className={`h-full w-full flex min-w-0 min-h-0 ${isRow ? 'flex-row' : 'flex-col'}`}
    >
      {items.map((item, idx) => (
        <React.Fragment key={item.id}>
          <div
            style={{ flex: `${effectiveRatios[idx]} 1 0%` }}
            className="min-w-0 min-h-0 h-full w-full overflow-hidden"
          >
            {item.node}
          </div>

          {idx < items.length - 1 && (
            <div
              role="separator"
              aria-orientation={isRow ? 'vertical' : 'horizontal'}
              title="Trascina per ridimensionare · Doppio clic per 50/50"
              onPointerDown={(e) => startResize(idx, e)}
              onDoubleClick={handleResetEqual}
              className={`group shrink-0 flex items-center justify-center select-none touch-none ${
                isRow
                  ? 'w-2.5 cursor-col-resize py-2'
                  : 'h-2.5 cursor-row-resize px-2'
              }`}
            >
              <div
                className={`rounded-full transition-colors ${
                  isRow ? 'w-[3px] h-full' : 'h-[3px] w-full'
                } ${
                  draggingIndex === idx
                    ? 'bg-[#4CC2FF]'
                    : 'bg-[#242E42] group-hover:bg-[#4CC2FF]/80'
                }`}
              />
            </div>
          )}
        </React.Fragment>
      ))}
    </div>
  );
};

export const ResizableSplitPanes: React.FC<ResizableSplitPanesProps> = ({
  tabId,
  layout,
  items,
}) => {
  if (items.length === 0) return null;

  if (items.length === 1) {
    return <div className="h-full w-full min-w-0 min-h-0">{items[0].node}</div>;
  }

  // Split alto/basso (2, 3 o 4 pannelli impilati con barre orizzontali ridimensionabili)
  if (layout === 'split-horizontal') {
    return (
      <ResizableAxisGroup
        cacheKey={`${tabId}:h`}
        direction="col"
        items={items}
      />
    );
  }

  // Split destra/sinistra (2 pannelli con barra verticale ridimensionabile)
  if (items.length === 2) {
    return (
      <ResizableAxisGroup
        cacheKey={`${tabId}:v2`}
        direction="row"
        items={items}
      />
    );
  }

  // Griglia 2x2 per 3 o 4 pannelli: barra orizzontale centrale + barre verticali per riga
  const topRowItems = items.slice(0, 2);
  const bottomRowItems = items.slice(2);

  return (
    <ResizableAxisGroup
      cacheKey={`${tabId}:grid-rows`}
      direction="col"
      items={[
        {
          id: `${tabId}-row-top`,
          node: (
            <ResizableAxisGroup
              cacheKey={`${tabId}:grid-top`}
              direction="row"
              items={topRowItems}
            />
          ),
        },
        {
          id: `${tabId}-row-bottom`,
          node:
            bottomRowItems.length === 1 ? (
              bottomRowItems[0].node
            ) : (
              <ResizableAxisGroup
                cacheKey={`${tabId}:grid-bottom`}
                direction="row"
                items={bottomRowItems}
              />
            ),
        },
      ]}
    />
  );
};
