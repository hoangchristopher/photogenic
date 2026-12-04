import { act, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GuidanceMap } from './GuidanceMap';
import { readGuidance } from './guidance';
import { hasMap, MapPanel } from './parts';

it('offers the map only when the move depends on what is outside the frame', () => {
  expect(hasMap(readGuidance({ direction: 'left', reason: 'Clear the tree.' }))).toBe(true);
  expect(hasMap(readGuidance({ direction: 'raise', reason: 'More sky.' }))).toBe(true);
  expect(hasMap(readGuidance({ direction: 'closer', reason: 'Fill the frame.' }))).toBe(false);
  expect(hasMap(readGuidance({ direction: 'hold', reason: 'It works.' }))).toBe(false);
  expect(hasMap(readGuidance({ direction: 'left', reason: 'Clear the tree.', checks: { focus: 'ok', exposure: 'ok', level: 'tilted', themes: [] } }))).toBe(false);
});

it('Map view describes the view, the subject step, and that positions are estimates', () => {
  const g = readGuidance({ direction: 'raise', reason: 'More sky.', subject: { step: 'closer' } });
  render(<GuidanceMap guidance={g} />);
  expect(screen.getByRole('img', { name: /^Side view: Raise the camera\. The subject steps toward you\. Positions and distances are estimates/ })).toBeInTheDocument();
});

it('scales a short map down instead of cutting it off, and keeps the distance in the scene estimates', () => {
  let onResize: ResizeObserverCallback;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { onResize = callback; }
    observe() {}
    disconnect() {}
  });
  const guidance = readGuidance({ direction: 'back', reason: 'Include more of the room.', scene: { subject_distance_m: 3.5 } });
  render(<MapPanel guidance={guidance} tag={null} onHide={() => {}} />);
  const resizeMap = (height: number) => {
    act(() => onResize(
      [{ contentRect: new DOMRect(0, 0, 360, height) } as ResizeObserverEntry],
      {} as ResizeObserver,
    ));
  };

  const map = screen.getByRole('img');
  const facts = screen.getByRole('list', { name: 'Scene, estimated from your last shot' });
  // A sideways phone under Safari's bar: drawn at the 176px minimum, shown at 132px.
  resizeMap(132);
  const svg = map.querySelector('svg')!;
  expect(svg).toHaveAttribute('height', '132');
  expect(svg.getAttribute('viewBox')).toBe('0 0 480 176');
  expect(within(map).getByText('≈ 3.5 m')).toBeInTheDocument();
  expect(within(facts).getByText(/3\.5 m away/)).toBeInTheDocument();

  // Room enough: drawn at true size.
  resizeMap(192);
  expect(map.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 360 192');
  expect(within(map).getByText('≈ 3.5 m')).toBeInTheDocument();
});
