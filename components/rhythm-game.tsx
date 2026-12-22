'use client';
import { useEffect, useRef } from 'react';
import { mountGame } from '@/lib/game/controller';

/** The name, built from the track's own parts: walls, rings, and a deflector for each Q's tail. */
function Wordmark() {
  const ring = <circle cx="36" cy="36" r="28.5" />;
  const q = <>{ring}<path className="wordmark-cut" d="M36 36 78 78" /><path className="wordmark-edge" d="M43 43 75 75" /></>;
  const p = <path d="M7.5 72V7.5H27a16 16 0 0 1 0 32H7.5" />;
  return (
    <svg className="wordmark" viewBox="0 0 402 80" role="img" aria-label="PIQPOQ">
      <g>{p}</g>
      <path d="M69.5 0V72" />
      <g transform="translate(89)">{q}</g>
      <g transform="translate(177)">{p}</g>
      <g transform="translate(239)">{ring}</g>
      <g transform="translate(323)">{q}</g>
    </svg>
  );
}

export default function RhythmGame() {
  const root = useRef<HTMLElement>(null);
  useEffect(() => { if (root.current) return mountGame(root.current); }, []);
  return (
    <main ref={root} className="game" aria-label="PIQPOQ rhythm runner">
      <canvas className="track" role="img" aria-label="Five walled lanes with slanted deflectors and flat panes" />
      <header className="hud">
        <div className="score"><span>Gates</span><output data-score aria-label="Gates cleared">00</output></div>
        <div className="hud-actions">
          <button className="icon-button" data-mute aria-label="Mute sound" aria-pressed="false" title="Mute sound">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path className="icon-solid" d="M12 4 6.5 8.5H2.5v7h4L12 20Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9.2 9.2 0 0 1 0 13" /><path data-mute-line d="M3 3 21 21" visibility="hidden" /></svg>
          </button>
          <button className="icon-button" data-pause aria-label="Pause game" title="Pause (Esc)" hidden>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path className="icon-solid" d="M6 4h4v16H6ZM14 4h4v16h-4Z" /></svg>
          </button>
        </div>
      </header>
      <section className="overlay" data-overlay aria-labelledby="game-title">
        <p className="eyebrow" data-eyebrow>140 BPM, five lanes</p>
        <h1 id="game-title" data-title><Wordmark /></h1>
        <p className="instructions" data-instructions>Hold a direction into each slanted deflector.<br />Hold both to buzz through flat panes.</p>
        <button className="start-button" data-start>Start run</button>
        <span className="key-hint">Arrow keys, mouse buttons or touch</span>
      </section>
      <div className="count-in" data-count-in hidden />
      <div className="input-hints" aria-hidden="true">
        <div className="input-hint" data-left><svg viewBox="0 0 24 24"><path d="M19 3v18L5 12Z" /></svg><span>Hold left</span></div>
        <div className="input-hint" data-right><svg viewBox="0 0 24 24"><path d="M5 3v18l14-9Z" /></svg><span>Hold right</span></div>
      </div>
      <p className="audio-notice" data-audio-notice hidden />
      <p className="sr-only">Hold the left or right arrow key, mouse button, or half of the touchscreen. Hold exactly one direction when you reach a slanted deflector, and both directions to break through a flat pane. Press Escape to pause.</p>
      <p className="sr-only" role="status" data-status />
    </main>
  );
}
