import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router';
import { client } from './api.ts';
import { App } from './app.tsx';
import { Toasts } from './toast.tsx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={client}><BrowserRouter><App /><Toasts /></BrowserRouter></QueryClientProvider></StrictMode>,
);
