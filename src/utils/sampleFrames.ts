export interface SampleFramePreset {
  id: string;
  label: string;
  profileId: string;
  description: string;
  renderDataUrl: () => string;
}

function createCanvas(width = 1280, height = 720): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function renderYouTubeTutorialFrame(): string {
  const [canvas, ctx] = createCanvas(1280, 720);

  // Video player background (crisp dark editor inside a YouTube player frame)
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 1280, 720);

  // Subtle top video header bar
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, 0, 1280, 76);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '600 28px "Plus Jakarta Sans", Arial, sans-serif';
  ctx.fillText('React Hooks Tutorial: Custom Clipboard Hook', 44, 48);

  // Light code panel so OCR reads every line crisply
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(64, 116, 1152, 476);

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(64, 116, 1152, 54);
  ctx.fillStyle = '#334155';
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.fillText('useClipboard.ts', 92, 151);

  const lines = [
    'export async function copySnippet(text: string) {',
    '  await navigator.clipboard.writeText(text);',
    '  return { copied: true, length: text.length };',
    '}',
    '',
    'const result = await copySnippet("Hello ClipLens");',
    'console.log("Saved to clipboard:", result.length);',
  ];

  ctx.fillStyle = '#0F172A';
  ctx.font = '500 30px "JetBrains Mono", monospace';
  lines.forEach((line, index) => {
    ctx.fillText(line, 92, 232 + index * 48);
  });

  // Simulated YouTube player scrubber bar at bottom
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, 636, 1280, 84);
  ctx.fillStyle = '#475569';
  ctx.fillRect(44, 654, 1192, 6);
  ctx.fillStyle = '#EF4444';
  ctx.fillRect(44, 654, 460, 6);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 22px Arial, sans-serif';
  ctx.fillText('08:14 / 21:40   •   1080p HD', 44, 696);

  return canvas.toDataURL('image/png');
}

function renderLectureSlideFrame(): string {
  const [canvas, ctx] = createCanvas(1280, 720);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1280, 720);

  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(0, 118, 1280, 2);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 44px "Plus Jakarta Sans", Arial, sans-serif';
  ctx.fillText('Distributed Systems — Consensus Basics', 80, 82);

  const bullets = [
    '1. Safety: All honest nodes agree on the same value.',
    '2. Liveness: Every valid proposal eventually finishes.',
    '3. Quorum: Requires at least (N / 2) + 1 votes.',
    '4. Heartbeat Interval: 150ms default leader timeout.',
  ];

  ctx.fillStyle = '#1E293B';
  ctx.font = '500 34px Arial, sans-serif';
  bullets.forEach((line, index) => {
    ctx.fillText(line, 88, 224 + index * 96);
  });

  ctx.fillStyle = '#64748B';
  ctx.font = '500 24px Arial, sans-serif';
  ctx.fillText('CS 410 Lecture 07 — Slide 14 of 32', 88, 654);

  return canvas.toDataURL('image/png');
}

function renderTerminalCommandsFrame(): string {
  const [canvas, ctx] = createCanvas(1280, 720);

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 1280, 720);

  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, 0, 1280, 64);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 24px "JetBrains Mono", monospace';
  ctx.fillText('Terminal — Release Deployment Checklist', 44, 41);

  const commands = [
    '$ git checkout -b release/v2.4',
    '$ npm ci && npm run build',
    '$ docker build -t app-server:2.4 .',
    '$ docker compose up -d --wait',
    'Service listening on http://localhost:3000',
  ];

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '500 34px "JetBrains Mono", monospace';
  commands.forEach((line, index) => {
    ctx.fillText(line, 64, 176 + index * 92);
  });

  return canvas.toDataURL('image/png');
}

export const SAMPLE_FRAMES: SampleFramePreset[] = [
  {
    id: 'sample-youtube',
    label: 'YouTube Tutorial',
    profileId: 'youtube',
    description: 'Code snippet from a paused video player',
    renderDataUrl: renderYouTubeTutorialFrame,
  },
  {
    id: 'sample-slide',
    label: 'Lecture Slide',
    profileId: 'slides',
    description: 'Bullet notes from a shared presentation',
    renderDataUrl: renderLectureSlideFrame,
  },
  {
    id: 'sample-terminal',
    label: 'Terminal Output',
    profileId: 'terminal',
    description: 'Dark-mode shell commands (tests auto-invert)',
    renderDataUrl: renderTerminalCommandsFrame,
  },
];
