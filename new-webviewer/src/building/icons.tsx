const PATHS = {
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9l8-4.5M12 12L4 7.5M12 12v9',
  plan: 'M3 5h18v14H3V5Zm8 0v6m0 4v4M3 12h4m4-1h10',
  overview: 'M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z',
  layers: 'M12 3l9 5-9 5-9-5 9-5Zm-9 9l9 5 9-5M3 16l9 5 9-5',
  copy: 'M9 9h11v11H9V9Zm-4 6H4V4h11v1',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  lock: 'M6 11h12v9H6v-9Zm2 0V8a4 4 0 0 1 8 0v3',
  unlock: 'M6 11h12v9H6v-9Zm2 0V8a4 4 0 0 1 7.5-2',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  eyeOff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3 3.8M6.5 6.6A16 16 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 5-1.4',
  undo: 'M4 9h10a6 6 0 0 1 0 12h-3M4 9l5-5M4 9l5 5',
  redo: 'M20 9H10a6 6 0 0 0 0 12h3M20 9l-5-5M20 9l-5 5',
  play: 'M7 4l13 8-13 8V4Z',
  send: 'M12 20V5m0 0L6 11m6-6l6 6',
  door: 'M5 21h14M7 21V4h10v17M14 12v1',
  link: 'M9 15l6-6M10.5 6.5l1.8-1.8a4.2 4.2 0 0 1 6 6L16.5 12.5M13.5 17.5l-1.8 1.8a4.2 4.2 0 0 1-6-6L7.5 11.5',
  cursor: 'M5 3l14 8-6 2-3 6L5 3Z',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  grid: 'M4 4h16v16H4V4Zm0 5.3h16M4 14.7h16M9.3 4v16M14.7 4v16',
  guide: 'M12 3v18M6 8h4M6 16h4M14 8h4M14 16h4',
  crop: 'M6 2v16h16M2 6h16v16',
  star: 'M12 3l2.7 5.8 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3.1 1.2-6.2L3 9.6l6.3-.8L12 3Z',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  warn: 'M12 4l9 16H3L12 4Zm0 6v5m0 2.5v.01',
  walk: 'M13 4.5a1 1 0 1 0 0-.01M10 21l2-6-2.5-2.5L11 8l3 1.5 2 2.5M12 15l3 2 1 4M11 8L8 10v3',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5H5V6h5',
  stairs: 'M4 20h4v-4h4v-4h4V8h4V4',
} as const;

export type IconName = keyof typeof PATHS;

export const Icon = ({ name, size = 16 }: { name: IconName; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);
