import { describe, it, expect } from 'vitest';
import {
  authorSetTickInterval,
  GANTT_TICK_LADDER,
  ganttSpanMs,
  isGanttSource,
  isGanttSvg,
  labelsOverlap,
  labelsThatFit,
  MIN_LABEL_GAP_PX,
  pickTickInterval,
  widthForLabels,
} from './gantt-ticks';

describe('labelsOverlap', () => {
  it('counts labels closer than the gap as overlapping', () => {
    expect(labelsOverlap([{ left: 0, right: 50 }, { left: 52, right: 100 }])).toBe(true);
    expect(labelsOverlap([{ left: 0, right: 50 }, { left: 50 + MIN_LABEL_GAP_PX, right: 100 }])).toBe(false);
  });

  it('passes spaced labels', () => {
    expect(labelsOverlap([{ left: 0, right: 50 }, { left: 80, right: 130 }, { left: 160, right: 210 }])).toBe(false);
  });

  it('sorts the labels first', () => {
    expect(labelsOverlap([{ left: 160, right: 210 }, { left: 0, right: 50 }, { left: 80, right: 130 }])).toBe(false);
    expect(labelsOverlap([{ left: 100, right: 150 }, { left: 0, right: 50 }, { left: 40, right: 90 }])).toBe(true);
  });

  it('takes a gap of its own', () => {
    expect(labelsOverlap([{ left: 0, right: 50 }, { left: 52, right: 100 }], 0)).toBe(false);
  });

  it('finds nothing to overlap in no labels or one', () => {
    expect(labelsOverlap([])).toBe(false);
    expect(labelsOverlap([{ left: 0, right: 50 }])).toBe(false);
  });
});

describe('authorSetTickInterval', () => {
  it('sees a tickInterval line in the diagram text', () => {
    expect(authorSetTickInterval('gantt\n    dateFormat YYYY-MM-DD\n    tickInterval 1week\n    A :a, 2026-01-01, 3d')).toBe(true);
  });

  it('sees gantt.tickInterval in a kept init block', () => {
    expect(authorSetTickInterval('%%{init: {"gantt":{"tickInterval":"1day"}}}%%\ngantt\n    A :a, 2026-01-01, 3d')).toBe(true);
    expect(authorSetTickInterval("%%{init: { 'gantt': { 'tickInterval': '1day' } } }%%\ngantt")).toBe(true);
  });

  it('sees gantt.tickInterval in front matter config', () => {
    expect(authorSetTickInterval('---\nconfig:\n  gantt:\n    tickInterval: 1month\n---\ngantt\n    A :a, 2026-01-01, 3d')).toBe(true);
  });

  it('finds none in a plain Gantt or other gantt keys', () => {
    expect(authorSetTickInterval('gantt\n    dateFormat YYYY-MM-DD\n    A :a, 2026-01-01, 3d')).toBe(false);
    expect(authorSetTickInterval('%%{init: {"gantt":{"useWidth":720}}}%%\ngantt')).toBe(false);
    expect(authorSetTickInterval('---\ntitle: Plan\nconfig:\n  gantt:\n    useWidth: 720\n---\ngantt')).toBe(false);
  });

  it('ignores an init block Mermaid would ignore', () => {
    expect(authorSetTickInterval('%%{init: {"gantt":{"tickInterval":"1day"}}%%\ngantt')).toBe(false);
  });
});

describe('isGanttSource', () => {
  it('finds the gantt keyword after front matter, init blocks and comments, as Mermaid does', () => {
    expect(isGanttSource('gantt\n    A :a, 2026-01-01, 30d')).toBe(true);
    expect(isGanttSource('  gantt')).toBe(true);
    expect(isGanttSource('---\ntitle: Plan\n---\ngantt\n')).toBe(true);
    expect(isGanttSource('%%{init: {"theme": "dark"}}%%\n%% a note\ngantt\n')).toBe(true);
    expect(isGanttSource('%%{init: {\n  "theme": "dark"\n}}%% gantt\n')).toBe(true);
  });

  it('finds no Gantt in other diagrams, or in the word further down', () => {
    expect(isGanttSource('graph TD; A-->B')).toBe(false);
    expect(isGanttSource('ganttish')).toBe(false);
    expect(isGanttSource('flowchart TD\n  gantt --> B')).toBe(false);
    expect(isGanttSource('---\nconfig:\n  gantt:\n    useWidth: 720\n---\ngraph TD; A-->B')).toBe(false);
    expect(isGanttSource('%% gantt\ngraph TD; A-->B')).toBe(false);
  });
});

