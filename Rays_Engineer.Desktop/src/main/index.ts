import { app, BrowserWindow, Menu } from 'electron'
import { join } from 'node:path'
import { registerIpc } from './ipc'
import {
    APP_ORIGIN,
    DEV_SERVER_URL,
    applySecurityPolicies,
    registerAppProtocol,
    registerPrivilegedSchemes,
} from './security'
import { WorkerHost } from './worker-host'

const worker = new WorkerHost()

app.enableSandbox()
registerPrivilegedSchemes()

// The smoke test runs on a profile of its own. Electron takes the user-data folder from Windows
// (known folders), not from %APPDATA%, so the test cannot redirect it through the environment.
const testUserData = process.env['RAYS_TEST_USER_DATA']
if (testUserData) app.setPath('userData', testUserData)

if (!app.requestSingleInstanceLock()) {
    app.quit()
} else {
    app.on('second-instance', () => {
        const win = BrowserWindow.getAllWindows()[0]
        if (win) {
            if (win.isMinimized()) win.restore()
            win.focus()
        }
    })

    app.whenReady().then(() => {
        applySecurityPolicies()
        registerAppProtocol(join(__dirname, '../renderer'))
        // No menu bar (Electron's default File / Edit / View … would appear on Alt), also in development.
        Menu.setApplicationMenu(null)

        worker.start()
        registerIpc(worker)
        createWindow()

        app.on('activate', () => {
            if (BrowserWindow.getAllWindows().length === 0) createWindow()
        })
    })

    app.on('window-all-closed', () => {
        if (process.platform !== 'darwin') app.quit()
    })

    app.on('before-quit', () => worker.stop())
}

function createWindow(): void {
    const win = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 960,
        minHeight: 600,
        show: false,
        backgroundColor: '#0a0a0f',
        autoHideMenuBar: true,
        title: 'Rays Engineer',
        // Packaged, the window takes the exe's icon (electron-builder.yml); in dev it comes from build/.
        ...(app.isPackaged ? {} : { icon: join(__dirname, '../../build/icon.png') }),
        webPreferences: {
            preload: join(__dirname, '../preload/index.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
            spellcheck: false,
        },
    })

    win.once('ready-to-show', () => win.show())

    // Without a menu Electron's dev shortcuts are gone: in development only, F12 / Ctrl+Shift+I and Ctrl+R.
    if (!app.isPackaged) {
        win.webContents.on('before-input-event', (_e, input) => {
            if (input.type !== 'keyDown') return
            const key = input.key.toLowerCase()
            if (key === 'f12' || (input.control && input.shift && key === 'i')) win.webContents.toggleDevTools()
            else if (input.control && !input.shift && key === 'r') win.webContents.reload()
        })
    }

    if (DEV_SERVER_URL) win.loadURL(DEV_SERVER_URL)
    else win.loadURL(`${APP_ORIGIN}/index.html`)
}
