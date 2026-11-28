import React from 'react';
import ReactDOM from 'react-dom/client';
import { setupIonicReact } from '@ionic/react';
import '@ionic/react/css/core.css';
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
import '@ionic/react/css/palettes/dark.class.css';
import './styles.css';
import { App } from './presentation/App';
import { DexieStorage } from './storage/dexie';
import { browserDevice } from './platform/browser';

setupIonicReact({ mode: 'ios', animated: false });
const storage = new DexieStorage();
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App storage={storage} device={browserDevice} /></React.StrictMode>,
);
