"""Offscreen, 3D studio renderer. All moving bodies come from MuJoCo transforms."""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path

import moderngl as gl
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "tiny"
BG = (246, 248, 250)
BLACK = (26, 30, 39)
METAL = (215, 221, 229)
BLUE = (13, 112, 182)
RED = (232, 66, 32)
DARK = (47, 55, 66)
WHITE = (230, 233, 238)


def unit(x):
    return np.array(x, dtype=float) / np.linalg.norm(x)


def transform(x=(0, 0, 0), r=np.eye(3)):
    a = np.eye(4)
    a[:3, :3] = np.asarray(r).reshape(3, 3)
    a[:3, 3] = x
    return a


def basis(axis):
    z = unit(axis)
    a = [0, 0, 1] if abs(z[2]) < 0.95 else [1, 0, 0]
    x = unit(np.cross(a, z))
    return np.column_stack((x, np.cross(z, x), z))


def grid(p, normals):
    n, m = p.shape[:2]
    start = np.arange(n * m).reshape(n, m)[:-1, :-1].reshape(-1)
    faces = start[:, None] + [0, 1, m, m, 1, m + 1]
    return np.c_[p.reshape(-1, 3), normals.reshape(-1, 3)], faces.ravel()


def ball(center, rad, res=40):
    y, x = np.meshgrid(
        np.linspace(-np.pi / 2, np.pi / 2, res // 2 + 1),
        np.linspace(0, 2 * np.pi, res + 1),
        indexing="ij",
    )
    n = np.stack([np.cos(y) * np.cos(x), np.cos(y) * np.sin(x), np.sin(y)], -1)
    return grid(n * rad + center, n)


def ellipsoid(center, radii, res=40):
    v, i = ball((0, 0, 0), 1, res)
    v[:, :3] = v[:, :3] * radii + center
    v[:, 3:] /= radii
    v[:, 3:] /= np.linalg.norm(v[:, 3:], axis=1)[:, None]
    return v, i


def tube(p, q, rad, res=12, tip=None, close=True):
    p, q = np.asarray(p), np.asarray(q)
    axis = q - p
    r = basis(axis)
    a = np.linspace(0, 2 * np.pi, res + 1)
    circle = np.cos(a)[:, None] * r[:, 0] + np.sin(a)[:, None] * r[:, 1]
    tip = rad if tip is None else tip
    x, y = p + rad * circle, q + tip * circle
    n = circle + (rad - tip) * r[:, 2] / np.linalg.norm(axis)
    if close:
        z = np.broadcast_to(r[:, 2], circle.shape)
        return grid(
            np.array([np.broadcast_to(p, x.shape), x, x, y, y, np.broadcast_to(q, y.shape)]),
            np.array([-z, -z, n, n, z, z]),
        )
    return grid(np.array([x, y]), np.array([n, n]))


def box(center, half, rotation=np.eye(3)):
    vertices, triangles = [], []
    for i in range(3):
        for sign in (1, -1):
            v = np.zeros(3)
            v[i] = sign
            x, y, z = basis(v).T
            j = len(vertices)
            for corner in [z - x - y, z + x - y, z + x + y, z - x + y]:
                vertices.append(np.r_[rotation @ (corner * half) + center, rotation @ z])
            triangles.extend([j, j + 1, j + 2, j + 2, j + 3, j])
    return np.array(vertices), np.array(triangles)


def combine(shapes):
    vs, ix, n = [], [], 0
    for v, i in shapes:
        vs.append(v)
        ix.append(i + n)
        n += len(v)
    return np.concatenate(vs), np.concatenate(ix)


def pipe(points, r, res=10):
    # Weld adjacent circles of a planar loop. Separate cylinders leave
    # triangular gaps on the outside of the bend in a close view.
    if len(points) > 2 and np.ptp(points[:, 2]) < 1e-8:
        tangent = np.gradient(points, axis=0)
        if np.linalg.norm(points[0] - points[-1]) < 1e-8:
            tangent[0] = tangent[-1] = points[1] - points[-2]
        outward = np.cross(tangent, [0.0, 0.0, 1.0])
        outward /= np.linalg.norm(outward, axis=1)[:, None]
        angle = np.linspace(0, 2 * np.pi, res + 1)
        n = outward[:, None, :] * np.cos(angle)[None, :, None]
        n[:, :, 2] = np.sin(angle)
        return grid(points[:, None, :] + r * n, n)
    return combine(
        tube(p, q, r, res, close=False)
        for p, q in zip(points, points[1:])
        if np.linalg.norm(np.subtract(p, q)) > 1e-8
    )


def circle(p, rx, ry, count=65, rotation=np.eye(3)):
    t = np.linspace(0, np.pi * 2, count)
    return np.c_[rx * np.cos(t), ry * np.sin(t), np.zeros(len(t))] @ rotation.T + p


def rubber_glove(vertices, triangles):
    """Separate the two pieces at their actual seam, including planar end caps."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    # The asset duplicates normals at hard edges. Connect by position instead.
    xyz, index = np.unique(vertices[:, :3], axis=0, return_inverse=True)
    ids = index[triangles]
    edges = ids.ravel(), ids[:, [1, 2, 0]].ravel()
    graph = coo_matrix((np.ones(ids.size, dtype=bool), edges), shape=(len(xyz),) * 2)
    count, region = connected_components(graph, directed=False)
    assert count == 2
    return region[ids[:, 0]] == region[xyz[:, 0].argmax()]


@dataclass
class Camera:
    center: tuple
    height: float
    az: float = -70
    el: float = 9
    lens: float = 0.12

    def matrix(self, width, height):
        a, b = np.radians([self.az, self.el])
        front = np.array([np.cos(a) * np.cos(b), np.sin(a) * np.cos(b), np.sin(b)])
        right = np.array([-np.sin(a), np.cos(a), 0])
        up = np.cross(front, right)
        view = np.eye(4)
        view[:3, :3] = [right, up, front]
        view[:3, 3] = -view[:3, :3] @ self.center
        proj = np.diag([2 * height / width / self.height, 2 / self.height, -0.025, 1])
        proj[3, 2] = -self.lens / self.height
        return proj @ view, front

    def project(self, pts, size):
        m, _ = self.matrix(*size)
        pts = np.atleast_2d(pts)
        u = np.c_[pts, np.ones(len(pts))] @ m.T
        return (0.5 + u[:, :2] / u[:, 3:] * [0.5, -0.5]) * size


class Scene:
    def __init__(self):
        self.nodes = ["world"]
        self.parts = []
        self.spheres = []
        self.blobs = []
        self.lighting = None
        self.table_height = 0.0
        self.moving = None
        self.transparent = 0

    def add(self, name, shape, color, mat=0):
        # Paint 0 is satin, 1 silver, 2 graphite, 3 basketball, 4 outline, 5 football.
        if name not in self.nodes:
            self.nodes.append(name)
        v, i = shape
        if mat == 11:
            # The backboard is a single transparent sheet, drawn last.
            self.transparent += len(i)
        elif self.transparent:
            raise ValueError("Append transparent surfaces after all opaque geometry")
        self.parts.append((self.nodes.index(name), v, i, np.asarray(color) / 255, mat))

    def ambient(self, name, pos, radius):
        self.spheres.append((self.nodes.index(name), np.r_[pos, 1], radius))

    def shadow(self, name, pos, size, power):
        self.blobs.append((self.nodes.index(name), np.r_[pos, 1], size, power))

    def g1(self, racket=False, two_hands=False):
        source = ROOT / "public/embodiments/g1.glb"
        file = CACHE / "g1.bin"
        if not file.exists() or file.stat().st_mtime < source.stat().st_mtime:
            CACHE.mkdir(parents=True, exist_ok=True)
            subprocess.run(
                ["node", str(Path(__file__).with_name("mesh.mjs")), str(source), str(file)], check=True
            )
        with file.open("rb") as f:
            for item in json.loads(f.readline()):
                name = item["body"]
                v = np.fromfile(f, "<f4", item["vertices"] * 6).reshape(-1, 6)
                i = np.fromfile(f, "<u4", item["indices"])
                silver = item["paint"] == "metal"
                if name.endswith("wrist_yaw_link"):
                    # Distinguish the G1's rubber mitt from the aluminum wrist.
                    triangles = i.reshape(-1, 3)
                    glove = rubber_glove(v, triangles)
                    if not (two_hands or (racket and name.startswith("right_"))):
                        self.add(name, (v, triangles[glove].ravel()), (51, 54, 60), 2)
                    i = triangles[~glove].ravel()
                self.add(name, (v, i), METAL if silver else BLACK, 1 if silver else 2)
                # Local sphere lobes supply broad ambient occlusion independent of camera.
                a = v[:, :3]
                c = (a.min(0) + a.max(0)) / 2
                radii = np.ptp(a, axis=0) * 0.5
                radius = float(np.prod(radii) ** (1 / 3))
                if radius > 0.023:
                    self.ambient(name, c, radius * 0.81)
                    self.shadow(name, c, radius * 1.2, 0.115)
                if name.endswith("ankle_roll_link"):
                    for x in [-0.032, 0.037, 0.105]:
                        self.shadow(name, (x, 0, -0.027), 0.052, 0.37)

        # The G1 export has an open sensor bezel. The simulator fits the same
        # lens and two optical housings in src/arena/humanoid/gym.ts:addVisor.
        torso = "torso_link"
        self.add(torso, ellipsoid((0.009, 0, 0.401), (0.057, 0.053, 0.068), 72), (11, 21, 38), 6)
        for y in [-0.019, 0.019]:
            self.add(torso, tube((0.058, y, 0.396), (0.063, y, 0.396), 0.007, 24), (51, 57, 67), 2)
            self.add(torso, ellipsoid((0.063, y, 0.396), (0.003, 0.0053, 0.0053), 24), (21, 55, 78), 6)
        self.add(torso, tube((0.002, 0, 0.315), (0.002, 0, 0.372), 0.028, 32), BLACK, 2)
        self.add("waist_roll_link", tube((0, 0, -0.024), (0, 0, 0.028), 0.035, 32), BLACK, 2)
        self.add("pelvis", tube((0, 0, -0.032), (0, 0, 0.047), 0.048, 32), BLACK, 2)

    def arrays(self):
        vs, ix, n = [], [], 0
        for node, v, ids, rgb, mat in self.parts:
            vs.append(np.c_[v, np.tile([node, *rgb, mat], (len(v), 1))].astype("f4"))
            ix.append((ids + n).astype("u4"))
            n += len(v)
        return np.concatenate(vs), np.concatenate(ix)


_VERT = """
#version 330
uniform mat4 proj;
uniform mat4 bones[72];
in vec3 position;
in vec3 normal;
in float link;
in vec4 style;
out vec3 N;
out vec3 P;
out vec3 L;
flat out vec4 paint;
flat out int body;
void main() {
    int i=int(link+.5);
    mat4 M=bones[i];
    vec4 p=M*vec4(position,1);
    N=mat3(M)*normal;
    P=p.xyz;
    L=position;
    paint=style;body=i;
    gl_Position=proj*p;
}
"""
# Depth is orthographic in world z. A slanted projection keeps the receiving
# ground and table surfaces in the same coordinates as the character.
_CAST = """
#version 330
uniform mat4 bones[72];
uniform vec3 lamp;
out float height;
in vec3 position;
in float link;
in vec4 style;
void main(){
    int j=int(link+.5);
    vec4 p=bones[j]*vec4(position,1);
    height=p.z;
    vec2 uv=(p.xy+p.z*vec2(-.34,.51)-lamp.xy)/lamp.z;
    gl_Position=vec4(uv*2.,-.2*p.z,1.);
    if(style.a==4.)gl_Position=vec4(2.,2.,2.,1.);
}
"""
# The floor and table lie on known planes. Separate short and long shadows,
# and prefilter each at a different width to avoid noise on white surfaces.
_CAST_FRAGMENT = """
#version 330
in float height;
uniform vec3 lamp;
uniform float tableHeight;
out vec4 color;
vec2 density(float z){
    float h=z*3.8/lamp.z;
    float a=smoothstep(.001,.018,h)/(1.+max(0.,h)*.88);
    float b=smoothstep(.012,.32,h);
    return a*vec2(1.-b,b);
}
void main(){
    color=vec4(density(height),density(height-tableHeight));
}
"""
_PENUMBRA = """
uniform sampler2D masks;
uniform float tableHeight;
uniform sampler2D depthMap;
uniform vec3 lamp;
uniform vec2 samples[32];
// A mip footprint sampled with the four taps of a bicubic B-spline.
vec4 blur(vec2 uv,float lod){
    float s=1280./exp2(lod);
    vec2 x=uv*s-.5;
    vec2 f=fract(x),a=1.-f;
    vec2 w0=a*a*a/6.;
    vec2 w1=(4.-6.*f*f+3.*f*f*f)/6.;
    vec2 w2=(4.-6.*a*a+3.*a*a*a)/6.;
    vec2 w3=f*f*f/6.;
    vec2 lo=w0+w1,hi=w2+w3;
    vec2 v=(floor(x)+.5);
    vec2 p=(v-w0/lo)/s;
    vec2 q=(v+1.+w3/hi)/s;
    return lo.y*(lo.x*textureLod(masks,p,lod)+hi.x*textureLod(masks,vec2(q.x,p.y),lod))
         + hi.y*(lo.x*textureLod(masks,vec2(p.x,q.y),lod)+hi.x*textureLod(masks,q,lod));
}
float shade(vec3 p,vec3 n){
    float scale=lamp.z/3.8;
    vec3 q=p+.0053*scale*n;
    vec2 uv=(q.xy+q.z*vec2(-.34,.51)-lamp.xy)/lamp.z;
    float border=1.-smoothstep(.42,.5,max(abs(uv.x),abs(uv.y)));
    if(border<=0.)return 0.;
    uv+=.5;
    if(p.z<.0001||abs(p.z-tableHeight)<.0015){
        vec4 nearMask=blur(uv,3.);
        vec4 farMask=blur(uv,5.);
        if(p.z<.0001)return (nearMask.r+farMask.g)*border;
        return (nearMask.b+farMask.a)*border;
    }
    float a=0.,z=0.;
    for(int j=0;j<8;j++){
        float d=(.5-texture(depthMap,uv+samples[j*4]*.012).r)*10.-q.z;
        float w=smoothstep(.009*scale,.045*scale,d);
        a+=w;
        z+=max(0.,d)*w;
    }
    float distance=z/(a+.01);
    float radius=.0018+.034*distance/(lamp.z*.16+distance);
    float s=0.;
    for(int j=0;j<32;j++){
        float d=(.5-texture(depthMap,uv+samples[j]*radius).r)*10.-q.z;
        float fade=smoothstep(.002*scale+.19*radius*lamp.z,.006*scale+.55*radius*lamp.z,d);
        s+=fade/(1.+max(d,0.)*.72/scale);
    }
    return s*border/32.;
}
"""
_FLOOR_VERTEX = """
#version 330
uniform mat4 proj;
uniform vec3 lamp;
in vec2 xy;
out vec3 pt;
void main(){
    pt=vec3(lamp.xy+xy*lamp.z*.5,0.);
    gl_Position=proj*vec4(pt,1.);
}
"""
_FLOOR_FRAGMENT = (
    """
#version 330
in vec3 pt;
out vec4 color;
"""
    + _PENUMBRA
    + """
void main(){
    color=vec4(.10,.14,.19,.25*shade(pt,vec3(0.,0.,1.)));
}
"""
)
_FRAG = (
    """
#version 330
"""
    + _PENUMBRA
    + """
uniform vec3 eye;
uniform vec4 occ[48];
uniform int count;
in vec3 N;
in vec3 P;
in vec3 L;
flat in vec4 paint;
flat in int body;
out vec4 color;
float lob(vec3 r,vec3 d,float power){
    return pow(max(dot(r,normalize(d)),0.),power);
}
// Soft, finite studio light panels in reflection space. The strip lights
// have a narrower penumbra on the visor than on brushed alloy.
float panel(vec3 ray,vec3 direction,vec2 width,float blur){
    vec3 z=normalize(direction);
    vec3 x=normalize(cross(vec3(0,0,1),z));
    vec3 y=cross(z,x);
    vec2 p=vec2(dot(ray,x),dot(ray,y))/max(.06,dot(ray,z));
    vec2 a=1.-smoothstep(width-blur,width+blur,abs(p));
    return a.x*a.y*smoothstep(0.,.17,dot(ray,z));
}
float line(float x, float w) {
    return 1.-smoothstep(w-fwidth(x)*.5,w+fwidth(x)*.5,abs(x));
}
// The leather grain is fixed to the ball. Staggered rows of bumps on
// three tangent planes avoid a texture seam at the polar axis.
float pebble(vec2 q){
    q.y*=1.1547;
    q.x+=.5*mod(floor(q.y),2.);
    vec2 cell=floor(q);
    vec2 k=fract(q)-.5;
    vec2 h=fract(vec2(.1031,.103)*cell);
    h+=dot(h,h.yx+33.33);
    k+=.156*(fract((h.xy+h.yx)*h.yx)-.5);
    float d=dot(k,k);
    return 1.-smoothstep(.012,.207,d);
}
void main() {
    vec3 n=normalize(N);
    if (dot(n,eye)<0.) n=-n;
    int kind=int(paint.a+.5);
    vec3 c=paint.rgb;
    if(kind==4) {color=vec4(c,1);return;}
    vec3 r=reflect(-eye,n);
    vec3 local=normalize(L+vec3(1e-10));
    if(kind==11){
        float slant=L.y*.68+L.z;
        float stripe=1.-smoothstep(.08,.14,abs(slant-.46));
        float fine=1.-smoothstep(.008,.022,abs(slant-.301));
        float fresnel=pow(1.-max(0.,dot(n,eye)),3.);
        float light=.76*stripe+.52*fine+.14*smoothstep(.25,.73,L.z);
        color=vec4(mix(c,vec3(1.),light),.164+.11*fresnel+.12*stripe);
        return;
    }
    if(kind==3) {
        vec3 p=normalize(L);
        float e=min(abs(p.y),abs(p.z));
        float y=abs(p.x)-.46-.22*(p.z*p.z-p.y*p.y);
        float l=max(line(e,.021),line(y,.022));
        vec3 q=L*420.;
        vec3 w=p*p; w*=w; w/=dot(w,vec3(1.));
        float bump=dot(w,vec3(pebble(q.zy),pebble(q.xz),pebble(q.xy)));
        float fade=1.-smoothstep(.34,1.02,length(fwidth(q)));
        float seam=min(e,abs(y));
        float valley=1.-smoothstep(.013,.041,seam);
        float rim=1.-smoothstep(.0,.012,abs(seam-.042));
        c*=1.+.117*(bump-.35)*fade-.29*valley+.05*rim;
        c=mix(c,vec3(.111,.076,.056),l*.98);
        float raised=fade*bump*(1.-l);
        vec3 dx=dFdx(P),dy=dFdy(P);
        vec3 px=cross(dy,n),py=cross(n,dx);
        float det=dot(dx,px);
        vec3 gradient=px*dFdx(raised)+py*dFdy(raised);
        n=normalize(n-.000116*gradient*sign(det)/max(1e-12,abs(det)));
        r=reflect(-eye,n);
    }
    if(kind==5) {
        // Truncated icosahedron panels. The nearest two icosahedral
        // vertices determine both pentagon boundaries and panel stitching.
        vec3 p=normalize(L);
        vec3 a=abs(p);
        vec3 u=(a.xyz+1.618034*a.yzx)/1.902113;
        vec3 v=abs(a.xyz-1.618034*a.yzx)/1.902113;
        float m=max(max(u.x,u.y),u.z)/.81573786;
        vec3 q=(a.xyz*1.618034+a.yzx*.618034)*.57735027;
        vec3 t=abs(a.xyz*1.618034-a.yzx*.618034)*.57735027;
        float w=(a.x+a.y+a.z)*.57735027;
        float h=max(max(q.x,q.y),q.z);
        float b=max(max(min(q.x,q.y),min(q.y,q.z)),min(q.z,q.x));
        b=max(b,max(max(t.x,t.y),t.z));
        float first=max(w,h);
        float second=max(b,min(w,h));
        float e=m-first/.79465447;
        float black=smoothstep(-fwidth(e),fwidth(e),e);
        c=mix(c,vec3(.083,.116,.158),black);
        c*=1.-.57*max(line(e,.005),line(first-second,.0045)*(1.-black));
    }
    if(kind==7) {
        // Six curved, stitched tricolour sections.
        vec3 a=abs(local);
        vec3 p=a.x>=max(a.y,a.z)?local.yzx:(a.y>=a.z?local.zxy:local);
        float s=sign(p.z);
        vec2 d=p.xy/abs(p.z);
        float v=s*d.x+.23*d.y*d.y-.09;
        float seam=max(line(abs(v)-.357,.013),line(1.-max(abs(d.x),abs(d.y)),.019));
        if(v>.357)c=vec3(.966,.978,1.);
        if(v<-.357)c=vec3(.048,.233,.56);
        c*=1.-.31*seam;
    }
    if(kind==10) {
        // Maple grain follows the bat length, including the taper.
        float a=atan(L.x, L.y);
        float vein=sin(19.*L.z+6.*L.x)+.5*sin(11.*L.z+1.7);
        float grain=sin(39.*a+vein)+.4*cos(83.*a+2.*vein);
        c*=1.+.046*grain*(1.-smoothstep(.001,.004,length(fwidth(L))));
    }
    if(kind==8){
        float stripe=line(local.z,.014);
        c*=1.-.24*stripe;
        c*=.994+.01*cos(390.*local.x)*cos(310.*local.y);
    }

    vec3 key=normalize(vec3(.42,-.72,.91));
    vec3 fill=normalize(vec3(-.75,-.4,.38));
    vec3 back=normalize(vec3(.13,.88,.85));
    float d=dot(n,key);
    float light=.54+.19*n.z+.26*max(0.,d)+.15*max(0.,dot(n,fill))+.14*max(0.,dot(n,back));
    float obscurity=0.;
    for (int j=0;j<48;j++){
        if(j>=count)break;
        vec3 delta=occ[j].xyz-P;
        float r2=occ[j].w*occ[j].w;
        float d2=dot(delta,delta)+.00005;
        float a=clamp((dot(n,delta)+.08*occ[j].w)*inversesqrt(d2),0.,1.);
        obscurity+=a*min(1.,r2/d2)*smoothstep(0.,.08,.085-d2);
    }
    float ao=exp(-.69*obscurity)*(1.-.18*exp(-max(0.,P.z)*15.));
    float facing=max(0.,dot(n,eye));
    float edge=pow(1.-facing,3.4);
    float highlights=.40*lob(r,key,18.)+.21*lob(r,fill,24.)+.55*lob(r,back,20.)
        +.11*lob(r,vec3(.01,.01,1),8.);
    vec3 rgb;
    if(kind==1||kind==2||kind==6) {
        bool shell=kind==1;
        bool glass=kind==6;
        float softness=glass?.045:shell?.126:.095;
        float a=panel(r,vec3(.7,-.82,1.1),vec2(.74,.21),softness);
        float b=panel(r,vec3(-.8,-.68,.36),vec2(.24,1.18),softness);
        float c1=panel(r,vec3(.42,.81,.61),vec2(.23,1.1),softness);
        float c2=panel(r,vec3(.96,.1,.23),vec2(.083,1.15),.74*softness);
        float d1=panel(r,vec3(-.8,.44,-.14),vec2(.52,.074),softness);
        float d2=panel(r,vec3(.05,-.81,.09),vec2(.11,.49),softness);
        float shadow=panel(r,vec3(-.3,.7,-.35),vec2(.73,.33),.19);
        float ground=smoothstep(.1,.8,-r.z);
        float sky=smoothstep(-.1,.92,r.z);
        vec3 lamps=vec3(1.,.994,.98)*(a*.76+c2*.48)
                  +vec3(.85,.93,1.)*(b*.72+c1*1.02+d1*.48+d2*.32);

        float diffuse=shell?(.42+.14*n.z+.35*max(d,0.)+.16*max(0.,dot(n,fill))+.14*max(0.,dot(n,back))):light;
        rgb=c*diffuse*vec3(.995,1.,1.008);
        if(shell)rgb+=c*(.15*sky+.18*ground-.20*shadow+.036);
        if(glass)rgb*=.55;
        float sheen=shell?.404:glass?.285:.175;
        rgb+=sheen*lamps+highlights*(shell?.29:.135);
        rgb+=vec3(.78,.9,1.)*(edge*(glass?.49:shell?.22:.19)+sky*(shell?.031:.05));
        rgb+=ground*vec3(.065,.071,.075);
        rgb*=mix(ao,1.,shell?.18:.13);
        // Smooth shoulder rolloff keeps white enamel distinct from the backdrop.
        rgb=min(rgb,.73)+.25*(1.-exp(-max(vec3(0),rgb-.73)/.25));
    } else {
        rgb=c*(light*vec3(.996,1.,1.014)+.03);
        rgb+=vec3(1.,.996,.98)*.13*highlights+.036*edge;
        rgb+=max(0.,-n.z)*.055*c;
        rgb*=mix(ao,1.,.18);
    }
    float keyCast=shade(P,n);
    rgb*=1.-keyCast*(.11+.125*max(0.,d));
    color=vec4(clamp(rgb,0.,1.),1.);
}
"""
)
_GROUND_VERT = """
#version 330
uniform mat4 proj;
in vec2 xy;
in vec4 blob;
out vec2 uv;
out float strength;
void main(){
    uv=xy;strength=blob.w;
    gl_Position=proj*vec4(blob.xy+blob.z*xy,0,1);
}
"""
_GROUND_FRAG = """
#version 330
in vec2 uv;
in float strength;
out vec4 color;
void main(){
    float a=max(0.,exp(-dot(uv,uv)*3.7)-.0247);
    color=vec4(.13,.18,.24,a*strength);
}
"""

_RESOLVE_VERTEX = """
#version 330
in vec2 xy;
out vec2 uv;
void main(){
    uv=xy*.5+.5;
    gl_Position=vec4(xy,0,1);
}
"""
_RESOLVE_FRAGMENT = """
#version 330
in vec2 uv;
uniform sampler2D src;
out vec4 color;
void main(){
    // Lanczos-2, sampled at quarter-integer offsets for a 2:1 reduction.
    // Combine adjacent coefficients of the same sign with bilinear taps.
    vec4 dx=vec4(-2.674463481,-.711509409,.711509409,2.674463481);
    vec4 w=vec4(-.050803366,.550803366,.550803366,-.050803366);
    vec2 stepUV=1./vec2(textureSize(src,0));
    vec3 rgb=vec3(0.);
    for(int j=0;j<4;j++)for(int i=0;i<4;i++)
        rgb+=w[i]*w[j]*texture(src,uv+vec2(dx[i],dx[j])*stepUV).rgb;
    color=vec4(rgb,1.);
}
"""


class Studio:
    def __init__(self, samples=4):
        self.ctx = gl.create_standalone_context(require=330)
        c = self.ctx
        self.prog = c.program(vertex_shader=_VERT, fragment_shader=_FRAG)
        self.ground = c.program(vertex_shader=_GROUND_VERT, fragment_shader=_GROUND_FRAG)
        quad = c.buffer(np.float32([[-1, -1], [1, -1], [-1, 1], [-1, 1], [1, -1], [1, 1]]))
        resolve = c.program(vertex_shader=_RESOLVE_VERTEX, fragment_shader=_RESOLVE_FRAGMENT)
        resolve["src"].value = 0
        self.resolve_vao = c.vertex_array(resolve, [(quad, "2f", "xy")])
        self.dots = c.buffer(reserve=4 * 4 * 256, dynamic=True)
        self.ground_vao = c.vertex_array(self.ground, [(quad, "2f", "xy"), (self.dots, "4f/i", "blob")])
        self.floor = c.program(vertex_shader=_FLOOR_VERTEX, fragment_shader=_FLOOR_FRAGMENT)
        self.floor_vao = c.vertex_array(self.floor, [(quad, "2f", "xy")])
        self.cast = c.program(vertex_shader=_CAST, fragment_shader=_CAST_FRAGMENT)
        self.depth = c.depth_texture((1280, 1280))
        self.depth.compare_func = ""
        self.depth.repeat_x = self.depth.repeat_y = False
        self.masks = c.texture((1280, 1280), 4)
        self.masks.repeat_x = self.masks.repeat_y = False
        self.depth_fb = c.framebuffer(self.masks, depth_attachment=self.depth)
        index = np.arange(32) + 0.5
        angles = index * np.pi * (3 - np.sqrt(5))
        disk = (np.c_[np.cos(angles), np.sin(angles)] * np.sqrt(index[:, None] / 32)).astype("f4")
        for shader in (self.prog, self.floor):
            if "depthMap" in shader:
                shader["depthMap"].value = 1
                shader["samples"].write(disk)
            shader["masks"].value = 2
        self.samples = samples
        self.framebuffers = {}

    def load(self, scene):
        if hasattr(self, "vao"):
            self.vao.release()
            self.cast_vao.release()
            self.vbo.release()
            self.ibo.release()
        self.scene = scene
        self.ids, self.local, self.radius = zip(*scene.spheres) if scene.spheres else ((), (), ())
        v, i = scene.arrays()
        self.opaque = len(i) - scene.transparent
        assert len(scene.nodes) <= 72 and len(scene.spheres) <= 48
        self.vbo = self.ctx.buffer(v)
        self.ibo = self.ctx.buffer(i)
        self.vao = self.ctx.vertex_array(
            self.prog, [(self.vbo, "3f 3f 1f 4f", "position", "normal", "link", "style")], self.ibo
        )
        self.cast_vao = self.ctx.vertex_array(
            self.cast, [(self.vbo, "3f 12x 1f 4f", "position", "link", "style")], self.ibo
        )
        self.prog["count"].value = len(scene.spheres)
        self.mats = np.tile(np.eye(4, dtype="f4"), (72, 1, 1))

    def buffers(self, size):
        if size not in self.framebuffers:
            # A shot uses a single viewport size, which may be as large as 8K.
            # Release the previous multisample attachment before allocating it.
            if self.framebuffers:
                old = next(iter(self.framebuffers))
                for fb in self.framebuffers.pop(old):
                    for color in fb.color_attachments:
                        color.release()
                    if fb.depth_attachment:
                        fb.depth_attachment.release()
                    fb.release()
            c = self.ctx
            texture = c.texture(size, 4)
            texture.repeat_x = texture.repeat_y = False
            texture.filter = gl.LINEAR, gl.LINEAR
            half = tuple(max(1, n // 2) for n in size)
            self.framebuffers[size] = (
                c.simple_framebuffer(size, components=4, samples=self.samples),
                c.framebuffer(texture),
                c.framebuffer(c.renderbuffer(half, components=4)),
            )
        return self.framebuffers[size]

    def render(self, poses, cam, size=(1080, 1080), bg=BG, half=False):
        c = self.ctx
        fb, flat, reduced = self.buffers(size)
        fb.use()
        fb.clear(*(np.array(bg) / 255), 1.0)
        view, eye = cam.matrix(*size)
        proj = view.T.astype("f4").tobytes()
        self.prog["proj"].write(proj)
        self.prog["eye"].value = tuple(eye)
        for j, body in enumerate(self.scene.nodes[1:], 1):
            self.mats[j] = poses[body]
        mesh = self.scene.moving
        if mesh is not None:
            vertices = mesh.update(poses[mesh.key])
            self.vbo.write(vertices, offset=mesh.start * vertices.strides[0])
        bones = self.mats.transpose(0, 2, 1).copy()
        self.prog["bones"].write(bones)
        self.cast["bones"].write(bones)
        light = self.scene.lighting
        if light is None:
            x, y, _ = poses.get("pelvis", self.mats[1])[:3, 3]
            light = (x - 0.3, y + 0.44, 3.8)
        for program in (self.cast, self.prog, self.floor):
            program["lamp"].value = light
            if "tableHeight" in program:
                program["tableHeight"].value = self.scene.table_height
        self.depth_fb.use()
        self.depth_fb.clear(depth=1.0)
        c.enable_only(gl.DEPTH_TEST)
        self.cast_vao.render(vertices=self.opaque)
        fb.use()
        self.depth.use(1)
        self.masks.build_mipmaps(max_level=5)
        self.masks.use(2)
        self.floor["proj"].write(proj)
        c.enable_only(gl.BLEND)
        c.blend_func = gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA
        self.floor_vao.render()
        if self.ids:
            occ = np.zeros((48, 4), "f4")
            occ[: len(self.ids)] = np.einsum("nij,nj->ni", self.mats[list(self.ids)], self.local)
            occ[: len(self.ids), 3] = self.radius
            self.prog["occ"].write(occ)
        if self.scene.blobs:
            blobs = []
            for j, p, r, power in self.scene.blobs:
                x, y, z, _ = self.mats[j] @ p
                z = max(0, z - r * 0.4)
                radius = r * 1.45 + z * 0.44
                a = power * (r / (r + z * 0.36)) ** 1.7
                blobs.append((x - z * 0.28, y + z * 0.40, radius * 1.65, a))
            self.dots.write(np.array(blobs, "f4"))
            self.ground["proj"].write(proj)
            c.enable_only(gl.BLEND)
            c.blend_func = gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA
            self.ground_vao.render(instances=len(blobs))
        c.enable_only(gl.DEPTH_TEST)
        self.vao.render(vertices=self.opaque)
        if self.scene.transparent:
            c.enable_only(gl.DEPTH_TEST | gl.BLEND)
            self.vao.render(vertices=self.scene.transparent, first=self.opaque)
        c.copy_framebuffer(flat, fb)
        if half:
            reduced.use()
            c.enable_only(0)
            flat.color_attachments[0].use(0)
            self.resolve_vao.render()
            flat = reduced
        pixels = flat.read(components=4, alignment=1)
        return Image.frombytes("RGB", flat.size, pixels, "raw", "RGBX", 0, -1)
