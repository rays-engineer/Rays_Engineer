/**
 * Read-only access to a named Windows file mapping (Kunos' Local\acpmf_*
 * pages) via koffi. Pages are copied into JS memory on every read —
 * Electron's V8 sandbox does not allow ArrayBuffers on foreign memory.
 * Windows only; the module is loaded lazily so tests run anywhere.
 */
import { createRequire } from 'node:module'

const FILE_MAP_READ = 0x0004

interface Kernel32 {
    OpenFileMappingW(access: number, inherit: number, name: string): unknown
    MapViewOfFile(handle: unknown, access: number, high: number, low: number, bytes: number): unknown
    UnmapViewOfFile(view: unknown): number
    CloseHandle(handle: unknown): number
    VirtualQuery(address: unknown, info: Record<string, unknown>, length: number): number
    timeBeginPeriod(ms: number): number
    timeEndPeriod(ms: number): number
    copy(view: unknown, bytes: number): Uint8Array
    copyAt(view: unknown, offset: number, bytes: number): Uint8Array
    mbiSize: number
}

let api: Kernel32 | null | undefined

function load(): Kernel32 | null {
    if (api !== undefined) return api
    if (process.platform !== 'win32') return (api = null)
    try {
        // Native module: required at runtime, externalised by the build (electron.vite.config.ts).
        const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi')
        const k32 = koffi.load('kernel32.dll')
        const winmm = koffi.load('winmm.dll')
        const MBI = koffi.struct('MEMORY_BASIC_INFORMATION', {
            BaseAddress: 'void *', AllocationBase: 'void *', AllocationProtect: 'uint32', PartitionId: 'uint16',
            RegionSize: 'size_t', State: 'uint32', Protect: 'uint32', Type: 'uint32',
        })
        const OpenFileMappingW = k32.func('void * __stdcall OpenFileMappingW(uint32 dwDesiredAccess, int bInheritHandle, str16 lpName)')
        const MapViewOfFile = k32.func('void * __stdcall MapViewOfFile(void *hFileMappingObject, uint32 dwDesiredAccess, uint32 dwFileOffsetHigh, uint32 dwFileOffsetLow, size_t dwNumberOfBytesToMap)')
        const UnmapViewOfFile = k32.func('int __stdcall UnmapViewOfFile(void *lpBaseAddress)')
        const CloseHandle = k32.func('int __stdcall CloseHandle(void *hObject)')
        const VirtualQuery = k32.func('size_t __stdcall VirtualQuery(void *lpAddress, _Out_ MEMORY_BASIC_INFORMATION *lpBuffer, size_t dwLength)')
        const timeBeginPeriod = winmm.func('uint32 __stdcall timeBeginPeriod(uint32 uPeriod)')
        const timeEndPeriod = winmm.func('uint32 __stdcall timeEndPeriod(uint32 uPeriod)')
        api = {
            OpenFileMappingW, MapViewOfFile, UnmapViewOfFile, CloseHandle, VirtualQuery, timeBeginPeriod, timeEndPeriod,
            copy: (view, bytes) => koffi.decode(view, koffi.array('uint8', bytes, 'Typed')) as Uint8Array,
            copyAt: (view, offset, bytes) => koffi.decode(view, offset, koffi.array('uint8', bytes, 'Typed')) as Uint8Array,
            mbiSize: koffi.sizeof(MBI),
        }
    } catch (err) {
        console.error('[shm] koffi unavailable', err)
        api = null
    }
    return api
}

export function sharedMemoryAvailable(): boolean {
    return load() !== null
}

/** Raises the Windows timer resolution to 1 ms while a live game is active (default is ~15.6 ms). */
export function setHighResolutionTimer(on: boolean): void {
    const k = load()
    if (!k) return
    if (on) k.timeBeginPeriod(1)
    else k.timeEndPeriod(1)
}

export class SharedPage {
    private handle: unknown = null
    private view: unknown = null
    private readable = 0
    private region = 0

    constructor(readonly name: string, private readonly wanted: number) {}

    get isOpen(): boolean {
        return this.view !== null
    }

    /** Bytes of the mapped region (0 while not open). */
    get regionSize(): number {
        return this.view ? this.region : 0
    }

    /** Opens the mapping if the game has created it; false if not (yet). */
    open(): boolean {
        if (this.view) return true
        const k = load()
        if (!k) return false
        const h = k.OpenFileMappingW(FILE_MAP_READ, 0, this.name)
        if (!h) return false
        const v = k.MapViewOfFile(h, FILE_MAP_READ, 0, 0, 0)
        if (!v) { k.CloseHandle(h); return false }
        // Never read past the mapped region: older game versions create smaller pages.
        const info: Record<string, unknown> = {}
        k.VirtualQuery(v, info, k.mbiSize)
        const region = Number(info['RegionSize'] ?? 0)
        this.handle = h
        this.view = v
        this.readable = Math.min(this.wanted, region > 0 ? region : this.wanted)
        this.region = region > 0 ? region : this.wanted
        return true
    }

    /**
     * Copy of the page, or null if it is not open. `whole` = the entire mapped region (raw
     * captures: a game may write past the struct we know).
     */
    read(whole = false): DataView | null {
        const k = load()
        if (!k || !this.view) return null
        const bytes = k.copy(this.view, whole ? this.region : this.readable)
        return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    }

    /** Copy of `length` bytes at `offset` (large pages: read only the part needed), or null if not open / out of range. */
    readAt(offset: number, length: number): DataView | null {
        const k = load()
        if (!k || !this.view || offset < 0 || length <= 0 || offset + length > this.readable) return null
        const bytes = k.copyAt(this.view, offset, length)
        return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    }

    close(): void {
        const k = load()
        if (k && this.view) k.UnmapViewOfFile(this.view)
        if (k && this.handle) k.CloseHandle(this.handle)
        this.view = this.handle = null
    }
}
