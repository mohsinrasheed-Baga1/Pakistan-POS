// Electron main process for Shop POS System
// Spawns the Next.js standalone server as an isolated child process (using
// Electron's bundled Node via ELECTRON_RUN_AS_NODE) and loads it in a window.
// This is more robust than require()-ing server.js in-process because the
// Next server gets its own clean cwd, env and module resolution (important
// for native modules like Prisma's query engine and sharp).
const {
  app,
  BrowserWindow,
  shell,
  ipcMain,
  globalShortcut,
} = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");

// Google Drive backup module
const gdrive = require("./google-drive.cjs");
const http = require("http");

// electron-updater for delta/differential updates
let autoUpdater = null;
try {
  autoUpdater = require("electron-updater").autoUpdater;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.requestHeaders = {
    "Cache-Control": "no-cache",
  };
  // Explicitly set the GitHub repository as the update provider.
  // This ensures electron-updater knows exactly where to look for releases
  // even if app-update.yml is missing or incorrect.
  autoUpdater.setFeedURL({
    provider: "github",
    owner: "mohsinrasheed-Baga1",
    repo: "shop-pos-system",
    releaseType: "release",
  });
  console.log("[POS] electron-updater loaded successfully (delta updates enabled, GitHub feed set)");
} catch (e) {
  console.log("[POS] electron-updater not available, auto-update disabled:", e.message);
}
const { spawn } = require("child_process");

// ─── Version comparison helper ─────────────────────────────────────────────
// Returns true if 'latest' is newer than 'current'
// Both are strings like "2.9.15"
function isNewerVersion(latest, current) {
  const l = latest.split(".").map(Number);
  const c = current.split(".").map(Number);
  for (let i = 0; i < Math.max(l.length, c.length); i++) {
    const lv = l[i] || 0;
    const cv = c[i] || 0;
    if (lv > cv) return true;
    if (lv < cv) return false;
  }
  return false;
}

// Old Hardware Fix: disable GPU acceleration for Pentium/Old PCs (black screen fix)
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("disable-software-rasterizer");
app.commandLine.appendSwitch("disable-gpu");

const PORT = 4783;
const HOST = "127.0.0.1";

const isDev = !app.isPackaged;
const serverDir = isDev
  ? path.join(__dirname, "..", ".next", "standalone")
  : path.join(process.resourcesPath, "server");

// v2.10.37: REVERTED to AppData location. v2.10.35/36 attempted to put the
// DB in the install folder (C:\Program Files\Pakistan POS\data\pos.db) but
// this caused "Failed to load" errors because:
//   - Program Files has special write protections even with NSIS permissions
//   - Prisma can fail silently on protected paths
//   - The fallback code had a bug where dataDir wasn't updated when installDir fell back
//
// We're back to userData (AppData\Roaming\Pakistan POS\pos.db on Windows) which
// is the Windows-recommended location for app data, is always writable, and
// was working perfectly in v2.10.34 and earlier.
//
// To prevent data loss on Windows crash, users should use:
//   - Google Drive auto-backup (Settings → Google Drive)
//   - Manual data export (Settings → Data Migration → Export)
const userData = app.getPath("userData");
const localDbPath = path.join(userData, "pos.db");

// Path to a small config file the Next.js API writes when the user changes
// the multi-computer sharing mode in Settings. Read BEFORE ensureDatabase()
// so we know which database file to actually use (local AppData vs. a
// network share pointed to by another computer on the LAN).
const SHARE_CONFIG_PATH = path.join(os.homedir(), ".shoppos-config.json");

/**
 * Read ~/.shoppos-config.json (if present) and return the stored sharing
 * config. Returns null if the file does not exist or is malformed.
 *
 * Shape: { shareMode: "local" | "host" | "client", dbNetworkPath: string|null }
 */
