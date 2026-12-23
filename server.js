// Reads settings from .env when the file exists (on Hostinger you can set them in hPanel instead).
try { process.loadEnvFile(); } catch { /* no .env file */ }

// No top-level await: Hostinger starts the app with require(), which cannot load a module that has one.
async function start() {
  const { createApp } = await import('./app.js');
  const { ensureSchema, seedIfEmpty, restoreSeedPhotos } = await import('./lib/setup.js');

  // First start on a new database: create the tables and load the starting paintings.
  await ensureSchema();
  const seeded = await seedIfEmpty();
  if (seeded) console.log(`Loaded ${seeded} starting paintings.`);
  const restored = await restoreSeedPhotos();
  if (restored) console.log(`Restored ${restored} starting photos.`);

  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, () => console.log(`PREETISINGHARTS running on http://localhost:${port}`));
}

start().catch((err) => {
  console.error('Could not start:', err);
  process.exit(1);
});
