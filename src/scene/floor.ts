import * as T from 'three'
import { solidLayer } from './occlusion'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { palette, type Color } from '../model/types'

export const sensorLayer = 1

/** An anti-aliased metric floor, with major divisions every four minor divisions. */
export function floor(scale: number, spacing: number) {
  const group = new T.Group()
  const material = new T.ShaderMaterial({
    uniforms: {
      unit: { value: spacing },
      scale: { value: scale },
      grid: { value: 1 },
      dark: { value: 0 },
      center: { value: new T.Vector2() },
    },
    vertexShader: `varying vec2 plane;
      void main(){
        vec4 w=modelMatrix*vec4(position,1.);
        plane=w.xy;
        gl_Position=projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `varying vec2 plane;
      uniform vec2 center;
      uniform float unit,scale,grid,dark;
      float line(vec2 v,float w){
        vec2 px=max(fwidth(v),vec2(.000001));
        vec2 p=abs(fract(v+.5)-.5)/px;
        return 1.-smoothstep(0.,w,min(p.x,p.y));
      }
      void main(){
        vec2 v=plane/unit;
        float d=length(plane-center)/scale;
        vec3 col=mix(vec3(.631,.693,.749),vec3(.853,.875,.90),smoothstep(.1,2.65,d));
        float fade=(1.-smoothstep(.6,3.1,d))*(1.-smoothstep(.14,.4,length(fwidth(v))));
        float minor=line(v,.85), major=line(v*.25,1.08);
        vec2 p=abs(fract(v*.25+.5)-.5)*4.;
        float plusMark=(1.-smoothstep(.048,.068,max(p.x,p.y)))*line(v*.25,1.45);
        float lines=grid*fade*(minor*.32+major*.36+plusMark*1.15);
        if(dark>.5){
          col=mix(vec3(.056,.073,.095),vec3(.012,.018,.027),smoothstep(.15,2.45,d));
          col+=vec3(.044,.053,.067)*lines;
        }else{
          col-=vec3(.132,.118,.11)*lines;
        }
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  })
  const base = new T.Mesh(new T.PlaneGeometry(scale * 140, scale * 140), material)
  base.position.z = -0.00055 * scale
  base.layers.enable(sensorLayer)
  base.layers.enable(solidLayer)
  group.add(base)
  const shadow = new T.Mesh(
    new T.PlaneGeometry(scale * 120, scale * 120),
    new T.ShadowMaterial({
      opacity: 0.185,
      transparent: true,
      depthWrite: false,
      color: 0x25364a,
    }),
  )
  shadow.material.onBeforeCompile = (program) => {
    const shader = T.ShaderChunk.shadowmap_pars_fragment
      .replace('vec2 radius = shadowRadius * texelSize;', 'vec2 radius = 17.0 * texelSize;')
      .replace(
        /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord.xy \+ vogelDiskSample[\s\S]*?\) \* 0\.2;/,
        `shadow=0.;
          for(int i=0;i<16;i++){
            shadow+=texture(shadowMap,vec3(shadowCoord.xy+vogelDiskSample(i,16,phi)*radius,shadowCoord.z))/16.;
          }`,
      )
    program.fragmentShader = program.fragmentShader.replace('#include <shadowmap_pars_fragment>', shader)
  }
  shadow.receiveShadow = true
  shadow.renderOrder = 2
  group.add(shadow)
  function setDark(dark: boolean) {
    material.uniforms.dark.value = +dark
    shadow.material.opacity = dark ? 0.48 : 0.185
    shadow.material.color.setHex(dark ? 0x03080e : 0x25364a)
  }
  return { group, base, shadow, uniforms: material.uniforms, setDark }
}

export function contact(w: number, h: number, opacity: number) {
  const m = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { opacity: { value: opacity }, dark: { value: 0 } },
    vertexShader: `varying vec2 st;void main(){st=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 st;uniform float opacity,dark;
      void main(){
        float r=dot(st,st);
        vec3 ink=mix(vec3(.022,.033,.053),vec3(.001,.002,.004),dark);
        gl_FragColor=vec4(ink,opacity*max(0.,exp(-r*4.0)-.02));
        #include <colorspace_fragment>
      }`,
  })
  const g = new T.Mesh(new T.PlaneGeometry(w, h), m)
  g.renderOrder = 3
  return g
}

export function marker(color: Color, r: number) {
  const group = new T.Group()
  // Retain the exact three hard-edged regions used for policy calibration.
  const ink = new T.MeshBasicMaterial({ color: palette[color], toneMapped: false })
  const white = new T.MeshBasicMaterial({ color: 0xf9fbfd, toneMapped: false })
  const ring = (inside: number, outside: number, z: number, paint: T.Material) => {
    const g = new T.Mesh(new T.RingGeometry(r * inside, r * outside, 96), paint)
    g.position.z = z * r
    group.add(g)
    g.layers.set(sensorLayer)
  }
  ring(0, 0.86, 0.006, ink)
  ring(0.86, 0.936, 0.006, white)
  ring(0.936, 1, 0.006, ink)
  // In the viewer, draw the same layout on one antialiased satin decal. The
  // darker cut edge and glancing reflection help read a pad at low angles.
  const decal = new T.ShaderMaterial({
    // Keep the visible decal above the deck at distant camera settings.
    // The policy uses the separate, unmodified rings on the sensor layer.
    polygonOffset: true,
    polygonOffsetFactor: -0.25,
    polygonOffsetUnits: -2,
    uniforms: { paint: { value: ink.color } },
    vertexShader: `
      varying vec2 p;
      varying vec3 eye;
      void main(){
        p=uv*2.-1.;
        vec4 w=modelMatrix*vec4(position,1.);
        eye=cameraPosition-w.xyz;
        gl_Position=projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `
      uniform vec3 paint;
      varying vec3 eye;
      varying vec2 p;
      void main(){
        float radius=length(p);
        float px=max(.0001,fwidth(radius));
        vec2 q=abs(p);
        float crosshair=max(max(q.x,q.y)-.16,min(q.x,q.y)-.019);
        float line=max(.0001,fwidth(crosshair));
        float ring=smoothstep(.86-px*.5,.86+px*.5,radius)-
                   smoothstep(.936-px*.5,.936+px*.5,radius);
        float mark=max(ring,.88*(1.-smoothstep(-line*.5,line*.5,crosshair)));
        float sheen=pow(1.-abs(normalize(eye).z),3.);
        vec3 col=mix(paint,vec3(.954,.969,.98),mark);
        col=col*(.92+.075*(p.y-p.x))+.055*sheen;
        col*=1.-.48*smoothstep(.969-px*.5,.99+px*.5,radius);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
  })
  const face = new T.Mesh(new T.CircleGeometry(r, 96), decal)
  face.position.z = 0.006 * r
  group.add(face)
  return group
}
export function block(color: Color) {
  const mat = new T.MeshStandardMaterial({ color: palette[color], roughness: 0.46, metalness: 0.04 })
  const mesh = new T.Mesh(new RoundedBoxGeometry(0.045, 0.045, 0.045, 3, 0.0023), mat)
  mesh.layers.enable(sensorLayer)
  mesh.layers.enable(solidLayer)
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}
