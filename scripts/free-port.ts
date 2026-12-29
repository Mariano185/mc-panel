import { createServer, type AddressInfo } from "node:net";

/** Un puerto que en este momento no usa nadie. */
export const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