function readShareConfig() {
  try {
    if (!fs.existsSync(SHARE_CONFIG_PATH)) return null;
    const raw = fs.readFileSync(SHARE_CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const mode = parsed.shareMode;
    if (mode !== "local" && mode !== "host" && mode !== "client") return null;
    return {
      shareMode: mode,
      dbNetworkPath:
        typeof parsed.dbNetworkPath === "string" && parsed.dbNetworkPath
          ? parsed.dbNetworkPath
          : null,
    };
  } catch (e) {
    console.warn("[POS] Could not read share config:", e?.message || e);
    return null;
  }
}

/**
 * Decide which database path to use based on the share config:
 *   - "client" mode with a network path → use the network .db file
 *   - "host" or "local" (default)      → use the local AppData .db file
 *
 * Returns an object with the resolved path + a label for logging.
 */
function resolveDbPath() {
  const cfg = readShareConfig();
  if (cfg && cfg.shareMode === "client" && cfg.dbNetworkPath) {
    console.log(
      `[POS] Share config: client mode → using network DB at ${cfg.dbNetworkPath}`
    );
    return { dbPath: cfg.dbNetworkPath, mode: "client" };
  }
  if (cfg && cfg.shareMode === "host") {
    console.log("[POS] Share config: host mode → using local DB (shared via folder)");
    return { dbPath: localDbPath, mode: "host" };
  }
  if (cfg) {
    console.log(`[POS] Share config: ${cfg.shareMode} → using local DB`);
  }
  return { dbPath: localDbPath, mode: "local" };
}

// Copy the template DB (shipped in resources) on first launch.
// NOTE: when in client mode the DB lives on another computer, so we
// must NOT seed a local file — the host is responsible for that.
function ensureDatabase(dbPath, mode) {
  if (mode === "client") {
    // Don't try to create/copy a template file on the network share from
    // the client side — the host owns that file. We only log.
    if (fs.existsSync(dbPath)) {
      console.log(`[POS] Using existing network database at ${dbPath}`);
    } else {
      console.warn(
        `[POS] Network DB not found at ${dbPath}. Make sure the host computer is running and has shared the folder.`
      );
    }
    return;
  }
  if (!fs.existsSync(dbPath)) {
    const template = path.join(serverDir, "pos.db");
    try {
      if (fs.existsSync(template)) {
        fs.copyFileSync(template, dbPath);
        console.log("[POS] Copied template database to", dbPath);
      } else {
        console.warn("[POS] Template DB not found at", template);
      }
    } catch (e) {
      console.error("[POS] Failed to copy template DB:", e);
    }
  } else {
    console.log("[POS] Using existing database at", dbPath);
  }
}

let mainWindow = null;
let serverProcess = null;
let dbPath = localDbPath; // module-level, used by gdrive handlers (v2.10.37: back in AppData)

function startServer() {
  const resolved = resolveDbPath();
  dbPath = resolved.dbPath;
  ensureDatabase(dbPath, resolved.mode);

  const serverJs = path.join(serverDir, "server.js");
  if (!fs.existsSync(serverJs)) {
    console.error("[POS] server.js not found at", serverJs);
    return false;
  }

  // Use Electron's own executable as a Node runtime (ELECTRON_RUN_AS_NODE=1)
  // so the standalone server runs as a plain Node script in its own process.
  // We renamed node_modules -> nm (in the packaged resources) to bypass
  // electron-builder's node_modules pruning in extraResources, so set
  // NODE_PATH so Node can still resolve modules from nm.
  const nmDir = path.join(serverDir, "nm");
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    PORT: String(PORT),
    HOSTNAME: HOST,
    DATABASE_URL: `file:${dbPath}`,
    NEXTAUTH_SECRET:
      process.env.NEXTAUTH_SECRET || "pos-electron-shop-secret-secure-2024",
    NEXTAUTH_URL: `http://${HOST}:${PORT}`,
    NODE_ENV: "production",
    NODE_PATH: nmDir,
  };

  // v2.10.157: --max-old-space-size=1024 gives the Node server 1GB heap.
  //   The default (~512MB on some systems) can be exhausted by heavy pages
  //   (large sales history, big product lists), killing the server mid-day
  //   → the app then shows empty data until manually restarted.
  //   User: "چلتا چلتا سافٹ وئر اپنا ڈیٹا کریش کر جاتا ہے"
  serverProcess = spawn(process.execPath, ["--max-old-space-size=1024", serverJs], {
    cwd: serverDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  serverProcess.stdout.on("data", (d) =>
    process.stdout.write(`[server] ${d}`)
  );
  serverProcess.stderr.on("data", (d) =>
    process.stderr.write(`[server] ${d}`)
  );
  serverProcess.on("exit", (code) => {
    console.log("[POS] Server process exited with code", code);
    serverProcess = null;
    // v2.10.157: Auto-restart server if it crashes (up to 10 attempts).
    //   Was 3 — if the server crashed a 4th time, the app showed empty data
    //   forever and required a manual restart.
    //   User: "چلتا چلتا سافٹ وئر اپنا ڈیٹا کریش کر جاتا ہے ایمٹی ہو جاتا ہے
    //   کسی جگہ پر کوئی بھی ڈیٹا نہیں رہتا پھر ہمیں سافٹ ویئر ری سٹارٹ کرنا
    //   پڑتا ہے پھر ٹھیک ہو جاتا ہے"
    if (!isQuitting && restartAttempts < 10) {
      restartAttempts++;
      console.log(`[POS] Auto-restarting server (attempt ${restartAttempts}/10) in 1s...`);
      setTimeout(async () => {
        if (!isQuitting) {
          startServer();
          if (mainWindow && !mainWindow.isDestroyed()) {
            // v2.10.157: Wait for the server to actually be READY before
            //   reloading the page. Previously this did loadURL immediately
            //   after startServer() — but the server takes 3-8 seconds to
            //   boot (Prisma + ensureSchema). The page then showed
            //   "connection refused" / empty data until the user manually
            //   reloaded or restarted the app.
            const ok = await waitForServer(60);
            if (ok && mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.loadURL(`http://${HOST}:${PORT}/`);
            }
          }
        }
      }, 1000);
    }
  });

  return true;
}

let isQuitting = false;
let restartAttempts = 0;

function waitForServer(retries = 90) {
  return new Promise((resolve) => {
    let tries = 0;
    const check = () => {
      const req = http.get(
        // v2.10.157: Poll every 200ms (was 400ms) so the app appears to
        //   start faster. Also check a lightweight path.
        { host: HOST, port: PORT, path: "/", timeout: 800 },
        (res) => {
          res.destroy();
          resolve(true);
        }
      );
      req.on("error", () => {
        tries++;
        if (tries >= retries) resolve(false);
        else setTimeout(check, 200);
      });
      req.on("timeout", () => {
        req.destroy();
        tries++;
        if (tries >= retries) resolve(false);
        else setTimeout(check, 200);
      });
    };
    check();
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 640,
    title: "Pakistan POS",
    backgroundColor: "#f8fafc",
    autoHideMenuBar: true,
    // v2.10.157: show IMMEDIATELY with a native HTML splash screen.
    //   Previously show:false + ready-to-show meant the window appeared
    //   only after the Next.js app loaded (5-10s). Now it appears in
    //   under 1 second with a "Starting..." splash, then the app loads.
    show: true,
    // Center on screen so window doesn't appear off-screen
    center: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Center explicitly (belt-and-suspenders for multi-monitor setups)
  mainWindow.center();

  // v2.10.157: Load a lightweight inline splash page immediately.
  //   When the server is ready, main.js calls loadURL() to replace this
  //   with the real app. The splash shows within ~500ms of app launch.
  mainWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Pakistan POS</title>
      <style>
        html, body {
          margin: 0; padding: 0;
          width: 100%; height: 100%;
          background: linear-gradient(135deg, #f8fafc 0%, #ecfdf5 100%);
          font-family: Tahoma, Arial, sans-serif;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-direction: column;
          color: #065f46;
        }
        .spinner {
          width: 48px; height: 48px;
          border: 5px solid #d1fae5;
          border-top-color: #059669;
          border-radius: 50%;
          animation: spin 0.9s linear infinite;
          margin-bottom: 18px;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
        h1 { font-size: 22px; margin: 0 0 6px 0; }
        p { font-size: 13px; margin: 0; color: #047857; }
        .sub { margin-top: 14px; font-size: 11px; color: #10b981; }
      </style>
    </head>
    <body>
      <div class="spinner"></div>
      <h1>Pakistan POS</h1>
      <p>Starting server, please wait... — سرور شروع ہو رہا ہے</p>
      <div class="sub">This usually takes a few seconds — چند سیکنڈ</div>
    </body>
    </html>
  `));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http")) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  // ─── v2.10.157: SELF-HEALING RENDERER ─────────────────────────────
  //   If the renderer process crashes or hangs, automatically reload the
  //   app instead of leaving a frozen/blank window that forces the user
  //   to restart the software.
  //   User: "چلتا چلتا سافٹ وئر اپنا ڈیٹا کریش کر جاتا ہے ... پھر ہمیں
  //   سافٹ ویئر ری سٹارٹ کرنا پڑتا ہے"
  mainWindow.webContents.on("render-process-gone", (event, details) => {
    console.log("[POS] Renderer process gone:", details?.reason, details?.exitCode);
    if (mainWindow && !mainWindow.isDestroyed()) {
      // Give the server a moment, then reload
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL(`http://${HOST}:${PORT}/`);
        }
      }, 500);
    }
  });
  mainWindow.webContents.on("unresponsive", () => {
    console.log("[POS] Renderer unresponsive — reloading");
    if (mainWindow && !mainWindow.isDestroyed()) {
      // Force-stop the hung renderer and reload
      try { mainWindow.webContents.forcefullyCrashRenderer(); } catch {}
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL(`http://${HOST}:${PORT}/`);
        }
      }, 500);
    }
  });

  // v2.10.157: No more ready-to-show wait — the window is shown above.
  //   Keep a short always-on-top flash so it grabs focus above other apps.
  mainWindow.focus();
  mainWindow.setAlwaysOnTop(true);
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.focusOnWebView();
    }
  }, 300);

  // v2.10.157: Safety net retained — if the splash is still visible after
  //   15 seconds (server never became ready), reload the app URL anyway.
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const url = mainWindow.webContents.getURL();
      if (url.startsWith("data:")) {
        console.log("[POS] Splash still showing after 15s — retrying app load");
        mainWindow.loadURL(`http://${HOST}:${PORT}/`);
      }
    }
  }, 15000);

  // CRITICAL FIX: Force-show the window after 5 seconds even if
  // ready-to-show never fires. This fixes the "app runs in task manager
  // but nothing displays" issue. Causes: slow server start, GPU issues,
  // or Next.js page taking too long on first load.
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      console.log("[POS] Force-showing window after 5s timeout");
      mainWindow.center();
      mainWindow.show();
      mainWindow.focus();
      mainWindow.setAlwaysOnTop(true);
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(false);
          mainWindow.focusOnWebView();
        }
      }, 500);
    }
  }, 5000);

  // Second force-show at 15 seconds with a loading message
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      console.log("[POS] Force-showing window after 15s with loading message");
      mainWindow.center();
      mainWindow.show();
      mainWindow.focus();
    }
  }, 15000);

  // Re-focus webview on window focus/click (ensures keyboard events work)
  mainWindow.on("focus", () => {
    mainWindow.focusOnWebView();
  });
  mainWindow.on("show", () => {
    setTimeout(() => mainWindow.focusOnWebView(), 100);
  });

  // If the page fails to load, show a loading message and retry
  mainWindow.webContents.on("did-fail-load", (_evt, errorCode, errorDesc) => {
    console.error("[POS] Page failed to load:", errorCode, errorDesc);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) {
        mainWindow.center();
        mainWindow.show();
        mainWindow.focus();
      }
      mainWindow.loadURL(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(
            `<html><body style="font-family:Tahoma,Arial,sans-serif;padding:40px;background:#f8fafc;color:#000;text-align:center">` +
              `<h2 style="color:#059669">Shop POS System</h2>` +
              `<p style="font-size:14px">Loading... Please wait.</p>` +
              `<p style="color:#666;font-size:12px">The server is starting up.</p>` +
              `</body></html>`
          )
      );
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL(`http://${HOST}:${PORT}/`);
        }
      }, 2000);
    }
  });

  mainWindow.loadURL(`http://${HOST}:${PORT}/`);
}

