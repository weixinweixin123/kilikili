import type { StudyLine } from './LyricStudy';

export type Point = { x: number; y: number };
type Anchor = Point & { line: string; word?: string; offset?: Point; wordHeight?: number; marginWidth?: number };
export type Mark = {
  id: string;
  anchor: Anchor;
  color: string;
  size: number;
} & ({ kind: 'text'; text: string } | { kind: 'pen' | 'marker'; path: string });

let connection: Promise<IDBDatabase> | undefined;
async function database() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('kilikili-study-ink', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('songs');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  try { return await connection; }
  catch (error) { connection = undefined; throw error; }
}

export async function loadInk(song: string) {
  const db = await database();
  return new Promise<Mark[]>((resolve, reject) => {
    const request = db.transaction('songs').objectStore('songs').get(song);
    request.onsuccess = () => resolve(request.result ?? []);
    request.onerror = () => reject(request.error);
  });
}

export async function inkKeys() {
  const db = await database();
  return new Promise<IDBValidKey[]>((resolve, reject) => {
    const request = db.transaction('songs').objectStore('songs').getAllKeys();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveInk(song: string, marks: Mark[]) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('songs', 'readwrite');
    const store = transaction.objectStore('songs');
    if (marks.length) store.put(marks, song);
    else store.delete(song);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

function wordBoxes(row: Element) {
  return Array.from(row.querySelectorAll<HTMLElement>('[data-study-word]'), element => {
    const rect = element.getBoundingClientRect();
    const height = element.querySelector('.study-aligned-original')?.getBoundingClientRect().height || rect.height;
    return { key: element.dataset.studyWord!, rect, height };
  });
}

// Share one layout snapshot for a group move or resize.
export function anchorLookup(page: HTMLElement, lines: StudyLine[]) {
  const bounds = page.getBoundingClientRect();
  const rows = page.querySelectorAll<HTMLElement>('[data-lyric-index]');
  const rects: DOMRect[] = [];
  const boxes: ReturnType<typeof wordBoxes>[] = [];
  const rect = (i: number) => rects[i] ??= rows[i].getBoundingClientRect();
  return (point: Point) => {
    const x = point.x + bounds.left;
    const y = point.y + bounds.top;
    let low = 0, high = rows.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (rect(mid).bottom < y) low = mid + 1;
      else high = mid;
    }
    return lineAnchor(lines[low].id, x, y, rect(low), boxes[low] ??= wordBoxes(rows[low]));
  };
}

function lineAnchor(line: string, x: number, y: number, box: DOMRect, words: ReturnType<typeof wordBoxes>) {
  const anchor: Anchor = { line, x: (x - box.left) / box.width, y: (y - box.top) / box.height };
  let nearest = 14;
  for (const { key, rect, height } of words) {
    const distance = Math.hypot(Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom));
    if (distance >= nearest) continue;
    nearest = distance;
    anchor.word = key;
    if (height > 0) anchor.wordHeight = height;
    anchor.offset = { x: x - rect.left - rect.width / 2, y: y - rect.top };
  }
  if (words.length && words.every(({ rect }) => x > rect.right + 14)) anchor.marginWidth = box.width;
  return anchor;
}

export function locateInk(page: HTMLElement, lines: StudyLine[], marks: Mark[], cache: WeakMap<Mark, Point>) {
  const bounds = page.getBoundingClientRect();
  const rows = page.querySelectorAll<HTMLElement>('[data-lyric-index]');
  const indices = new Map(lines.map((line, index) => [line.id, index]));
  const boxes = new Map<string, ReturnType<typeof wordBoxes>>();
  const rowRects = new Map<number, DOMRect>();
  const positions = new Map<string, Point>();
  for (const mark of marks) {
    const { id, anchor, kind, size } = mark;
    const cached = cache.get(mark);
    if (cached) {
      positions.set(id, cached);
      continue;
    }
    const index = indices.get(anchor.line);
    if (index === undefined) continue;
    const row = rows[index];
    const rect = rowRects.get(index) ?? row.getBoundingClientRect();
    rowRects.set(index, rect);
    let x = rect.left + rect.width * anchor.x;
    let y = rect.top + rect.height * anchor.y;
    const textWidth = kind === 'text' ? Math.min(16, Math.max(1, Array.from(mark.text).length)) * size : 0;
    const marginNote = kind === 'text' && anchor.marginWidth;
    if (anchor.word || marginNote) {
      if (!boxes.has(anchor.line)) boxes.set(anchor.line, wordBoxes(row));
      const words = boxes.get(anchor.line)!;
      const word = words.find(box => box.key === anchor.word);
      if (word && anchor.offset) {
        const scale = anchor.wordHeight && word.height ? word.height / anchor.wordHeight : 1;
        x = word.rect.left + word.rect.width / 2 + anchor.offset.x * scale;
        y = word.rect.top + anchor.offset.y * scale;
      } else if (kind === 'text' && marginNote) {
        // A wider font can consume the margin without resizing the window.
        // Prefer free space beside the same line, then beside its last wrap.
        const right = rect.right - textWidth - 10;
        const openX = (top: number) => Math.max(rect.left + 10, ...words
          .filter(({ rect: r }) => r.bottom > top && r.top < top + size * 1.4)
          .map(({ rect: r }) => r.right + 10));
        const left = openX(y);
        if (left > right && words.length) {
          const last = words[words.length - 1].rect;
          y = last.top;
          if (openX(y) > right) {
            // Short margin reminders fit beneath the time on compact pages.
            const stamp = row.querySelector('.study-timestamp')?.getBoundingClientRect();
            if (stamp && stamp.width >= textWidth && stamp.bottom + size * 1.4 < rect.bottom) {
              x = stamp.left + (stamp.width - textWidth) / 2;
              y = stamp.bottom;
            } else {
              x = Math.max(rect.left + 8, right);
              y = last.bottom + 1;
            }
          } else x = Math.min(right, Math.max(openX(y), x));
        } else x = Math.min(right, Math.max(left, x));
      }
    }
    if (kind === 'text') x = Math.max(bounds.left, Math.min(x, bounds.right - textWidth));
    const point = { x: x - bounds.left, y: y - bounds.top };
    positions.set(id, point);
    cache.set(mark, point);
  }
  return positions;
}

export function strokeCenter(points: Point[]) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

export function strokePath(points: Point[], origin: Point) {
  const pair = (p: Point) => `${(p.x - origin.x).toFixed(1)} ${(p.y - origin.y).toFixed(1)}`;
  let path = 'M' + pair(points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    path += 'Q' + pair(a) + ' ' + pair({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  return path + 'L' + pair(points[points.length - 1]);
}
