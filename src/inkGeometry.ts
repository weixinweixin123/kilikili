import { strokePath, type Point } from './studyInk';
import type { Shape } from './InkToolbar';

// A new sample fixes just one more quadratic segment. Keep the unfinished tip separate.
export function createPreview() {
  let prefix = '';
  let last: Point | undefined;
  let samples = 0;
  const pair = (x: number, y: number) => x.toFixed(1) + ' ' + y.toFixed(1);
  return {
    append(point: Point) {
      if (!last) prefix = 'M' + pair(point.x, point.y);
      else if (samples > 1) {
        prefix += 'Q' + pair(last.x, last.y) + ' ' + pair((last.x + point.x) / 2, (last.y + point.y) / 2);
      }
      last = point;
      samples++;
    },
    path() { return last ? prefix + 'L' + pair(last.x, last.y) : ''; },
  };
}

export function drawPath(points: Point[], center: Point, shape?: Shape) {
  if (!shape) return strokePath(points, center);
  const first = points[0], last = points[points.length - 1];
  const x = first.x - center.x, y = first.y - center.y;
  const dx = last.x - first.x, dy = last.y - first.y;
  const pair = (a: number, b: number) => `${a.toFixed(1)} ${b.toFixed(1)}`;
  if (shape === 'oval') {
    const vertices = Array.from({ length: 65 }, (_, index) => {
      const angle = index * Math.PI / 32;
      return pair(x + dx * (1 + Math.cos(angle)) / 2, y + dy * (1 + Math.sin(angle)) / 2);
    });
    return 'M' + vertices.join('L');
  }
  const end = pair(x + dx, y + dy);
  const shaft = 'M' + pair(x, y) + 'L' + end;
  if (shape === 'line') return shaft;
  const angle = Math.atan2(dy, dx);
  const length = Math.min(15, Math.hypot(dx, dy) * .38);
  const wing = (a: number) => pair(x + dx - length * Math.cos(a), y + dy - length * Math.sin(a));
  return shaft + 'L' + wing(angle - .52) + 'L' + end + 'L' + wing(angle + .52);
}

// A diagonal drag selects a rectangle. Once the pointer bends away from the diagonal it becomes a freehand lasso.
export function selectionOutline(points: Point[]) {
  const first = points[0], last = points[points.length - 1];
  const dx = last.x - first.x, dy = last.y - first.y;
  const length = Math.hypot(dx, dy);
  if (length < 5 || points.some(p => Math.abs((p.x - first.x) * dy - (p.y - first.y) * dx) > length * 5)) return points;
  return [first, { x: last.x, y: first.y }, last, { x: first.x, y: last.y }, first];
}

export function insideLasso(points: Point[], x: number, y: number) {
  let inside = false;
  let previous = points[points.length - 1];
  for (const current of points) {
    if ((current.y > y) !== (previous.y > y) &&
      x < (previous.x - current.x) * (y - current.y) / (previous.y - current.y) + current.x) inside = !inside;
    previous = current;
  }
  return inside;
}

// Resample only the touched paths. Broken pieces keep their original position relative to the word.
export function sampleStroke(path: SVGPathElement) {
  const length = path.getTotalLength();
  const steps = Math.max(1, Math.min(16000, Math.ceil(length / 2)));
  return Array.from({ length: steps + 1 }, (_, index) => path.getPointAtLength(length * index / steps));
}

export function cutStroke(samples: (Point | null)[], cursor: Point, radius: number) {
  let changed = false;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i];
    if (p && (p.x - cursor.x) ** 2 + (p.y - cursor.y) ** 2 <= radius * radius) {
      samples[i] = null;
      changed = true;
    }
  }
  return changed;
}

export function strokePieces(samples: (Point | null)[]) {
  const paths: string[] = [];
  let segment: Point[] = [];
  for (const point of [...samples, null]) {
    if (point) segment.push(point);
    else if (segment.length) {
      paths.push(strokePath(segment, { x: 0, y: 0 }));
      segment = [];
    }
  }
  return paths;
}
