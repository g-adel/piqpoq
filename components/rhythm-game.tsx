'use client';
import { useEffect, useRef } from 'react';
import { mountGame } from '@/lib/game/controller';
export default function RhythmGame() {
  const root = useRef<HTMLElement>(null);
  useEffect(() => { if (root.current) return mountGame(root.current); }, []);
  return (
    <main ref={root} className="game" aria-label="PIQPOQ rhythm runner">
      <svg className="track" viewBox="0 0 600 900" aria-label="Five walled lanes with slanted deflectors and flat panes" role="img">
        <g data-lanes fill="none">
          {[50, 150, 250, 450, 550].map(x => <path key={x} className="lane-wall" d={`M${x} 0V900`} />)}
          <path className="lane-wall" d="M350 0V295M350 395V900" />
        </g>
        <g data-marks />
        <g data-gates stroke="#f05bdd" strokeWidth="3" strokeLinecap="round" fill="none">
          <path d="M250 395 L350 295 M350 395 L450 295" />
          <path d="M300 345 H400" strokeWidth="1" opacity=".2" />
        </g>
        <g data-trail />
        <g data-impact />
        <g data-player transform="translate(300 675)"><path d="M0 -19.5 L13.5 15 L0 9 L-13.5 15 Z" fill="#b6f8ff" /></g>
      </svg>
      <header className="hud">
        <div className="score"><span>GATES</span><output data-score aria-label="Gates cleared">00</output></div>
        <div className="hud-actions">
          <button className="icon-button" data-mute aria-label="Mute sound" aria-pressed="false" title="Mute sound">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4Z M15 8q5 4 0 8 M18 5q8 7 0 14" /><path data-mute-line d="M3 3 21 21" visibility="hidden" /></svg>
          </button>
          <button className="icon-button" data-pause aria-label="Pause game" title="Pause (Esc)" hidden>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
          </button>
        </div>
      </header>
      <section className="overlay" data-overlay aria-labelledby="game-title">
        <p className="eyebrow" data-eyebrow>140 BPM · FIVE LANES</p>
        <h1 id="game-title" data-title>PIQPOQ</h1>
        <p className="instructions" data-instructions>Hold a direction into each slanted deflector.<br />Hold both to buzz through flat panes.</p>
        <button className="start-button" data-start>Start run <span aria-hidden="true">↗</span></button>
        <span className="key-hint">Arrow keys · mouse buttons · touch halves</span>
      </section>
      <div className="count-in" data-count-in hidden />
      <div className="input-hints" aria-hidden="true">
        <div className="input-hint" data-left><b>←</b><span>HOLD LEFT</span></div>
        <div className="input-hint" data-right><span>HOLD RIGHT</span><b>→</b></div>
      </div>
      <p className="audio-notice" data-audio-notice hidden />
      <p className="sr-only">Hold the left or right arrow key, mouse button, or half of the touchscreen. Hold exactly one direction when you reach a slanted deflector, and both directions to break through a flat pane. Press Escape to pause.</p>
      <p className="sr-only" role="status" data-status />
    </main>
  );
}
