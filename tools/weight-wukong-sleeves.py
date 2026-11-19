"""Bake an arm mask into the original upright Wukong GLB, without changing its mesh or textures.

Usage: python3 tools/weight-wukong-sleeves.py original.glb output.glb
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np

source, target = map(Path, sys.argv[1:])
raw = source.read_bytes()
size = struct.unpack_from('<I', raw, 12)[0]
asset = json.loads(raw[20:20+size])
data = bytearray(raw[28+size:])
mesh = asset['meshes'][0]['primitives'][0]
attrs = mesh['attributes']
assert '_SLEEVE' not in attrs
pos = asset['accessors'][attrs['POSITION']]
view = asset['bufferViews'][pos['bufferView']]
coords = np.ndarray((pos['count'],3),'<i2',data,offset=view['byteOffset']+pos.get('byteOffset',0),
                    strides=(view['byteStride'],2))
# Weld UV seams for connectivity only. The textured vertices stay in their original order.
points, remap = np.unique(coords, axis=0, return_inverse=True)
remap = remap.ravel()
node = asset['nodes'][0]
assert np.allclose(node['rotation'], [.70710678,0,0,.70710678])
x,y,z = (points[:,[0,2,1]]*[1.,-1.,1.]/32767*node['scale']+node['translation']).T
idx = asset['accessors'][mesh['indices']]
view = asset['bufferViews'][idx['bufferView']]
faces = remap[np.frombuffer(data,'<u2',idx['count'],view['byteOffset']+idx.get('byteOffset',0))].reshape(-1,3)
edges = np.unique(np.sort(np.concatenate([faces[:,[0,1]],faces[:,[1,2]],faces[:,[2,0]]]),axis=1),axis=0)
a,b = np.concatenate([edges,edges[:,::-1]]).T
neighbors = [[] for _ in x]
for start,end in zip(a,b):
    neighbors[start].append(end)

# At this horizontal cut both forearms are disconnected from the belt and tail.
# Flood from the hands along triangles, including the curled fingers and the inside of each cuff.
cut = y < .445
mask = np.zeros(len(x))
for side in [-1,1]:
    hand = np.flatnonzero(cut & (side*x>.20) & (y>.35) & (z>0))[0]
    stack = [hand]
    mask[hand] = 1
    while stack:
        for nxt in neighbors[stack.pop()]:
            if cut[nxt] and mask[nxt]==0:
                mask[nxt] = 1
                stack.append(nxt)
assert mask.sum()>1500 and not mask[(y<.28)|(z<-.08)].any()

# Smooth the attachment through the upper sleeves; fix the trunk, scarf and shoulder seams.
upper = (~cut) & (y<.595) & (np.abs(x)>.066)
outer = upper & (np.abs(x)>.16-(y-.445)*.24) & (y<.562)
mask[outer] = 1
free = upper & ~outer
degree = np.bincount(a,minlength=len(x))
for _ in range(400):
    means = np.bincount(a,weights=mask[b],minlength=len(x))/np.maximum(1,degree)
    mask[free] = means[free]

# The quantized position occupies bytes 0..5 of an existing 20-byte vertex.
# Byte 6 is aligned for UNSIGNED_BYTE and unused by POSITION, NORMAL and UV.
view = asset['bufferViews'][pos['bufferView']]
assert view['byteStride']==20 and {asset['accessors'][i].get('byteOffset',0) for i in attrs.values()}=={0,8,16}
values = np.ndarray((len(remap),),dtype='u1',buffer=data,offset=view['byteOffset']+6,strides=(20,))
values[:] = np.rint(255*mask[remap]).astype('u1')
asset['accessors'].append({'bufferView':pos['bufferView'],'byteOffset':6,'componentType':5121,
                           'normalized':True,'type':'SCALAR','count':len(values)})
attrs['_SLEEVE'] = len(asset['accessors'])-1
header = json.dumps(asset,separators=(',',':')).encode()
header += b' '*(-len(header)%4)
target.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(data),len(header),b'JSON')+
                   header+struct.pack('<I4s',len(data),b'BIN\0')+data)
