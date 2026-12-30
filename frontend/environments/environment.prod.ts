/**
 * Production settings, swapped in for environment.ts by `ng build` (production configuration, see angular.json).
 * `/api` assumes the app is served from the same origin as the backend (or behind a proxy that forwards /api to it);
 * set a full URL such as 'https://api.example.com/api' if the backend lives on another host.
 */
export const environment = {
  production: true,
  apiUrl: '/api'
};
