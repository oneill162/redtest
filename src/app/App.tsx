import { Suspense } from 'react';
import { Link, useLocation } from './router';
import { ROUTES, matchRoute } from './routes';
import styles from './App.module.css';

/** Minimal shell (sidebar on desktop, bottom bar on mobile). The UI-kit pass replaces this with the real one. */
export function App() {
  const location = useLocation();
  const { route, path } = matchRoute(location.segments);
  const Page = route.component;

  return (
    <div className={styles.shell}>
      <nav className={styles.nav} aria-label="Navegación principal">
        <div className={styles.brand}>RedLab</div>
        <ul className={styles.navList}>
          {ROUTES.map((r) => (
            <li key={r.id}>
              <Link to={r.base} className={styles.navItem} aria-current={r.id === route.id ? 'page' : undefined}>
                {r.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <main className={styles.main} id="contenido">
        <Suspense fallback={<p className={styles.loading}>Cargando…</p>}>
          <Page path={path} query={location.query} />
        </Suspense>
      </main>
    </div>
  );
}
