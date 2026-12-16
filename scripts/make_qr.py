"""Make a QR code that opens a link when scanned: python scripts/make_qr.py [URL] [name]"""
import sys
import segno

url = sys.argv[1] if len(sys.argv) > 1 else "https://namma-space-omega.vercel.app"
name = sys.argv[2] if len(sys.argv) > 2 else "namma-space"
qr = segno.make(url, error=segno.consts.ERROR_LEVELS["Q"] if hasattr(segno.consts, "ERROR_LEVELS") else "q")
qr.save(f"docs/qr/{name}.png", scale=24, border=4)
qr.save(f"docs/qr/{name}.svg", scale=10, border=4)
print("QR for", url, "->", f"docs/qr/{name}.png")
