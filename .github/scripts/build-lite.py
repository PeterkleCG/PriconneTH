#!/usr/bin/env python3
"""บีบ PNG ทุกไฟล์ในโฟลเดอร์เป็น 256 สี (เขียนทับ) สำหรับทำ Patch Lite - ใช้ใน lite.yml

  python build-lite.py <โฟลเดอร์>

ส่วนบีบสีมาจากโปรแกรม Texture Compress ผลลัพธ์จึงหน้าตาเหมือนที่ดูในพรีวิวของโปรแกรม
ชื่อไฟล์/Hash, ความกว้างยาว และขอบโปร่งคงเดิม ไฟล์ที่บีบไม่ได้หรือไม่เล็กลงจะใช้ตัวเดิม
ต้องมี pngquant, Pillow, numpy
"""
import io
import os
import struct
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image

SPEED = os.environ.get("PNGQUANT_SPEED", "1")
MIN_SAVE = 0.05         # เล็กลงไม่ถึง 5% = ไม่คุ้ม ใช้ไฟล์เดิม
MAX_BAD = 0.02          # มีปัญหาเกิน 2% ของไฟล์ = ผิดปกติ ไม่ปล่อย Lite


# ------------------------------------------------------------------ PNG
def png_info(head):
    """(กว้าง, สูง, บิต, ชนิดสี) - ชนิดสี 3 = มีตารางสีอยู่แล้ว"""
    if head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        raise ValueError("ไม่ใช่ไฟล์ PNG จริง (นามสกุลไม่ตรงกับเนื้อไฟล์)")
    return struct.unpack(">IIBB", head[16:26])


def pngquant(data, colors, dither):
    cmd = ["pngquant", "--speed", SPEED, "--strip"]
    cmd += ["--floyd=%.2f" % (dither / 100)] if dither else ["--nofs"]
    r = subprocess.run(cmd + [str(colors), "-"], input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if r.returncode:
        raise ValueError("pngquant: %s" % r.stderr.decode("utf-8", "replace").strip()[-200:])
    return r.stdout


def quant(rgba, colors, dither):
    """ภาพ RGBA (numpy) -> (หมายเลขสีของแต่ละจุด, ตารางสี RGBA)"""
    f = io.BytesIO()
    Image.fromarray(rgba).save(f, "PNG", compress_level=1)
    im = Image.open(io.BytesIO(pngquant(f.getvalue(), colors, dither)))
    if im.mode != "P" or im.size != rgba.shape[1::-1]:
        raise ValueError("ผลลัพธ์ไม่สมบูรณ์")
    idx = np.array(im)
    pal = np.full((256, 4), 255, np.uint8)
    p = np.array(im.getpalette("RGB"), np.uint8).reshape(-1, 3)
    pal[:len(p), :3] = p
    t = im.info.get("transparency")
    if isinstance(t, bytes):
        pal[:len(t), 3] = list(t)
    elif t is not None:
        pal[t, 3] = 0
    return idx, pal


def compress(data, colors=256, dither=100):
    """bytes PNG -> bytes PNG ที่บีบแล้ว
    pngquant ลดสีรวมทั้งภาพทีเดียว ขอบกึ่งโปร่งที่มีไม่กี่จุดเลยได้สีเพี้ยนและหยัก
    จึงแยกทำส่วนทึบกับส่วนกึ่งโปร่ง แล้วรวมตารางสีเข้าด้วยกัน"""
    png_info(data)
    if b"acTL" in data[:4096]:
        raise ValueError("ภาพเคลื่อนไหว (APNG) ไม่รองรับ")
    src = Image.open(io.BytesIO(data))
    if src.mode.startswith("I"):
        raise ValueError("ภาพ 16-bit ไม่รองรับ")
    px = np.array(src.convert("RGBA"))
    al = px[..., 3]
    clear, solid = al == 0, al == 255
    semi = ~clear & ~solid
    out = np.zeros(al.shape, np.int32)
    parts, used = [], 0             # ตารางสีรวม

    def add(mask, idx, pal):
        nonlocal used
        u, inv = np.unique(idx[mask], return_inverse=True)
        out[mask] = inv.reshape(-1) + used
        parts.append(pal[u])
        used += len(u)

    if clear.any():
        out[clear] = 0
        parts.append(np.zeros((1, 4), np.uint8))
        used = 1
    if semi.any():
        share = semi.sum() / (~clear).sum()
        k = colors - used if not solid.any() else min(
            max(int(colors * share), colors // 8, 2), colors - used - max(2, colors // 4))
        part = px.copy()
        part[~semi] = 0
        # ขอบบางๆ ไม่ต้องเกลี่ย (จะเป็นจุด) ส่วนแสงฟุ้งกว้างๆ ต้องเกลี่ยไม่ให้เป็นแถบ
        idx, pal = quant(part, max(2, k), dither if share > 0.05 else 0)
        add(semi, idx, pal)
    if solid.any():
        part = px.copy()
        part[clear, :3] = 0
        part[..., 3] = 255
        idx, pal = quant(part, colors - used, dither)
        pal[:, 3] = 255
        add(solid, idx, pal)
    pal = np.concatenate(parts)
    order = np.argsort(pal[:, 3], kind="stable")      # สีโปร่งขึ้นก่อน ไฟล์เล็กลงนิดหน่อย
    rank = np.empty_like(order)
    rank[order] = np.arange(len(order))
    pal = pal[order]
    im = Image.fromarray(rank[out].astype(np.uint8))
    im.putpalette(pal[:, :3].tobytes(), "RGB")
    kw = {} if pal[-1, 3] == 255 and pal[0, 3] == 255 else dict(transparency=pal[:, 3].tobytes())
    f = io.BytesIO()
    im.save(f, "PNG", optimize=True, **kw)
    return f.getvalue()


def one(path):
    """คืน (ก่อน, หลัง, ปัญหา)"""
    with open(path, "rb") as f:
        old = f.read()
    try:
        if png_info(old[:32])[3] == 3:
            return len(old), len(old), ""
        new = compress(old)
        if png_info(new[:32])[:2] != png_info(old[:32])[:2]:
            raise ValueError("ขนาดภาพเปลี่ยน")
    except (OSError, ValueError, struct.error) as e:
        return len(old), len(old), "%s: %s" % (path, e)
    if len(new) > len(old) * (1 - MIN_SAVE):
        return len(old), len(old), ""
    with open(path, "wb") as f:
        f.write(new)
    return len(old), len(new), ""


def main(root):
    files = sorted(os.path.join(d, f) for d, _, fs in os.walk(root) for f in fs if f.lower().endswith(".png"))
    if not files:
        sys.exit("ไม่พบ PNG ใน %s" % root)
    a = b = 0
    bad = []
    with ProcessPoolExecutor() as ex:
        for n, (x, y, err) in enumerate(ex.map(one, files, chunksize=4), 1):
            a, b = a + x, b + y
            if err:
                bad.append(err)
                print("::warning::" + err)
            if n % 500 == 0:
                print("%d / %d" % (n, len(files)), flush=True)
    print("PNG %d ไฟล์  %.1f MB -> %.1f MB  (เล็กลง %d%%)" % (len(files), a / 1e6, b / 1e6, round(100 - b * 100 / a)))
    if len(bad) > max(5, len(files) * MAX_BAD):
        sys.exit("มีปัญหา %d ไฟล์ มากผิดปกติ" % len(bad))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
