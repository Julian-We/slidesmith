import { rename, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';

/**
 * The launcher's native mode starts the server with `PORT=0` (the system picks a free port) and
 * `SLIDESMITH_PORT_FILE`; the server writes the port it got there. Written atomically (temp file +
 * rename), so the launcher never reads half a number.
 */
export async function writePortFile(file: string, address: AddressInfo | string | null) {
  if (!address || typeof address === 'string') throw new Error('the server has no TCP port');
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${address.port}\n`, { mode: 0o600 });
  await rename(tmp, file);
}
