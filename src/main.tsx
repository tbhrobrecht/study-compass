import React from 'react';
import ReactDOM from 'react-dom/client';
import { setupIonicReact } from '@ionic/react';
import '@ionic/react/css/core.css';
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
import '@ionic/react/css/palettes/dark.class.css';
import './styles.css';
import { StudyRoot } from './presentation/StudyRoot';
import { StudyRuntime } from './platform/runtime';
import { Profiles } from './platform/profiles';
import { validateSupabaseConfig, type SupabaseConfig } from './platform/supabase-config';
import { SupabaseCloud } from './platform/supabase-cloud';
import type { AuthPort } from './ports/auth';

setupIonicReact({ mode: 'ios', animated: false });
async function bootstrap() {
  let config: SupabaseConfig | null = null; let auth: AuthPort | null = null; let configError: string | undefined;
  try {
    const url = import.meta.env.VITE_SUPABASE_URL; const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    if (url || key) {
      config = validateSupabaseConfig(url ?? '', key ?? '', import.meta.env.VITE_AUTH_REDIRECT_URL || new URL(import.meta.env.BASE_URL, location.origin).href);
      const { SupabaseAuth } = await import('./platform/supabase-auth');
      auth = new SupabaseAuth(config, localStorage);
    }
  } catch (e) { configError = e instanceof Error ? e.message : 'Cloud configuration is invalid.'; }
  const runtime = new StudyRuntime(new Profiles(localStorage), auth, id => new SupabaseCloud(config!, auth!, id), () => navigator.onLine);
  // start selects a usable local scope before awaiting remote validation.
  void runtime.start();
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><StudyRoot runtime={runtime} configError={configError} /></React.StrictMode>);
}
void bootstrap().catch(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<section role="alert"><h1>Local storage could not open</h1><p>Restore browser storage access and reload. Your study databases have not been reset.</p></section>);
});
