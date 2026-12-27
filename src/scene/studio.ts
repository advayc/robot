import * as T from 'three'
import { floor, sensorLayer } from './floor'
import { solidLayer } from './occlusion'

// World-locked aggregate, mipmapped so fine grains disappear at grazing angles.
// The five builds share this one texture, including after a robot switch.
function mineral() {
  const size = 256
  const data = new Uint8Array(size * size)
  let seed = 195
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    data[i] = seed >>> 24
  }
  const texture = new T.DataTexture(data, size, size, T.RedFormat)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.generateMipmaps = true
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}
const aggregate = mineral()

const finish = /* glsl */ `
  uniform float scale, unit, dark, grid, extent;
  uniform sampler2D aggregate;
  uniform vec2 bounds;
  varying vec3 world;
  varying vec4 clip;

  // Let the rear trim fall away behind the title at the top left.
  vec3 backdrop(vec3 col) {
    vec2 screen=clip.xy/clip.w*.5+.5;
    float glow=(1.-smoothstep(.09,.62,screen.x))*smoothstep(.65,.905,screen.y);
    return mix(col,mix(vec3(.805,.806,.79),vec3(.022,.030,.044),dark),.9*glow);
  }

  float grain(vec2 p){
    return texture2D(aggregate,p).r-.5;
  }
  float stroke(float d,float radius,float pixel){
    return clamp((radius-d)/pixel+.5,0.,1.)*min(1.,2.*radius/pixel);
  }
  // Width in screen pixels, with a minimum material width when zoomed in.
  float seam(vec2 p,float width,float px){
    vec2 footprint=max(fwidth(p),vec2(.00001));
    vec2 d=abs(fract(p+.5)-.5)/footprint;
    vec2 r=max(vec2(px),width/footprint);
    return 1.-smoothstep(0.,1.,min(d.x/r.x,d.y/r.y));
  }
`

const deck = /* glsl */ `
  ${finish}
  void main(){
    vec2 p=world.xy/scale;
    vec2 d=bounds-abs(p);
    float edge=max(0.,min(d.x,d.y));
    vec2 v=world.xy/unit;
    vec2 pixel=max(fwidth(v),vec2(.0001));
    float blur=max(pixel.x,pixel.y);
    float fresnel=1.-normalize(cameraPosition-world).z;

    // Diffuse daylight from the high windows. Soft reflections follow the eye.
    float bay=p.x*.36+p.y;
    float light=smoothstep(-1.,.8,bay);
    float window=(1.-smoothstep(.13,.34,abs(bay-.56)))+
                 (1.-smoothstep(.055,.24,abs(bay-1.13)))*.83;
    float bounce=exp(-edge*2.8)*fresnel;
    float shadow=.29*exp(-edge*6.)+.36*exp(-edge*72.);
    float fleck=.015*grain(p*.038)+.021*grain(p*.27)+.083*grain(p*2.25);
    float value=.85+.105*light+.185*window+.13*bounce-shadow+fleck;
    vec3 stone=mix(vec3(.746,.739,.712),vec3(.047,.060,.082),dark);
    vec3 col=stone*value;
    col+=mix(vec3(.07,.081,.10),vec3(.011,.019,.032),dark)*fresnel*fresnel;
    col+=vec3(.022,.014,.003)*window*(1.-dark);

    // Flush panels with a chamfer catching the light along one edge.
    vec2 slab=v/8.+.5;
    float groove=seam(slab,.0021,1.18);
    float bevel=seam(slab+.0028,.0014,1.);
    col*=1.+(.09*bevel-.18*groove)*(1.-smoothstep(.12,.55,blur));

    // Etched metric divisions with blue registration marks.
    if(grid>.5){
      float visible=1.-smoothstep(.06,.26,blur);
      float minor=seam(v,.005,.78);
      float major=seam(v*.25,.002,1.04);
      vec2 q=abs(fract(v*.25+.5)-.5)*4.;
      float mark=max(stroke(q.x,.011,pixel.x)*stroke(q.y,.094,pixel.y),
                     stroke(q.y,.011,pixel.y)*stroke(q.x,.094,pixel.x));
      col*=1.+mix(-1.,1.,dark)*(.048*minor+.073*major)*visible;
      vec3 cobalt=mix(vec3(.028,.135,.49),vec3(.16,.38,.87),dark);
      col=mix(col,cobalt,mark*.76*visible);
      // Short surveyed corners indicate the limits of the square RGB frame.
      vec2 map=abs(world.xy/extent);
      float rim=max(map.x,map.y);
      float along=min(map.x,map.y);
      float footprint=max(.0001,fwidth(rim));
      float corner=stroke(abs(rim-1.),.004,footprint)*smoothstep(.845,.865,along);
      float ticks=stroke(abs(fract(along*10.+.5)-.5),.022,fwidth(along)*10.+.0001);
      float ruler=stroke(abs(rim-1.015),.012,footprint)*ticks;
      col=mix(col,cobalt,max(.70*corner,.38*ruler));
    }
    gl_FragColor=vec4(backdrop(col),1.);
    #include <colorspace_fragment>
  }
`

