import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { captureUidFromUrl } from './identity';
import './styles.css';

// 身份入口（docs/specs/02_architecture.md §4.6）：渲染前把地址栏 ?uid= 收进 sessionStorage 并从地址栏去掉
captureUidFromUrl(
  window.location.search,
  sessionStorage,
  (url) => window.history.replaceState(null, '', url),
  window.location.pathname,
  window.location.hash,
);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
