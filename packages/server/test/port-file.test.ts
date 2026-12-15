import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writePortFile } from '../src/port-file';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('writePortFile', () => {
  it('writes the port a server listening on port 0 got, without leaving a temp file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'slidesmith-port-'));
    dirs.push(dir);
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const address = server.address();
      const file = join(dir, 'port');
      await writePortFile(file, address);
      const port = Number(readFileSync(file, 'utf8').trim());
      expect(port).toBeGreaterThan(0);
      expect(port).toBe(typeof address === 'object' && address ? address.port : -1);
      expect(existsSync(`${file}.tmp`)).toBe(false);
    } finally {
      server.close();
    }
  });

  it('refuses a pipe or a server that is not listening', async () => {
    await expect(writePortFile('/nonexistent/port', null)).rejects.toThrow(/no TCP port/);
    await expect(writePortFile('/nonexistent/port', '/tmp/socket')).rejects.toThrow(/no TCP port/);
  });
});