describe('isGanttSvg', () => {
  it('reads the root role', () => {
    expect(isGanttSvg('<svg id="d" aria-roledescription="gantt" viewBox="0 0 10 10"><g></g></svg>')).toBe(true);
    expect(isGanttSvg('<svg id="d" aria-roledescription="flowchart-v2"><g aria-roledescription="gantt"></g></svg>')).toBe(false);
  });
});

describe('GANTT_TICK_LADDER', () => {
  it('runs from an hour to a year', () => {
    expect(GANTT_TICK_LADDER).toEqual(['1hour', '2hour', '3hour', '6hour', '12hour', '1day', '2day', '3day', '4day', '1week', '2week', '1month', '3month', '6month', '12month']);
  });
});

describe('labelsThatFit', () => {
  it('counts the widest label plus the gap', () => {
    expect(labelsThatFit(480, 60)).toBe(7);
    expect(labelsThatFit(480, 116)).toBe(4);
    expect(labelsThatFit(100, 200)).toBe(0);
  });
});

describe('widthForLabels', () => {
  /** `count` labels `wide` px wide, `pitch` px apart. */
  const even = (count: number, wide: number, pitch: number) =>
    Array.from({ length: count }, (_, i) => ({ left: i * pitch, right: i * pitch + wide }));

  it('widens the column by what the most crowded axis lacks', () => {
    // 10 × (60 + 4) = 640 px of labels on a 400 px axis.
    expect(widthForLabels(616, [{ width: 400, spans: even(10, 60, 40) }])).toBe(Math.ceil(1.6 * 616));
    expect(widthForLabels(616, [{ width: 400, spans: even(5, 60, 80) }, { width: 400, spans: even(10, 60, 40) }])).toBe(Math.ceil(1.6 * 616));
  });

  it('pulls apart the closest pair when the labels would fit on average', () => {
    // 4 × 64 = 256 px fits 400, but two labels' centres are 50 px apart and need 64.
    const spans = [{ left: 0, right: 60 }, { left: 100, right: 160 }, { left: 150, right: 210 }, { left: 300, right: 360 }];
    expect(widthForLabels(616, [{ width: 400, spans }])).toBe(Math.ceil((64 / 50) * 616));
  });

  it('stops at twice the column, past which the labels stay as crowded as the author made them', () => {
    // 3.2 columns' worth of labels, as a six-month chart with weekly dates needs.
    expect(widthForLabels(616, [{ width: 466, spans: even(27, 56, 17) }])).toBe(2 * 616);
    expect(widthForLabels(616, [{ width: 100, spans: [{ left: 0, right: 60 }, { left: 0, right: 60 }] }])).toBe(2 * 616);
  });
});

describe('pickTickInterval', () => {
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;

  it('picks the shortest interval whose ticks fit', () => {
    expect(pickTickInterval(30 * DAY, 7)).toBe('1week');
    expect(pickTickInterval(30 * DAY, 16)).toBe('2day');
    expect(pickTickInterval(2 * DAY, 9)).toBe('6hour');
    expect(pickTickInterval(2 * DAY, 30)).toBe('2hour');
    expect(pickTickInterval(3 * 365 * DAY, 7)).toBe('6month');
  });

  it('keeps a short chart\'s dates between two days and a week', () => {
    // R005: 16 days, 52 px YYYY-MM-DD labels on the 466 px axis of a 616 px column fit 8.
    expect(pickTickInterval(16 * DAY, labelsThatFit(466, 52))).toBe('3day');
    expect(pickTickInterval(16 * DAY, 5)).toBe('4day');
  });

  it('counts a year as 365 days and a month as 30', () => {
    expect(pickTickInterval(5 * 365 * DAY, 6)).toBe('12month');
    expect(pickTickInterval(180 * DAY, 3)).toBe('3month');
  });

  it('falls back to a year when nothing fits', () => {
    expect(pickTickInterval(20 * 365 * DAY, 3)).toBe('12month');
    expect(pickTickInterval(DAY, 0)).toBe('12month');
  });
});

describe('ganttSpanMs', () => {
  it('runs from the earliest start to the latest end', () => {
    const tasks = [
      { startTime: new Date(2026, 0, 5), endTime: new Date(2026, 0, 9) },
      { startTime: new Date(2026, 0, 1), endTime: new Date(2026, 0, 3) },
    ];
    expect(ganttSpanMs(tasks)).toBe(new Date(2026, 0, 9).getTime() - new Date(2026, 0, 1).getTime());
  });

  it('has no span without tasks or dates', () => {
    expect(ganttSpanMs([])).toBeNull();
    expect(ganttSpanMs(undefined)).toBeNull();
    expect(ganttSpanMs([{ startTime: 'soon', endTime: null }])).toBeNull();
  });
});
