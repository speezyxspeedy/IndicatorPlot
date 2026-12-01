import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApiApp } from './server/app.ts';
import { IndicatorDatabase } from './server/db/database.ts';

async function startServer() {
  const port = Number(process.env.PORT ?? 3000);
  const dbPath = process.env.DATABASE_URL?.trim() || './data/indicatorpilot.db';

  const db = await IndicatorDatabase.create(dbPath);
  const { app } = createApiApp(db);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[IndicatorPilot] Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('[IndicatorPilot] Failed to start server:', err);
  process.exit(1);
});
