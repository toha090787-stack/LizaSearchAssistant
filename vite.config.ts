import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // Загружаем все переменные из .env-файлов (без фильтра по префиксу).
  // В браузерный код попадут только переменные с префиксами из envPrefix,
  // поэтому EXTREMUM_GIS_AUTH остаётся только на стороне dev-сервера.
  const env = loadEnv(mode, process.cwd(), '');
  const gisAuth = (env.EXTREMUM_GIS_AUTH || '').trim();
  const layersHost = (env.EXTREMUM_LAYERS_HOST || 'https://a11.layers.extremum.org').trim();

  return {
    plugins: [react()],
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      host: '0.0.0.0',
      proxy: {
        // Прокси для GeoJSON-тайлов архива поисков ГИС Экстремум:
        // сервер разрешает CORS только для https://gis.extremum.org
        '/extremum-layers': {
          target: layersHost,
          changeOrigin: true,
          secure: true,
          rewrite: path => path.replace(/^\/extremum-layers/, ''),
          configure: proxy => {
            proxy.on('proxyReq', proxyReq => {
              proxyReq.setHeader('Origin', 'https://gis.extremum.org');
              proxyReq.setHeader('Referer', 'https://gis.extremum.org/');
              proxyReq.removeHeader('cookie');
              if (gisAuth) {
                proxyReq.setHeader('Cookie', `gis-auth=${gisAuth}`);
              }
            });
            proxy.on('proxyRes', proxyRes => {
              if (proxyRes.statusCode && proxyRes.statusCode >= 400) {
                console.warn(`[extremum-proxy] HTTP ${proxyRes.statusCode}`);
              }
            });
            proxy.on('error', err => {
              console.warn('[extremum-proxy] ошибка:', err.message);
            });
          }
        }
      }
    },
    envPrefix: ['VITE_', 'TAURI_']
  };
});