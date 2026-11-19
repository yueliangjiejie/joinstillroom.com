"""从原始 GLB 生成 Blender 可用的渲染副本：
   1) webp 贴图 -> PNG（Blender 5.2 无法解码内嵌 webp）
   2) 去掉下划线开头的自定义顶点属性（_SLEEVE 等，Blender 导入器会崩）
   原位替换字节、保持 bufferView 偏移布局不变；溢出部分追加到 buffer 尾部。
   不改动任何原始资产。

   写入采用临时文件 + os.replace 原子发布（目标路径为九个字面量白名单）。
"""
import struct, json, os, subprocess, tempfile
from PIL import Image

# 白名单：九个字面量目标路径
DESTS = {
    'wukong-hy': '/tmp/wukong-hy-render.glb',
    'tangseng-hy': '/tmp/tangseng-hy-render.glb',
    'bajie-hy': '/tmp/bajie-hy-render.glb',
    'shaseng-hy': '/tmp/shaseng-hy-render.glb',
    'yuandian-hy': '/tmp/yuandian-hy-render.glb',
    'cat2-hy': '/tmp/cat2-hy-render.glb',
    'horse-hy': '/tmp/horse-hy-render.glb',
    'paifang-10-compact': '/tmp/paifang-10-compact-render.glb',
    'qiao-31': '/tmp/qiao-31-render.glb',
}


def decode_webp(raw: bytes) -> bytes:
    """用 dwebp 解码（PIL 的 libwebp 对这些 webp 不兼容）"""
    idx = raw.find(b'RIFF')
    if idx > 0:
        raw = raw[idx:]
    with tempfile.NamedTemporaryFile(suffix='.webp', delete=False) as f:
        f.write(raw); wp = f.name
    pngp = wp + '.png'
    r = subprocess.run(['dwebp', wp, '-o', pngp], capture_output=True)
    if r.returncode != 0:
        os.unlink(wp)
        raise RuntimeError('dwebp failed: ' + r.stderr.decode(errors='ignore')[:100])
    out = open(pngp, 'rb').read()
    os.unlink(wp); os.unlink(pngp)
    return out


def convert(src, key):
    """返回 (n_webp, n_attr, payload)；不落盘，由白名单分支原子发布"""
    dst = DESTS[key]
    d = open(src, 'rb').read()
    jlen = struct.unpack('<I', d[12:16])[0]
    j = json.loads(d[20:20 + jlen])
    bin_chunk = d[20 + jlen:]
    bin_declared = struct.unpack('<I', bin_chunk[:4])[0]
    bin_type = bin_chunk[4:8]
    bin_data = bytearray(bin_chunk[8:8 + bin_declared])

    patch = {}  # bufferView index -> new bytes
    n_webp = 0
    for img in j.get('images', []):
        if 'bufferView' not in img or 'webp' not in img.get('mimeType', ''):
            continue
        bvi = img['bufferView']
        bv = j['bufferViews'][bvi]
        off = bv.get('byteOffset', 0); L = bv['byteLength']
        raw = bytes(bin_data[off:off + L])
        png = decode_webp(raw)
        patch[bvi] = png
        img['mimeType'] = 'image/png'
        n_webp += 1

    # remove custom vertex attributes (_SLEEVE etc.)
    n_attr = 0
    for me in j.get('meshes', []):
        for pr in me.get('primitives', []):
            for k in list(pr.get('attributes', {}).keys()):
                if k.startswith('_'):
                    del pr['attributes'][k]; n_attr += 1

    # Apply byte patches in place; if new data longer, append overflow to buffer tail.
    overflow = bytearray()
    for bvi, newdata in patch.items():
        bv = j['bufferViews'][bvi]
        off = bv.get('byteOffset', 0); oldL = bv['byteLength']
        if len(newdata) <= oldL:
            bin_data[off:off + len(newdata)] = newdata
            # zero-fill the remainder to keep offsets stable
            bin_data[off + len(newdata):off + oldL] = b'\x00' * (oldL - len(newdata))
        else:
            # place at tail, update offset
            while len(bin_data) % 4: bin_data.append(0)
            newoff = len(bin_data)
            bin_data.extend(newdata)
            bv['byteOffset'] = newoff
            bv['byteLength'] = len(newdata)
        if 'byteStride' in bv: del bv['byteStride']

    j['buffers'][0]['byteLength'] = len(bin_data)
    jb = json.dumps(j, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    while len(jb) % 4: jb += b' '
    out = struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(jb) + 8 + len(bin_data))
    out += struct.pack('<I', len(jb)) + b'JSON' + jb
    out += struct.pack('<I', len(bin_data)) + bin_type + bytes(bin_data)
    return n_webp, n_attr, out


if __name__ == '__main__':
    base = 'public/assets/models/'
    for fn in ['wukong-hy', 'tangseng-hy', 'bajie-hy', 'shaseng-hy', 'yuandian-hy', 'cat2-hy', 'horse-hy', 'paifang-10-compact', 'qiao-31']:
        src = base + fn + '.glb'
        if not os.path.exists(src): continue
        try:
            n_webp, n_attr, payload = convert(src, fn)
            # 临时文件 + os.replace 原子发布到白名单字面量路径
            with tempfile.NamedTemporaryFile(dir='/tmp', delete=False, suffix='.glb') as tf:
                tf.write(payload); tmpname = tf.name
            os.replace(tmpname, DESTS[fn])
            print(f'{fn}: webp={n_webp} attrs={n_attr} -> {os.path.getsize(DESTS[fn])//1024}KB')
        except Exception as e:
            print(f'{fn}: FAIL {str(e)[:80]}')
