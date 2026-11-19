"""Bake an arm mask into the original upright pilgrim GLB, without changing its mesh or textures.

Usage: python3 tools/weight-resident-sleeves.py tangseng-hy.glb output.glb
"""
import json
import heapq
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

# Below each measured armpit cut, connected sleeve hems and hands are separate
# from the skirt. Extremities can share the same X/Y coordinates (especially
# Tang's long mantle), so use edges across the welded surface to classify them.
kind = source.name.split('-')[0]
if kind == 'wukong':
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
else:
    # cut height, outside sleeve, chest core, shoulder top, upper torso height
    cut_y, outer_x, core_x, shoulder_y, neck_y = {
        'tangseng': (.40, .228, .065, .67, .725),
        'bajie':    (.48, .295, .120, .685, .744),
        'shaseng':  (.535,.275, .096, .720, .773),
    }[kind]
    lateral = np.abs(x)
    cut = y < cut_y
    seen = ~cut.copy()
    mask = np.zeros(len(x))
    for seed in np.flatnonzero(cut & (lateral > outer_x)):
        if seen[seed]:
            continue
        stack = [seed]
        seen[seed] = True
        component = []
        while stack:
            i = stack.pop()
            component.append(i)
            for nxt in neighbors[i]:
                if not seen[nxt]:
                    seen[nxt] = True
                    stack.append(nxt)
        if y[component].min() > .19:
            mask[component] = 1
    assert mask.sum()>300 and not mask[y<.19].any()
    free = (~cut) & (lateral > core_x) & (y < neck_y)
    exterior = free & (lateral > outer_x) & (y < shoulder_y+.028)
    mask[exterior] = 1
    free &= ~exterior
degree = np.maximum(1,np.bincount(a,minlength=len(x)))
def diffuse(field, region, iterations):
    for _ in range(iterations):
        means = np.bincount(a,weights=field[b],minlength=len(x))/degree
        field[region] = means[region]

if kind!='tangseng':
    diffuse(mask,free,400)

if kind=='tangseng':
    # Use surface distance in metres across the shoulder. In a long, fused
    # mantle the inner hem can be very close to the belt in Cartesian space.
    # Pin only the free outer sleeve, leaving cloth near the attachment to bend.
    coords_m = np.column_stack([x,y,z])
    sleeve_low = (mask==1) & cut
    body = (cut & ~sleeve_low) | (lateral<=core_x) | (y>=neck_y)
    arm = ((sleeve_low | exterior) & (lateral>outer_x+.025)) & ~body
    cost = np.linalg.norm(coords_m[a]-coords_m[b],axis=1)
    graph = [[] for _ in x]
    for u,v,length in zip(a,b,cost):
        graph[u].append((v,length))
    def distance(seed):
        dist = np.where(seed,0.,np.inf)
        queue = [(0.,i) for i in np.flatnonzero(seed)]
        while queue:
            value,i = heapq.heappop(queue)
            if value!=dist[i]:
                continue
            for j,length in graph[i]:
                d = value+length
                if d<dist[j]:
                    dist[j]=d
                    heapq.heappush(queue,(d,j))
        return dist
    d_body,d_arm=distance(body),distance(arm)
    mask=np.divide(d_body,d_body+d_arm,out=np.zeros(len(x)),where=np.isfinite(d_arm))
    mask=mask*mask*(3-2*mask)

# The quantized position occupies bytes 0..5 of an existing 20-byte vertex.
# Byte 6 is aligned for UNSIGNED_BYTE and unused by POSITION, NORMAL and UV.
view = asset['bufferViews'][pos['bufferView']]
assert view['byteStride']==20 and {asset['accessors'][i].get('byteOffset',0) for i in attrs.values()}=={0,8,16}
values = np.ndarray((len(remap),),dtype='u1',buffer=data,offset=view['byteOffset']+6,strides=(20,))
values[:] = np.rint(255*mask[remap]).astype('u1')
asset['accessors'].append({'bufferView':pos['bufferView'],'byteOffset':6,'componentType':5121,
                           'normalized':True,'type':'SCALAR','count':len(values)})
attrs['_SLEEVE'] = len(asset['accessors'])-1
if kind!='wukong':
    wrist_x, wrist_y = {'tangseng':(.356,.552),'bajie':(.452,.623),'shaseng':(.439,.645)}[kind]
    # Anchor the free fingers to the palm and the underside of the bell cuff to
    # cloth. Diffuse only across the narrow connected wrist opening.
    axial = lateral-wrist_x
    fingers = (axial>.024) & (y>wrist_y-.065) & (y<wrist_y+.15)
    opening = (axial>-.056) & (y>wrist_y-.101) & (y<wrist_y+.16) & ~fingers
    palm = fingers.astype(float)
    diffuse(palm,opening,220)
    values = np.ndarray((len(remap),),dtype='u1',buffer=data,offset=view['byteOffset']+7,strides=(20,))
    values[:] = np.rint(255*palm[remap]).astype('u1')
    asset['accessors'].append(dict(asset['accessors'][-1],byteOffset=7))
    attrs['_PALM'] = len(asset['accessors'])-1
header = json.dumps(asset,separators=(',',':')).encode()
header += b' '*(-len(header)%4)
target.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(data),len(header),b'JSON')+
                   header+struct.pack('<I4s',len(data),b'BIN\0')+data)
