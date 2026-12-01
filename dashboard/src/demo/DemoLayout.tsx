import { Outlet, Link, useLocation } from 'react-router-dom';
import {
  DEMO_SESSION_A_ID,
  DEMO_SESSION_B_ID,
  DEMO_MT_SESSION_A_ID,
  DEMO_MT_SESSION_B_ID,
} from './fixtures';

const COMPARE_HREF    = `/compare?a=${DEMO_SESSION_A_ID}&b=${DEMO_SESSION_B_ID}`;
const MT_COMPARE_HREF = `/compare?a=${DEMO_MT_SESSION_A_ID}&b=${DEMO_MT_SESSION_B_ID}`;

const CASE_STUDY_URL =
  'https://github.com/NoorAlAzzawi/SiliconScope-AI/blob/main/examples/matrix-traversal/WALKTHROUGH.md';

export default function DemoLayout() {
  const { pathname } = useLocation();

  return (
    <>
      <div className="demo-banner" role="note" aria-label="Demo mode notice">
        Demo mode — all data is synthetic sample data or a static fixture of a recorded
        experiment. No backend connection.
      </div>
      <nav className="app-nav" aria-label="Application navigation">
        <Link to="/" className="nav-link">Runs</Link>
        <Link to="/compare" className="nav-link">Compare</Link>
      </nav>
      {pathname === '/' && (
        <>
          {/* ── Synthetic scenario CTA ──────────────────────────────────────── */}
          <div className="demo-cta" role="region" aria-label="Demo quick start — synthetic scenario">
            <p className="demo-cta-text">
              Synthetic benchmark runs — integer throughput, memory bandwidth, and cache
              access across two sample builds (Apple M2, arm64, N=10–30 per metric).
              Shows all three SiliconScope classification outcomes.
            </p>
            <Link to={COMPARE_HREF} className="btn demo-cta-btn" aria-label="Compare Synthetic Runs">
              Compare Synthetic Runs →
            </Link>
          </div>
          {/* ── Recorded experiment CTA ─────────────────────────────────────── */}
          <div className="demo-cta" role="region" aria-label="Demo quick start — recorded experiment">
            <p className="demo-cta-text">
              Recorded benchmark experiment — row-major vs. column-major matrix traversal
              on Apple M1 (2026-11-29, N=10, real data imported via{' '}
              <code style={{ fontSize: '0.85em' }}>sscope import</code>).{' '}
              <a
                href={CASE_STUDY_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'inherit', fontWeight: 600 }}
              >
                Full methodology and recorded data ↗
              </a>
            </p>
            <Link
              to={MT_COMPARE_HREF}
              className="btn demo-cta-btn"
              aria-label="View Matrix Traversal Experiment"
            >
              View Matrix Traversal Experiment →
            </Link>
          </div>
        </>
      )}
      <Outlet />
    </>
  );
}
