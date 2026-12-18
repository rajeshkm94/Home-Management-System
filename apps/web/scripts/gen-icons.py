"""Generates public/icons/icon-192.png and icon-512.png (white house on teal) with no dependencies."""
import struct, zlib, os
def png(size):
    s = size / 512
    poly = [(256,110),(100,250),(144,250),(144,390),(236,390),(236,300),(276,300),(276,390),(368,390),(368,250),(412,250)]
    poly = [(x*s, y*s) for x, y in poly]
    def inside(px, py):
        c = False
        for i in range(len(poly)):
            x1,y1 = poly[i]; x2,y2 = poly[(i+1)%len(poly)]
            if (y1 > py) != (y2 > py) and px < (x2-x1)*(py-y1)/(y2-y1)+x1: c = not c
        return c
    rows = b''
    for y in range(size):
        rows += b'\x00' + b''.join((b'\xff\xff\xff' if inside(x+.5, y+.5) else b'\x0f\x76\x6e') for x in range(size))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b'')
os.makedirs('public/icons', exist_ok=True)
for n in (192, 512): open(f'public/icons/icon-{n}.png', 'wb').write(png(n))