const walls = /* glsl */ `
  ${finish}
  void main(){
    vec3 p=world/scale;
    vec2 edge=bounds-abs(p.xy);
    bool alongX=edge.y<edge.x;
    float x=alongX?p.x:p.y;
    float z=max(0.,p.z);
    float dx=max(fwidth(x),.00001);
    float dz=max(fwidth(z),.00001);
    float joint=abs(fract(x/.82+.5)-.5)*.82;
    float corner=max(0.,max(edge.x,edge.y));
    float wash=.5+.5*sin(x*3.+.7);
    float sill=exp(-z*7.);
    vec3 panel=mix(vec3(.812,.82,.815),vec3(.021,.030,.048),dark);
    panel*=.94+.12*wash+.16*smoothstep(.03,1.,z)-.17*sill-.16*exp(-corner*7.);
    panel*=1.-.25*stroke(joint,.002,dx)+.022*grain(vec2(x,z));
    vec3 rail=mix(vec3(.53,.552,.576),vec3(.045,.062,.087),dark);
    rail*=.79+.21*wash+.5*smoothstep(.003,.043,z);
    rail*=1.-.49*stroke(abs(z-.010),.005,dz)+.41*stroke(abs(z-.043),.002,dz);
    rail=mix(rail,vec3(.045,.14,.42),stroke(joint,.044,dx)*stroke(abs(z-.030),.007,dz));
    vec3 col=mix(rail,panel,smoothstep(.046-dz,.046+dz,z));
    col*=1.-.33*exp(-abs(z-.047)*80.);
    gl_FragColor=vec4(backdrop(col),1.);
    #include <colorspace_fragment>
  }
`

/** Keep the overhead camera on its original calibrated plane. The visible
 * room is open above and single-sided so orbiting outside never hides a goal. */
export function studio(scale: number, spacing: number, radius: number, extent: number) {
  const { group, base, shadow, uniforms: calibrated } = floor(scale, spacing)
  base.layers.set(sensorLayer)
  const bounds = new T.Vector2(radius, radius)
  const uniforms = {
    ...calibrated,
    grid: { value: 1 },
    dark: { value: 0 },
    bounds: { value: bounds },
    aggregate: { value: aggregate },
    extent: { value: extent },
  }
  function surface(fragmentShader: string) {
    return new T.ShaderMaterial({
      uniforms,
      vertexShader: `
        varying vec3 world;
        varying vec4 clip;
        void main(){
          vec4 positionWorld=modelMatrix*vec4(position,1.);
          world=positionWorld.xyz;
          gl_Position=projectionMatrix*viewMatrix*positionWorld;
          clip=gl_Position;
        }`,
      fragmentShader,
    })
  }
  const ground = new T.Mesh(base.geometry, surface(deck))
  ground.position.z = base.position.z
  ground.layers.enable(solidLayer)
  const shell = new T.Mesh(new T.BoxGeometry(2, 2, 2), surface(walls))
  shell.material.side = T.BackSide
  shell.geometry.setDrawRange(0, 24) // The four vertical faces only.
  group.add(ground, shell)

  function setCenter(x: number, y: number) {
    calibrated.center.value.set(x, y)
    // Long free walks can exceed the calibrated map. Keep scenery outside the action.
    bounds.set(Math.max(radius, Math.abs(x) / scale + 0.34), Math.max(radius, Math.abs(y) / scale + 0.34))
    shell.scale.set(bounds.x * scale, bounds.y * scale, 5 * scale)
  }
  function setDark(dark: boolean) {
    uniforms.dark.value = +dark
    shadow.material.color.setHex(dark ? 0x02060e : 0x242e40)
    shadow.material.opacity = dark ? 0.54 : 0.235
  }
  return { group, uniforms, setDark, setCenter }
}
