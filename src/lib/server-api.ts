/** La dirección de los pedidos sobre el server que se está mirando. Se usa solo en el navegador. */
export const serverApi = () => `/api${/^\/servers\/\d+/.exec(location.pathname)?.[0]}`;
