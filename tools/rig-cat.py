"""Bind the upright kitten to its gait rig while preserving its quantized mesh and WebP textures.

Usage: python3 tools/rig-cat.py original-cat.glb rigged-cat.glb
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np


def smooth(lo, hi, value):
    t = np.clip((value - lo) / (hi - lo), 0, 1)
    return t*t*(3-2*t)


source, target = map(Path, sys.argv[1:])
raw = source.read_bytes()
size = struct.unpack_from('<I', raw, 12)[0]
asset = json.loads(raw[20:20+size])
data = bytearray(raw[28+size:])
nodes = asset['nodes']
assert len(nodes) == 1 and 'skins' not in asset, 'expected the original upright kitten'
original = nodes[0]
primitive = asset['meshes'][0]['primitives'][0]
a = asset['accessors'][primitive['attributes']['POSITION']]
view = asset['bufferViews'][a['bufferView']]
assert a['componentType'] == 5122 and a['normalized']
pos = np.ndarray((a['count'], 3), '<i2', data,
                 offset=view['byteOffset'] + a.get('byteOffset', 0),
                 strides=(view.get('byteStride', 6), 2))
# Original mesh is quantized, with its export transform rotating +90 degrees about X.
assert np.allclose(original['rotation'], [.70710678, 0, 0, .70710678])
bind = np.eye(4)
bind[:3,:3] = np.array([[1,0,0],[0,0,-1],[0,1,0]]) @ np.diag(original['scale'])
bind[:3,3] = original['translation']
x,y,z = (pos.astype(float)/32767 @ bind[:3,:3].T + bind[:3,3]).T

joints, points, inverse = [], {}, []
weights = []
def joint(name, point, parent=None):
    p = np.array(point, dtype=float)
    node = {'name':name, 'translation':(p-points[parent] if parent is not None else p).tolist()}
    if parent is not None:
        nodes[joints[parent]].setdefault('children', []).append(len(nodes))
    idx = len(joints)
    joints.append(len(nodes))
    nodes.append(node)
    points[idx] = p
    ibm = bind.copy()
    ibm[:3,3] -= p
    inverse.append(ibm.T)
    weights.append(np.zeros(len(x)))
    return idx

body = joint('CatBody', [0,.31,-.07])
head = joint('CatHead', [0,.40,.135], body)
head_mask = smooth(.31,.49,y)*smooth(-.025,.065,z)
weights[head] = head_mask.copy()
for side, sign in [('L',1),('R',-1)]:
    ear = joint('Ear'+side,[sign*.147,.667,.178],head)
    weights[ear] = head_mask*smooth(.685,.765,y)*smooth(.075,.14,sign*x)
    weights[head] -= weights[ear]

tail = joint('TailBase', [-.025,.392,-.345], body)
mid = joint('TailMiddle', [-.014,.478,-.491], tail)
tip = joint('TailTip', [-.036,.605,-.522], mid)
tail_mask = smooth(.333,.415,-z)*smooth(.30,.39,y)
middle = smooth(.425,.516,y)
end = smooth(.553,.66,y)
weights[tail], weights[mid], weights[tip] = tail_mask*(1-middle), tail_mask*middle*(1-end), tail_mask*middle*end

for front in [True,False]:
    for sign,side in [(1,'L'),(-1,'R')]:
        label = ('Front' if front else 'Hind')+side
        ankle_z = (.141 if sign==1 else .238) if front else -.33
        hip_z = (.10 if sign==1 else .162) if front else -.267
        hip = joint(label+'Hip',[sign*.128,.301,hip_z],body)
        ankle = joint(label+'Paw',[sign*.142,.079,ankle_z],hip)
        region = smooth(-.115,-.025,z)
        if not front:
            region = 1-region
        lateral = smooth(-.028,.028,x)
        limb = region*(lateral if sign==1 else 1-lateral)*(1-smooth(.141,.315,y))
        # Leave the belly between the front and hind legs on the body.
        limb *= (1-smooth(.09,.155,y)*(1-smooth(.06,.16,abs(z+.07))))
        foot = 1-smooth(.072,.165,y)
        weights[hip],weights[ankle] = limb*(1-foot),limb*foot

weights[body] = np.maximum(0,1-np.sum(weights,axis=0))
w = np.array(weights).T
ids = np.argsort(-w,axis=1)[:,:4]
w = np.take_along_axis(w,ids,axis=1)
w = np.rint(255*w/w.sum(axis=1,keepdims=True)).astype(int)
w[:,0] += 255-w.sum(axis=1)
assert np.all(w>=0) and np.all(w<=255)

def accessor(values, kind, component, normalized=False, vertex=False):
    data.extend(bytes((-len(data))%4))
    blob = values.tobytes()
    view = {'buffer':0, 'byteOffset':len(data), 'byteLength':len(blob)}
    if vertex:
        view['target'] = 34962
    asset['bufferViews'].append(view)
    data.extend(blob)
    a = {'bufferView':len(asset['bufferViews'])-1, 'count':len(values), 'type':kind, 'componentType':component}
    if normalized:
        a['normalized'] = True
    asset['accessors'].append(a)
    return len(asset['accessors'])-1

attributes = primitive['attributes']
attributes['JOINTS_0'] = accessor(ids.astype('u1'),'VEC4',5121,vertex=True)
attributes['WEIGHTS_0'] = accessor(w.astype('u1'),'VEC4',5121,True,True)
asset['skins'] = [{'joints':joints,'skeleton':joints[body],'inverseBindMatrices':accessor(np.array(inverse,dtype='<f4'),'MAT4',5126)}]
nodes[0] = {'mesh':0,'skin':0,'name':'Kitten'}
asset['scenes'][0]['nodes'] = [0,joints[body]]
asset['buffers'][0]['byteLength'] = len(data)
header = json.dumps(asset,separators=(',',':')).encode()
header += b' '*((-len(header))%4)
data.extend(bytes((-len(data))%4))
target.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(data),len(header),b'JSON')
                   + header + struct.pack('<I4s',len(data),b'BIN\0') + data)
