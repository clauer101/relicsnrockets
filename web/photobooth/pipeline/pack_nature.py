"""Packs the nature props used by the photo booth world into small, self-contained GLB files (assets/nature/).

Sources (both CC0):
  * Quaternius "Stylized Nature MegaKit" (glTF folder): .gltf + .bin + big PNG textures -> one GLB each, textures resized
    to 512 px, normal maps dropped.
  * Kenney "Nature Kit" (GLB format): copied as they are.

Usage (needs Pillow):
    py -3 pack_nature.py --quaternius <MegaKit>/glTF --kenney "<NatureKit>/Models/GLTF format"
"""
import argparse
import io
import json
import shutil
import struct
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parent.parent / "assets" / "nature"
QUATERNIUS = ["CommonTree_1", "CommonTree_2", "CommonTree_3", "CommonTree_4", "CommonTree_5",
              "Pine_1", "Pine_2", "Pine_3", "Pine_4", "Pine_5",
              "Bush_Common", "Bush_Common_Flowers", "Flower_3_Group", "Flower_4_Group", "Clover_1",
              "Grass_Common_Tall", "Grass_Wispy_Tall"]
KENNEY = ["crops_wheatStageB", "crops_cornStageC"]
MAX_TEX = 512


def encode_texture(path):
    img = Image.open(path)
    img.thumbnail((MAX_TEX, MAX_TEX), Image.LANCZOS)
    buf = io.BytesIO()
    has_alpha = img.mode in ("RGBA", "LA") and img.getchannel("A").getextrema()[0] < 250
    if has_alpha:
        img.convert("RGBA").save(buf, "PNG", optimize=True)
        return buf.getvalue(), "image/png"
    img.convert("RGB").save(buf, "JPEG", quality=85, optimize=True)
    return buf.getvalue(), "image/jpeg"


def pad4(b, fill=b"\0"):
    return b + fill * (-len(b) % 4)


def pack(gltf_path, out_path):
    src = json.loads(gltf_path.read_text(encoding="utf-8"))
    binary = (gltf_path.parent / src["buffers"][0]["uri"]).read_bytes()

    # keep only the textures that are actually shown (no normal maps)
    used_tex = []
    for m in src.get("materials", []):
        m.pop("normalTexture", None)
        pbr = m.get("pbrMetallicRoughness", {})
        for slot in (pbr.get("baseColorTexture"), pbr.get("metallicRoughnessTexture"), m.get("emissiveTexture"), m.get("occlusionTexture")):
            if slot is not None and slot["index"] not in used_tex:
                used_tex.append(slot["index"])
    tex_map = {old: new for new, old in enumerate(used_tex)}
    used_img = []
    for t in used_tex:
        i = src["textures"][t]["source"]
        if i not in used_img:
            used_img.append(i)
    img_map = {old: new for new, old in enumerate(used_img)}

    for m in src.get("materials", []):
        pbr = m.get("pbrMetallicRoughness", {})
        for slot in (pbr.get("baseColorTexture"), pbr.get("metallicRoughnessTexture"), m.get("emissiveTexture"), m.get("occlusionTexture")):
            if slot is not None:
                slot["index"] = tex_map[slot["index"]]
    textures = []
    for t in used_tex:
        tx = dict(src["textures"][t])
        tx["source"] = img_map[tx["source"]]
        textures.append(tx)

    blob = bytearray(binary)
    views = src.get("bufferViews", [])
    images = []
    for i in used_img:
        data, mime = encode_texture(gltf_path.parent / src["images"][i]["uri"])
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data)})
        images.append({"bufferView": len(views) - 1, "mimeType": mime})
        blob += data
    while len(blob) % 4:
        blob.append(0)

    src["bufferViews"] = views
    src["buffers"] = [{"byteLength": len(blob)}]
    if textures:
        src["textures"], src["images"] = textures, images
    else:
        src.pop("textures", None)
        src.pop("images", None)
    js = pad4(json.dumps(src, separators=(",", ":")).encode("utf-8"), b" ")
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(out_path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, total))
        f.write(struct.pack("<I4s", len(js), b"JSON") + js)
        f.write(struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quaternius", required=True, type=Path)
    ap.add_argument("--kenney", required=True, type=Path)
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    for name in QUATERNIUS:
        pack(a.quaternius / f"{name}.gltf", OUT / f"{name}.glb")
    for name in KENNEY:
        shutil.copy(a.kenney / f"{name}.glb", OUT / f"{name}.glb")
    total = sum(p.stat().st_size for p in OUT.glob("*.glb"))
    print(f"packed {len(QUATERNIUS) + len(KENNEY)} models, {total / 1024:.0f} KB")


if __name__ == "__main__":
    main()
