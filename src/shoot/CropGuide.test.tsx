import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CropGuide } from './CropGuide';
import type { CropIssue, Edge, Joint } from './pose';

const cut = (joint: Joint, edge: Edge): CropIssue => ({ joint, edge, at: { x: 0.5, y: 1 }, span: [0.4, 0.6] });
const drawing = (now: string, stop: string) =>
  screen.getByRole('img', { name: `Drawing of a whole person: the red line ${now} is where the edge is now; the dashed line ${stop} is where to stop.` });

it('draws where a bottom edge is now and where to stop, with the part the photo left out pale', () => {
  render(<CropGuide issue={cut('waist', 'bottom')} />);
  const figure = drawing('at the waist', 'at mid-thigh');
  expect([...figure.querySelectorAll('text')].map((t) => t.textContent)).toEqual(['Now', 'Stop']);
  // The figure twice: all of it, faded, and the part above the cut, solid.
  expect(figure.querySelector('.left-out')).not.toBeNull();
  expect(figure.querySelector('.in-photo')?.getAttribute('clip-path')).toMatch(/^url\(#.+-kept\)$/);
  expect(figure.querySelector('path.arrow')).not.toBeNull();
});

it('draws a side edge across the body, mirrored for the left edge', () => {
  const { unmount } = render(<CropGuide issue={cut('half', 'right')} />);
  expect(drawing('through the middle of the body', 'past the far side of the body').querySelector('svg > g')?.getAttribute('transform')).toBeNull();
  unmount();
  render(<CropGuide issue={cut('elbow', 'left')} />);
  expect(drawing('through an elbow', 'a little past it').querySelector('svg > g')?.getAttribute('transform')).toMatch(/^matrix\(-1 0 0 1 /);
});

it('leaves the words alone when there is no drawing that fits: a top edge, or a body lying across the frame', () => {
  expect(render(<CropGuide issue={cut('waist', 'top')} />).container.firstChild).toBeNull();
  expect(render(<CropGuide issue={cut('knees', 'right')} />).container.firstChild).toBeNull();
});
