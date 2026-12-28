import { describe, expect, it } from 'vitest'
import { imageMime } from './lmu-images'

describe('imageMime', () => {
    it('accepts PNG, JPEG and WebP only', () => {
        expect(imageMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png')
        expect(imageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
        expect(imageMime(Uint8Array.from(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')))).toBe('image/webp')
        expect(imageMime(Uint8Array.from(Buffer.from('<svg onload=alert(1)>', 'latin1')))).toBeNull()
        expect(imageMime(new Uint8Array())).toBeNull()
    })
})
