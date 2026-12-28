import { useEffect, useState, type RefObject } from 'react'
import type { Size } from './model'

/** Inner size of an element, followed as it changes; null until it is laid out. */
export function useSize(ref: RefObject<HTMLElement | null>): Size | null {
    const [size, setSize] = useState<Size | null>(null)
    useEffect(() => {
        const el = ref.current
        if (!el) return
        const read = () => {
            const w = el.clientWidth, h = el.clientHeight
            setSize(s => (w < 1 || h < 1 ? null : s?.w === w && s.h === h ? s : { w, h }))
        }
        read()
        const ro = new ResizeObserver(read)
        ro.observe(el)
        return () => ro.disconnect()
    }, [ref])
    return size
}
