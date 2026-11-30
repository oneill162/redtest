import { Suspense, useEffect, useRef } from 'react';
import { initSettings } from '@/lib/settings';
import { useProgress } from '@/lib/progress';
import { ConfirmHost, ErrorBoundary, Spinner, ToastHost, useBreakpoint, useLocalState } from '@/ui';
import { APP_NAME } from '@/ui/layout/Page';
import { Sidebar, BottomBar } from './Navigation';
import { matchRoute } from './routes';
import { useLocation } from './router';
import styles from './App.module.css';

// Apply theme / reduced motion before the first paint.
initSettings();

/** Responsive application shell: navigation (sidebar, rail or bottom bar) + the active feature. */
export function App() {
  const location = useLocation();
  const { route, path } = matchRoute(location.segments);
  const breakpoint = useBreakpoint();
  const [collapsed, setCollapsed] = useLocalState('shell:sidebar-collapsed', false);
  const mainRef = useRef<HTMLElement>(null);
  const Feature = route.component;
  const routeKey = location.segments[0] ?? '';

  // Document title (Page may refine it for sub-screens) and last-visited progress.
  useEffect(() => {
    document.title = route.base === '' ? APP_NAME : `${route.label} · ${APP_NAME}`;
    if (route.base !== '') useProgress.getState().visit(`/${location.segments.join('/')}`, route.label);
  }, [route, location.segments]);

  // Scroll back to the top when the section changes.
  useEffect(() => {
    mainRef.current?.scrollTo?.(0, 0);
    document.querySelectorAll('[data-scroll-root]').forEach((el) => el.scrollTo?.(0, 0));
  }, [location.segments]);

  const phone = breakpoint === 'phone';
  return (
    <div className={styles.shell} data-breakpoint={breakpoint}>
      <a href="#/_" className={styles.skip} onClick={(e) => { e.preventDefault(); mainRef.current?.focus(); }}>
        Saltar al contenido
      </a>
      {!phone && <Sidebar activeId={route.id} rail={breakpoint === 'tablet' || collapsed} collapsible={breakpoint === 'desktop'} collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />}
      <main ref={mainRef} id="contenido" tabIndex={-1} className={styles.main}>
        <ErrorBoundary resetKey={routeKey}>
          <Suspense
            fallback={
              <div className={styles.loading}>
                <Spinner size="lg" label="Cargando…" />
              </div>
            }
          >
            <Feature path={path} query={location.query} />
          </Suspense>
        </ErrorBoundary>
      </main>
      {phone && <BottomBar activeId={route.id} />}
      <ToastHost />
      <ConfirmHost />
    </div>
  );
}