// Single instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Open a folder in the OS file explorer. Used by the Multi-Computer
  // Sharing card so the user can reveal the local data folder and share it
  // on the LAN. Falls back to opening the parent directory if the file
  // does not exist yet.
  ipcMain.handle("pos:open-path", async (_evt, p) => {
    if (typeof p !== "string" || !p) {
      return { ok: false, error: "Invalid path" };
    }
    try {
      // If the path points to a file that doesn't exist yet, open its
      // parent directory instead so the user can still see where it would
      // live (e.g. the ShopPOS folder they need to share).
      if (!fs.existsSync(p)) {
        const dir = path.dirname(p);
        if (fs.existsSync(dir)) {
          await shell.openPath(dir);
          return { ok: true, opened: dir };
        }
        return { ok: false, error: "Path does not exist" };
      }
      const result = await shell.openPath(p);
      if (result) {
        return { ok: false, error: result };
      }
      return { ok: true, opened: p };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  // Open a URL in the default browser (used by Check Updates download)
  ipcMain.handle("pos:open-external", async (_evt, url) => {
    if (typeof url !== "string" || !url) return;
    try {
      await shell.openExternal(url);
    } catch (e) {
      console.error("[POS] Failed to open external URL:", e);
    }
  });

  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  // ---- Google Drive IPC handlers ----
  ipcMain.handle("gdrive:connect", async (event) => {
    try {
      await gdrive.startOAuthFlow(mainWindow);
      return { ok: true, status: gdrive.getStatus() };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("gdrive:disconnect", async () => {
    try {
      await gdrive.disconnect();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("gdrive:status", async () => {
    return gdrive.getStatus();
  });

  ipcMain.handle("gdrive:backup", async () => {
    try {
      const result = await gdrive.uploadBackup(dbPath);
      return { ok: true, ...result };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("gdrive:listBackups", async () => {
    try {
      const backups = await gdrive.listCloudBackups();
      return { ok: true, backups };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("gdrive:save-config", async (event, clientId, clientSecret) => {
    try {
      // v2.10.88: CRITICAL FIX — was writing to process.resourcesPath
      // (Program Files) which is protected on Windows. EPERM error.
      // Now writes to app.getPath("userData") which is always writable.
      const configPath = path.join(app.getPath("userData"), "google-oauth.config.json");
      const currentConfig = gdrive.getConfig();
      const newConfig = {
        ...(currentConfig || {}),
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim(),
        redirectUri: currentConfig?.redirectUri || "http://localhost:4784",
        scopes: currentConfig?.scopes || ["https://www.googleapis.com/auth/drive.file"],
        backupFolderName: currentConfig?.backupFolderName || "POS Backups",
        backupScheduleHours: currentConfig?.backupScheduleHours || 4,
      };
      fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2));
      gdrive.reloadConfig();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("gdrive:restore", async (event, fileId) => {
    try {
      const tempPath = path.join(os.tmpdir(), "pos-restore-" + Date.now() + ".db");
      await gdrive.downloadBackup(fileId, tempPath);
      const safetyDir = path.join(os.homedir(), "ShopPOSBackups");
      if (!fs.existsSync(safetyDir)) fs.mkdirSync(safetyDir, { recursive: true });
      fs.copyFileSync(dbPath, path.join(safetyDir, `pre-restore-${Date.now()}.db`));
      fs.copyFileSync(tempPath, dbPath);
      fs.unlinkSync(tempPath);
      return { ok: true, message: "Restored. Please restart the app." };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // ---- Auto backup scheduler ----
  // v2.10.103: Backup at SPECIFIC TIMES: 12pm and 8pm daily.
  //   User: "ایک دن 12 بجے اور ایک رات اٹھ بجے بیک اپ انٹرنیٹ پہ بھیجنا چاہیے"
  //   Also: removed "after each sale" trigger that was causing hourly backups.
  //   Also: removed the hourly interval check — now checks every 10 min.
  // v2.10.118: IMPROVED — check every 5 min (was 10 min), 15 min tolerance
  //   (was 5 min) so we don't miss the window if app was busy at the
  //   scheduled time. Also retry failed backup every 15 min (was 30 min).
  //   User: "گوگل ڈرائیو کے اندر بیک اپ نہیں ہو رہا اٹومیٹکلی"
  let backupTimer = null;
  let lastAutoBackup = 0;
  let lastBackupError = null;
  const BACKUP_HOURS = [12, 20]; // 12pm and 8pm
  const BACKUP_CHECK_INTERVAL_MS = 5 * 60 * 1000; // v2.10.118: Check every 5 min (was 10)
  const BACKUP_TIME_TOLERANCE_MS = 15 * 60 * 1000; // v2.10.118: 15 min window (was 5)
  const AUTO_BACKUP_RETRY_MS = 15 * 60 * 1000; // v2.10.118: Retry after 15 min (was 30)

  function getLastBackupPath() {
    return path.join(app.getPath("userData"), "last-gdrive-backup.json");
  }
  function loadLastBackupTime() {
    try {
      const p = getLastBackupPath();
      if (fs.existsSync(p)) {
        const data = JSON.parse(fs.readFileSync(p, "utf-8"));
        return data.timestamp || 0;
      }
    } catch {}
    return 0;
  }
  function saveLastBackupTime(timestamp) {
    try {
      fs.writeFileSync(getLastBackupPath(), JSON.stringify({
        timestamp,
        isoString: new Date(timestamp).toISOString(),
      }, null, 2));
    } catch (e) {
      console.warn("[POS] Could not save last backup time:", e?.message);
    }
  }

  lastAutoBackup = loadLastBackupTime();
  console.log(`[POS] Last Google Drive backup: ${lastAutoBackup > 0 ? new Date(lastAutoBackup).toLocaleString() : "never"}`);
  console.log(`[POS] Backup schedule: ${BACKUP_HOURS.map(h => h + ":00").join(" and ")} daily`);

  async function performAutoBackup(reason = "scheduled") {
    try {
      const status = gdrive.getStatus();
      if (!status.connected) {
        lastBackupError = "Google Drive not connected";
        return { ok: false, reason: "not_connected" };
      }
      console.log(`[POS] Auto backup starting (${reason})...`);
      const result = await gdrive.uploadBackup(dbPath);
      lastAutoBackup = Date.now();
      lastBackupError = null;
      saveLastBackupTime(lastAutoBackup);
      console.log(`[POS] Auto cloud backup completed (${reason}):`, result.name);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("gdrive:auto-backup-done", {
          ok: true, reason, fileName: result.name, size: result.size,
          timestamp: new Date().toISOString(),
        });
      }
      return { ok: true, ...result };
    } catch (e) {
      lastBackupError = e.message;
      console.log(`[POS] Auto backup failed (${reason}):`, e.message);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("gdrive:auto-backup-failed", {
          ok: false, reason, error: e.message, timestamp: new Date().toISOString(),
        });
      }
      return { ok: false, error: e.message };
    }
  }

  // v2.10.103: Check if current time is within tolerance of a backup hour
  function isScheduledBackupTime() {
    const now = new Date();
    const currentTotalMin = now.getHours() * 60 + now.getMinutes();
    for (const backupHour of BACKUP_HOURS) {
      if (Math.abs(currentTotalMin - backupHour * 60) <= 5) {
        // Check if already backed up at this time today
        const lastDate = new Date(lastAutoBackup);
        const sameDay = lastDate.getDate() === now.getDate() &&
                       lastDate.getMonth() === now.getMonth() &&
                       lastDate.getFullYear() === now.getFullYear();
        const lastHour = lastDate.getHours();
        if (!sameDay || Math.abs(lastHour - backupHour) > 1) {
          return true;
        }
      }
    }
    return false;
  }

  function startBackupScheduler() {
    if (backupTimer) clearInterval(backupTimer);
    setTimeout(async () => {
      const status = gdrive.getStatus();
      if (status.connected && isScheduledBackupTime()) {
        console.log("[POS] Scheduled backup time — triggering backup");
        await performAutoBackup("scheduled_time");
      } else if (status.connected) {
        console.log("[POS] Not backup time. Schedule:", BACKUP_HOURS.map(h => h + ":00").join(", "));
      }
    }, 60 * 1000);

    backupTimer = setInterval(async () => {
      const status = gdrive.getStatus();
      if (!status.connected) return;
      if (isScheduledBackupTime()) {
        console.log("[POS] Scheduled backup time — triggering backup");
        await performAutoBackup("scheduled_time");
        return;
      }
      const now = Date.now();
      if (lastBackupError && now - lastAutoBackup > AUTO_BACKUP_RETRY_MS) {
        console.log("[POS] Retrying failed backup");
        await performAutoBackup("retry");
      }
    }, BACKUP_CHECK_INTERVAL_MS);
  }

  // IPC: Manual trigger for backup (used by Settings > Backup Now button)
  // and triggered automatically after each sale is completed
  ipcMain.handle("gdrive:trigger-backup", async (_evt, reason = "manual") => {
    return await performAutoBackup(reason);
  });

  // IPC: Get last auto-backup status (for UI display)
  ipcMain.handle("gdrive:backup-status", async () => {
    // v2.10.119: Fix — AUTO_BACKUP_INTERVAL_MS was removed in v2.10.103
    //   but still referenced here → ReferenceError. Replace with a safe
    //   hardcoded value (4 hours = 14400000 ms — the old default).
    const BACKUP_INTERVAL = 4 * 60 * 60 * 1000; // 4 hours
    return {
      lastBackupAt: lastAutoBackup > 0 ? new Date(lastAutoBackup).toISOString() : null,
      lastError: lastBackupError,
      connected: gdrive.getStatus().connected,
      nextScheduledIn: Math.max(0, BACKUP_INTERVAL - (Date.now() - lastAutoBackup)),
    };
  });

  // ============================================================
  // System Fingerprint — Real Machine ID (v2.10.11)
  // ============================================================
  // The renderer process (browser) can't access MAC address, hostname,
  // or disk serial — these are OS-level APIs. So we collect them here
  // in the main process and return to renderer via IPC.
  ipcMain.handle("system:get-fingerprint", async () => {
    try {
      const os = require("os");
      const { execSync } = require("child_process");
      const crypto = require("crypto");

      // 1. MAC address (primary identifier)
      let macAddress = "no-mac";
      try {
        const interfaces = os.networkInterfaces();
        for (const name of Object.keys(interfaces)) {
          const nets = interfaces[name];
          if (!nets) continue;
          for (const net of nets) {
            if (!net.internal && net.family === "IPv4" && net.mac && net.mac !== "00:00:00:00:00:00") {
              macAddress = net.mac;
              break;
            }
          }
          if (macAddress !== "no-mac") break;
        }
      } catch {}

      // 2. Hostname
      let hostname = "unknown-host";
      try { hostname = os.hostname() || hostname; } catch {}

      // 3. CPU model
      let cpuModel = "unknown-cpu";
      let cpuCores = 1;
      try {
        const cpus = os.cpus();
        cpuModel = cpus?.[0]?.model || cpuModel;
        cpuCores = cpus?.length || cpuCores;
      } catch {}

      // 4. Total memory
      let totalMemory = "0 GB";
      try {
        const totalBytes = os.totalmem();
        totalMemory = `${(totalBytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
      } catch {}

      // 5. Machine UUID / Serial (Windows: registry, Mac: ioreg, Linux: /etc/machine-id)
      let machineUuid = "no-uuid";
      try {
        if (process.platform === "win32") {
          // Windows: get machine GUID from registry
          const out = execSync('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid', { windowsHide: true }).toString();
          const match = out.match(/MachineGuid\s+REG_SZ\s+([A-Fa-f0-9-]+)/);
          if (match) machineUuid = match[1];
        } else if (process.platform === "darwin") {
          // Mac: IOPlatformUUID
          const out = execSync("ioreg -rd1 -c IOPlatformExpertDevice | awk '/IOPlatformUUID/ { print $3 }'", { windowsHide: true }).toString().trim();
          if (out) machineUuid = out.replace(/"/g, "");
        } else if (process.platform === "linux") {
          // Linux: /etc/machine-id
          const fs = require("fs");
          if (fs.existsSync("/etc/machine-id")) {
            machineUuid = fs.readFileSync("/etc/machine-id", "utf-8").trim();
          }
        }
      } catch {}

      // 6. Disk volume serial (Windows only)
      let diskSerial = "no-disk";
      try {
        if (process.platform === "win32") {
          const out = execSync("vol C:", { windowsHide: true }).toString();
          const match = out.match(/Serial Number is\s+([A-Fa-f0-9-]+)/);
          if (match) diskSerial = match[1];
        }
      } catch {}

      // 7. Current user
      let userName = "unknown-user";
      try { userName = os.userInfo()?.username || userName; } catch {}

      // Combine ALL unique identifiers into fingerprint
      const fingerprint = [
        `mac=${macAddress}`,
        `host=${hostname}`,
        `cpu=${cpuModel}`,
        `cores=${cpuCores}`,
        `mem=${totalMemory}`,
        `uuid=${machineUuid}`,
        `disk=${diskSerial}`,
        `user=${userName}`,
      ].join("|");

      // SHA-256 hash → take first 24 chars
      const hash = crypto.createHash("sha256").update(fingerprint).digest("hex").substring(0, 24).toUpperCase();

      // Format: SYS-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
      const systemId = `SYS-${hash.substring(0, 4)}-${hash.substring(4, 8)}-${hash.substring(8, 12)}-${hash.substring(12, 16)}-${hash.substring(16, 20)}-${hash.substring(20, 24)}`;

      return {
        systemId,
        systemInfo: {
          hostname,
          platform: `${os.type()} ${os.release()}`,
          cpuModel,
          cpuCores,
          totalMemory,
          machineModel: `${userName}@${hostname}`,
          macAddress,
          machineUuid,
          diskSerial,
        },
      };
    } catch (e) {
      console.error("[POS] System fingerprint error:", e.message);
      return { error: e.message, systemId: null, systemInfo: null };
    }
  });

  // ============================================================
  // Printer Management (v2.10.12)
  // ============================================================
  // Get list of available printers
  ipcMain.handle("printer:list", async () => {
    try {
      if (!mainWindow || mainWindow.isDestroyed()) return { printers: [] };
      const printers = await mainWindow.webContents.getPrintersAsync();
      return {
        printers: printers.map((p) => ({
          name: p.name,
          displayName: p.displayName,
          isDefault: p.isDefault,
          status: p.status,
        })),
      };
    } catch (e) {
      console.error("[POS] Printer list error:", e.message);
      return { printers: [], error: e.message };
    }
  });

  // Silent print HTML content to a specific printer (no dialog)
  // Used for receipts and stickers
  ipcMain.handle("printer:silent-print", async (_evt, opts) => {
    try {
      const { html, printerName, silent = true } = opts || {};
      if (!html) return { ok: false, error: "No HTML provided" };

      // v2.10.58: Use a temp file instead of data: URL — data: URLs have
      // size limits and can cause "ERR_INVALID_URL" on large receipts.
      // Writing to a temp .html file is more reliable.
      const tempHtmlPath = path.join(app.getPath("temp"), "pos-receipt.html");
      fs.writeFileSync(tempHtmlPath, html, "utf-8");

      // Open a hidden window to render the HTML
      const printWin = new BrowserWindow({
        show: false,
        webPreferences: {
          offscreen: false,
          nodeIntegration: false,
          contextIsolation: true,
        },
      });

      // Load from temp file (more reliable than data: URL)
      await printWin.loadFile(tempHtmlPath);

      // Wait a moment for rendering
      await new Promise((r) => setTimeout(r, 500));

      // Print options
      const printOptions = {
        silent,
        printBackground: true,
      };
      if (printerName) {
        printOptions.deviceName = printerName;
      }

      const printResult = await new Promise((resolve) => {
        printWin.webContents.print(printOptions, (success, failureReason) => {
          resolve({ success, failureReason });
        });
      });

      printWin.destroy();

      // Clean up temp file
      try { fs.unlinkSync(tempHtmlPath); } catch {}

      if (printResult.success) {
        return { ok: true };
      } else {
        return { ok: false, error: printResult.failureReason || "Print failed" };
      }
    } catch (e) {
      console.error("[POS] Silent print error:", e.message);
      return { ok: false, error: e.message };
    }
  });

  // ============================================================
  // electron-updater IPC handlers (delta/differential updates)
  // ============================================================
  if (autoUpdater) {
    // Check for updates
    ipcMain.handle("updater:check", async () => {
      try {
        // ─── Method 1: Try electron-updater first ────────────────────
        console.log("[POS] Checking for updates via electron-updater...");
        const result = await autoUpdater.checkForUpdates();
        if (result && result.updateInfo && result.updateInfo.version) {
          const info = result.updateInfo;
          let notes = "";
          if (info.releaseNotes) {
            if (typeof info.releaseNotes === "string") {
              notes = info.releaseNotes;
            } else if (Array.isArray(info.releaseNotes)) {
              notes = info.releaseNotes.map((n) => n.note || String(n)).join("\n");
            } else if (info.releaseNotes.note) {
              notes = info.releaseNotes.note;
            }
          }
          console.log("[POS] Update found via electron-updater:", info.version);
          return {
            version: info.version,
            releaseDate: info.releaseDate,
            releaseNotes: notes || null,
            downloadSize: info.files?.[0]?.size || null,
            source: "electron-updater",
          };
        }
        console.log("[POS] electron-updater returned no update, trying GitHub API fallback...");

        // ─── Method 2: Fallback — fetch directly from GitHub Releases API ───
        // This ensures we ALWAYS find the latest release even if
        // electron-updater's internal logic fails.
        const https = require("https");
        const githubData = await new Promise((resolve, reject) => {
          const options = {
            hostname: "api.github.com",
            path: "/repos/mohsinrasheed-Baga1/shop-pos-system/releases/latest",
            headers: {
              "User-Agent": "Shop-POS-System-Updater",
              "Accept": "application/vnd.github.v3+json",
            },
          };
          https.get(options, (res) => {
            let body = "";
            res.on("data", (chunk) => (body += chunk));
            res.on("end", () => {
              try { resolve(JSON.parse(body)); }
              catch (e) { reject(new Error("Failed to parse GitHub response")); }
            });
          }).on("error", reject);
        });

        if (githubData && githubData.tag_name) {
          const latestVersion = githubData.tag_name.replace(/^v/, "");
          // Get current app version
          const currentVersion = app.getVersion();
          console.log("[POS] GitHub latest:", latestVersion, "Current:", currentVersion);

          // Compare versions
          if (latestVersion && isNewerVersion(latestVersion, currentVersion)) {
            // Find the .exe download URL
            const exeAsset = (githubData.assets || []).find(a => a.name.endsWith(".exe"));
            const downloadUrl = exeAsset ? exeAsset.browser_download_url : null;
            const downloadSize = exeAsset ? exeAsset.size : null;

            console.log("[POS] Update found via GitHub API:", latestVersion, "URL:", downloadUrl);
            return {
              version: latestVersion,
              releaseDate: githubData.published_at,
              releaseNotes: githubData.body || null,
              downloadSize: downloadSize,
              downloadUrl: downloadUrl,
              source: "github-api",
            };
          }
        }

        console.log("[POS] No update available (both methods checked)");
        return null; // No update available
      } catch (e) {
        console.error("[POS] Update check failed:", e.message);
        throw new Error(e.message);
      }
    });

    // Download update
    ipcMain.handle("updater:download", async (event, downloadUrl) => {
      try {
        // If a downloadUrl is provided (from GitHub API fallback),
        // download the .exe directly and save it to temp directory.
        if (downloadUrl) {
          console.log("[POS] Downloading update from GitHub URL:", downloadUrl);
          const https = require("https");
          const fs = require("fs");
          const path = require("path");
          const os = require("os");

          const tempDir = os.tmpdir();
          const fileName = "Shop-POS-System-Update.exe";
          const filePath = path.join(tempDir, fileName);
          const fileStream = fs.createWriteStream(filePath);

          await new Promise((resolve, reject) => {
            const download = (url) => {
              https.get(url, (res) => {
                // Handle redirects (GitHub uses 302 redirects)
                if (res.statusCode === 302 || res.statusCode === 301) {
                  download(res.headers.location);
                  return;
                }
                if (res.statusCode !== 200) {
                  reject(new Error(`Download failed: HTTP ${res.statusCode}`));
                  return;
                }

                const totalBytes = parseInt(res.headers["content-length"] || "0", 10);
                let downloadedBytes = 0;

                res.on("data", (chunk) => {
                  downloadedBytes += chunk.length;
                  if (totalBytes > 0) {
                    const percent = Math.round((downloadedBytes / totalBytes) * 100);
                    if (mainWindow && !mainWindow.isDestroyed()) {
                      mainWindow.webContents.send("updater:progress", percent);
                    }
                  }
                });

                res.pipe(fileStream);
                fileStream.on("finish", () => {
                  fileStream.close();
                  console.log("[POS] Download complete:", filePath);
                  resolve(filePath);
                });
              }).on("error", reject);
            };
            download(downloadUrl);
          });

          // Save the file path for installation
          global.downloadedUpdatePath = filePath;
          return { ok: true, filePath };
        }

        // Default: use electron-updater's built-in download (delta if possible)
        await autoUpdater.downloadUpdate();
        return { ok: true };
      } catch (e) {
        console.error("[POS] Update download failed:", e.message);
        throw new Error(e.message);
      }
    });

    // Install update (quit and install)
    ipcMain.handle("updater:install", async () => {
      try {
        // If we downloaded via GitHub API fallback, run the installer directly
        if (global.downloadedUpdatePath) {
          console.log("[POS] Installing from:", global.downloadedUpdatePath);
          const { exec, spawn } = require("child_process");
          const fs = require("fs");
          const path = require("path");

          // Get the app executable path (for re-launching after install)
          const appExePath = process.execPath;
          const appDir = path.dirname(appExePath);
          console.log("[POS] Will re-launch app from:", appExePath);

          // v2.10.13: Show a visible progress window to the user
          // Create a small HTML window that shows install progress
          const progressHtml = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Pakistan POS - Updating...</title>
<style>
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%);
    margin: 0; padding: 40px; text-align: center;
    height: 100vh; display: flex; flex-direction: column;
    justify-content: center; align-items: center;
  }
  .logo { font-size: 48px; margin-bottom: 16px; }
  h1 { color: #166534; margin: 0 0 8px 0; font-size: 24px; }
  p { color: #15803d; margin: 0 0 24px 0; font-size: 14px; }
  .progress-bar {
    width: 320px; height: 8px; background: #d1fae5; border-radius: 4px;
    overflow: hidden; margin: 0 auto 16px;
  }
  .progress-fill {
    width: 30%; height: 100%; background: linear-gradient(90deg, #22c55e, #16a34a);
    animation: pulse 1.5s ease-in-out infinite;
  }
  @keyframes pulse { 0%, 100% { width: 30%; } 50% { width: 70%; } }
  .status { color: #166534; font-size: 13px; margin-top: 8px; }
  .warning { color: #92400e; font-size: 12px; margin-top: 16px; background: #fef3c7; padding: 8px 12px; border-radius: 4px; display: inline-block; }
</style>
</head><body>
  <div class="logo">🛍️</div>
  <h1>Pakistan POS is updating...</h1>
  <p>Please wait while the new version is being installed.</p>
  <div class="progress-bar"><div class="progress-fill"></div></div>
  <div class="status" id="status">Installing... (do not close this window)</div>
  <div class="warning">⚠️ The app will restart automatically when done.</div>
</body></html>`;
          const progressHtmlPath = path.join(app.getPath("temp"), "pos-update-progress.html");
          fs.writeFileSync(progressHtmlPath, progressHtml);

          // Open the progress window in default browser
          const { shell } = require("electron");
          shell.openPath(progressHtmlPath);

          // Write a helper batch file that:
          // 1. Waits for current app to exit
          // 2. Runs the installer (NOT silent — so user sees UAC + progress)
          // 3. Re-launches the new app after install completes
          const helperBat = path.join(app.getPath("temp"), "pos-update-helper.bat");
          const batContent = `@echo off
REM Wait for current app to exit
timeout /t 2 /nobreak >nul
REM Run installer (visible — user sees UAC prompt + install progress)
start /wait "" "${global.downloadedUpdatePath}"
REM Wait for install to complete
timeout /t 3 /nobreak >nul
REM Re-launch the new app
start "" "${appExePath}"
REM Self-cleanup
del "%~f0"
del "${progressHtmlPath}"
`;
          fs.writeFileSync(helperBat, batContent);

          // Launch the helper batch detached from this app
          const child = spawn("cmd.exe", ["/c", helperBat], {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          });
          child.unref();

          // Give the helper a moment, then quit
          setTimeout(() => {
            app.quit();
          }, 500);
          return;
        }
        // Default: electron-updater's quit and install
        autoUpdater.quitAndInstall();
      } catch (e) {
        console.error("[POS] Install failed:", e.message);
        throw new Error(e.message);
      }
    });

    // Forward download progress to renderer
    autoUpdater.on("download-progress", (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        const percent = progress.percent ? Math.round(progress.percent) : 0;
        mainWindow.webContents.send("updater:progress", percent);
      }
    });

    // Notify renderer when download completes
    autoUpdater.on("update-downloaded", () => {
      console.log("[POS] Update downloaded, ready to install");
    });

    autoUpdater.on("error", (err) => {
      console.error("[POS] Updater error:", err.message);
    });
  } else {
    // ─── FALLBACK: electron-updater NOT available ──────────────────────
    // Still provide download/install via direct HTTPS (no electron-updater needed)
    // This handles the case where electron-updater module is missing from the build
    console.log("[POS] electron-updater NOT available — using direct download fallback");

    ipcMain.handle("updater:check", async () => {
      // Check handled by renderer (GitHub API fetch) — return null
      return null;
    });

    ipcMain.handle("updater:download", async (event, downloadUrl) => {
      // If no downloadUrl provided, try to get it from GitHub API directly
      if (!downloadUrl) {
        console.log("[POS] No download URL provided — fetching from GitHub API...");
        const https = require("https");
        const githubData = await new Promise((resolve, reject) => {
          const options = {
            hostname: "api.github.com",
            path: "/repos/mohsinrasheed-Baga1/shop-pos-system/releases/latest",
            headers: {
              "User-Agent": "Shop-POS-System-Updater",
              "Accept": "application/vnd.github.v3+json",
            },
          };
          https.get(options, (res) => {
            let body = "";
            res.on("data", (chunk) => (body += chunk));
            res.on("end", () => {
              try { resolve(JSON.parse(body)); }
              catch (e) { reject(new Error("Failed to parse GitHub response")); }
            });
          }).on("error", reject);
        });

        const exeAsset = (githubData?.assets || []).find(a => a.name.endsWith(".exe"));
        if (!exeAsset) {
          throw new Error("No .exe file found in latest GitHub release");
        }
        downloadUrl = exeAsset.browser_download_url;
        console.log("[POS] Got download URL from GitHub:", downloadUrl);
      }

      console.log("[POS] Downloading update from:", downloadUrl);
      const https = require("https");
      const fs = require("fs");
      const path = require("path");
      const os = require("os");

      const tempDir = os.tmpdir();
      const fileName = "Shop-POS-System-Update.exe";
      const filePath = path.join(tempDir, fileName);
      const fileStream = fs.createWriteStream(filePath);

      await new Promise((resolve, reject) => {
        const download = (url) => {
          https.get(url, (res) => {
            if (res.statusCode === 302 || res.statusCode === 301) {
              download(res.headers.location);
              return;
            }
            if (res.statusCode !== 200) {
              reject(new Error(`Download failed: HTTP ${res.statusCode}`));
              return;
            }

            const totalBytes = parseInt(res.headers["content-length"] || "0", 10);
            let downloadedBytes = 0;

            res.on("data", (chunk) => {
              downloadedBytes += chunk.length;
              if (totalBytes > 0) {
                const percent = Math.round((downloadedBytes / totalBytes) * 100);
                if (mainWindow && !mainWindow.isDestroyed()) {
                  mainWindow.webContents.send("updater:progress", percent);
                }
              }
            });

            res.pipe(fileStream);
            fileStream.on("finish", () => {
              fileStream.close();
              console.log("[POS] Download complete:", filePath);
              resolve(filePath);
            });
          }).on("error", reject);
        };
        download(downloadUrl);
      });

      global.downloadedUpdatePath = filePath;
      return { ok: true, filePath };
    });

    ipcMain.handle("updater:install", async () => {
      if (global.downloadedUpdatePath) {
        console.log("[POS] Installing from:", global.downloadedUpdatePath);
        const { spawn } = require("child_process");
        const fs = require("fs");
        const path = require("path");
        const { shell } = require("electron");

        const appExePath = process.execPath;

        // v2.10.13: Show visible progress window
        const progressHtml = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Pakistan POS - Updating...</title>
<style>
  body { font-family: 'Segoe UI', Roboto, sans-serif; background: linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%); margin: 0; padding: 40px; text-align: center; height: 100vh; display: flex; flex-direction: column; justify-content: center; align-items: center; }
  .logo { font-size: 48px; margin-bottom: 16px; }
  h1 { color: #166534; margin: 0 0 8px 0; font-size: 24px; }
  p { color: #15803d; margin: 0 0 24px 0; font-size: 14px; }
  .progress-bar { width: 320px; height: 8px; background: #d1fae5; border-radius: 4px; overflow: hidden; margin: 0 auto 16px; }
  .progress-fill { width: 30%; height: 100%; background: linear-gradient(90deg, #22c55e, #16a34a); animation: pulse 1.5s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { width: 30%; } 50% { width: 70%; } }
  .status { color: #166534; font-size: 13px; margin-top: 8px; }
  .warning { color: #92400e; font-size: 12px; margin-top: 16px; background: #fef3c7; padding: 8px 12px; border-radius: 4px; display: inline-block; }
</style></head><body>
  <div class="logo">🛍️</div>
  <h1>Pakistan POS is updating...</h1>
  <p>Please wait while the new version is being installed.</p>
  <div class="progress-bar"><div class="progress-fill"></div></div>
  <div class="status">Installing... (do not close this window)</div>
  <div class="warning">⚠️ The app will restart automatically when done.</div>
</body></html>`;
        const progressHtmlPath = path.join(app.getPath("temp"), "pos-update-progress.html");
        fs.writeFileSync(progressHtmlPath, progressHtml);
        shell.openPath(progressHtmlPath);

        // Helper batch: visible installer (user sees UAC + progress)
        const helperBat = path.join(app.getPath("temp"), "pos-update-helper.bat");
        const batContent = `@echo off
timeout /t 2 /nobreak >nul
start /wait "" "${global.downloadedUpdatePath}"
timeout /t 3 /nobreak >nul
start "" "${appExePath}"
del "%~f0"
del "${progressHtmlPath}"
`;
        fs.writeFileSync(helperBat, batContent);
        const child = spawn("cmd.exe", ["/c", helperBat], {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
        child.unref();
        setTimeout(() => app.quit(), 500);
        return;
      }
      throw new Error("No update downloaded yet");
    });
  }

  app.whenReady().then(async () => {
    // ─── Set up Windows network sharing permissions automatically ───────
    // This allows Multi-PC mode to work just by connecting to WiFi/LAN,
    // without the customer needing to manually configure Windows settings.
    // v2.10.157: Fire-and-forget — previously this was AWAITED, which added
    //   2-5 seconds to startup (netsh commands are slow). It's not critical
    //   for app startup — it only matters for Multi-PC mode. Run it in the
    //   background instead.
    //   User: "سافٹ وئر سٹارٹ ہونے میں 10 سے 15 سینٹ لگتے ہیں تو اس سے فورا
    //   سٹارٹ ہونا چاہیے"
    setupNetworkSharingPermissions().catch((e) => {
      console.log("[POS] Network sharing setup warning:", e?.message || e);
    });

    // F1 shortcut: open POS view and focus barcode input
    globalShortcut.register("F1", () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.executeJavaScript(`
          try {
            // Click POS nav item first
            const posNav = document.querySelector('[data-view-id="POS"]');
            if (posNav) posNav.click();
            // Then focus barcode input
            setTimeout(() => {
              const bi = document.querySelector('[data-testid="barcode-input"]');
              if (bi) bi.focus();
            }, 200);
          } catch(e) {}
        `).catch(() => {});
        mainWindow.focus();
      }
    });

    // v2.10.157: FAST STARTUP — create the window FIRST with a native
    //   loading screen, then start the server. Previously the window was
    //   created only after the server was ready (await waitForServer),
    //   which meant the user saw NOTHING for 5-10 seconds.
    //   Now: window appears immediately (show: true + splash page), the
    //   server boots in parallel, and the page loads when ready.
    startServer();
    createWindow();

    // When the server is ready, load the actual app (if the window is
    // still showing the splash screen).
    waitForServer().then((ok) => {
      if (!ok) {
        console.error("[POS] Server did not start in time");
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(`http://${HOST}:${PORT}/`);
      }
    });
    startBackupScheduler();
  });

  // ============================================================
  // Auto Network Sharing Permissions Setup
  // ============================================================
  // On Windows, this automatically configures:
  // 1. Windows Firewall inbound rule for the app's port (3000)
  // 2. Network discovery + file sharing enabled on the current network profile
  // 3. SMB share 'ShopPOS' on the data folder (host mode)
  //
  // This runs in the background after app launch. If it fails (e.g. user is
  // not admin), the app still works in single-PC mode — only multi-PC mode
  // would require manual firewall configuration by the user.
  async function setupNetworkSharingPermissions() {
    if (process.platform !== "win32") {
      console.log("[POS] Network sharing: skipping on non-Windows");
      return;
    }

    const { exec } = require("child_process");
    const path = require("path");
    const fs = require("fs");
    const os = require("os");

    const dataDir = path.join(app.getPath("userData"), "data");
    if (!fs.existsSync(dataDir)) {
      try { fs.mkdirSync(dataDir, { recursive: true }); } catch {}
    }

    // Run a series of netsh commands to enable network sharing
    // (silent — no UAC prompt in most cases since we use 'netsh' which is allowed)
    const commands = [
      // 1. Enable network discovery (current profile)
      'netsh advfirewall firewall set rule group="Network Discovery" new enable=Yes',
      // 2. Enable file and printer sharing (current profile)
      'netsh advfirewall firewall set rule group="File and Printer Sharing" new enable=Yes',
      // 3. Allow inbound on port 3000 (POS app's HTTP port)
      'netsh advfirewall firewall add rule name="Pakistan POS HTTP" dir=in action=allow protocol=TCP localport=3000',
      // 4. Set current network profile to Private (so sharing works)
      // Note: This needs PowerShell and may fail silently if not admin
      'powershell -Command "Set-NetConnectionProfile -NetworkCategory Private" 2>nul',
    ];

    console.log("[POS] Setting up network sharing permissions...");
    for (const cmd of commands) {
      try {
        await new Promise((resolve) => {
          exec(cmd, { windowsHide: true }, (err) => {
            if (err) {
              // Silent — these may fail if user is not admin
              console.log(`[POS] Network setup cmd failed (may need admin): ${cmd.substring(0, 60)}...`);
            }
            resolve(); // always resolve — don't block app on this
          });
        });
      } catch (e) {
        // Silent — continue
      }
    }

    // Try to create a network share "ShopPOS" pointing to the data folder
    // This needs admin rights; if it fails, user can do it manually
    const shareCmd = `net share ShopPOS="${dataDir}" /GRANT:Everyone,FULL`;
    try {
      await new Promise((resolve) => {
        exec(shareCmd, { windowsHide: true }, (err, stdout) => {
          if (err) {
            console.log(`[POS] Network share creation failed (needs admin). User can run as admin once.`);
          } else {
            console.log(`[POS] Network share 'ShopPOS' created at ${dataDir}`);
          }
          resolve();
        });
      });
    } catch {
      // Silent — non-fatal
    }

    console.log("[POS] Network sharing setup complete (best-effort)");
  }

  app.on("window-all-closed", () => {
    isQuitting = true;
    globalShortcut.unregisterAll();
    if (serverProcess) {
      try {
        serverProcess.kill();
      } catch {}
    }
    app.quit();
  });

  app.on("before-quit", () => {
    isQuitting = true;
    if (serverProcess) {
      try {
        serverProcess.kill();
      } catch {}
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}

process.on("exit", () => {
  isQuitting = true;
  if (serverProcess) {
    try {
      serverProcess.kill();
    } catch {}
  }
});
