import { useCallback, useEffect, useState } from 'react';
import { HomePage } from './pages/HomePage';
import { ChronoTilePage } from './pages/ChronoTilePage';

function normalizePath(raw: string): string {
  if (raw === '/chronotile' || raw === '/chronotile/') {
    return '/chronotile';
  }
  return '/';
}

export function App() {
  const [route, setRoute] = useState(() => normalizePath(window.location.pathname));

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    document.title =
      route === '/chronotile'
        ? 'ChronoTile — Infinite Time WASM Explorer | Vidul'
        : 'Vidul — WebAssembly & Systems Lab';
  }, [route]);

  const navigate = useCallback((target: string) => {
    const next = normalizePath(target);
    if (next !== window.location.pathname) {
      window.history.pushState(null, '', next);
    }
    setRoute(next);
  }, []);

  if (route === '/chronotile') {
    return <ChronoTilePage onNavigate={navigate} />;
  }
  return <HomePage onNavigate={navigate} />;
}

export default App;
