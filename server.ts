import 'dotenv/config';
import express from 'express';
import path from 'path';
import { apiRouter } from './server/routes.js';
import { db } from './server/db.js';

async function startServer() {
  await db.ready;
  const app = express();
  app.disable('x-powered-by');
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
  if (Number.isInteger(proxyHops) && proxyHops > 0) app.set('trust proxy', proxyHops);
  app.use((req,res,next)=>{ res.setHeader('X-Content-Type-Options','nosniff'); next(); });
  const PORT = Number(process.env.PORT || 3000);

  // Middleware for parsing JSON with generous limit for document/logo uploads
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  // Mount API routes first
  app.use('/api', apiRouter);
  app.use('/api', (req,res) => res.status(404).json({error:'مسیر یافت نشد'}));

  // Vite middleware for development vs Static file serving for production
  if (process.env.NODE_ENV !== 'production') {
    const {createServer:createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use((req,res,next)=> /\.(?:cjs|map)$/i.test(req.path) ? res.sendStatus(404) : next());
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use((err:any,req:express.Request,res:express.Response,next:express.NextFunction) => {
    if (res.headersSent) return next(err);
    const status = err?.type === 'entity.too.large' ? 413 : err?.type === 'entity.parse.failed' ? 400 : 500;
    if (status===500) console.error('Request failed', err?.message);
    res.status(status).json({error:status===413?'حجم درخواست بیش از حد مجاز است':status===400?'درخواست نامعتبر است':'خطای داخلی سامانه'});
  });
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Event Operations Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(error=>{console.error('Failed to start EventOps:',error.message); process.exit(1);});
