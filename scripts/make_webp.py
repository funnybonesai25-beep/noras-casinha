"""Create high-quality WebP copies of each photo at screen-matched widths."""
import glob, os, sys
from PIL import Image
src_dir = sys.argv[1]
total_in = total_out = 0
for f in sorted(glob.glob(os.path.join(src_dir, "*.jpg"))):
    im = Image.open(f); im.load()
    w, h = im.size
    base = f[:-4]
    widths = [x for x in (960, 1600) if x < w] + [w] if w > 1024 else [w]
    total_in += os.path.getsize(f)
    for tw in widths:
        out = f"{base}-{tw}.webp"
        img = im if tw == w else im.resize((tw, round(h * tw / w)), Image.LANCZOS)
        img.save(out, "WEBP", quality=86, method=6)
        if tw == max(widths) or tw == 1600: total_out += 0
        print(os.path.basename(out), os.path.getsize(out)//1024, "KB")
print("originals total", total_in//1024, "KB")
