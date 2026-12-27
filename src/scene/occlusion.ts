import * as T from 'three'

/**
 * A short-range ambient shadow pass for the viewer. A depth-only prepass
 * excludes the floor markings, contact decals, and trajectory. The policy
 * camera never sees this effect. Keep the working resolution bounded on
 * Retina displays; the main scene still uses multisample antialiasing.
 */
export const solidLayer = 2
export class Occlusion {
  private target = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
    depthBuffer: true,
    format: T.RedFormat,
  })
  private mask = new T.WebGLRenderTarget(1, 1, { format: T.RedFormat, depthBuffer: false })
  private shadow = new T.Scene()
  private composite = new T.Scene()
  private ortho = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private depth = new T.MeshDepthMaterial({ colorWrite: false })
  private uniforms = {
    zBuffer: { value: this.target.depthTexture },
    inverseMatrix: { value: new T.Matrix4() },
    px: { value: new T.Vector2(1, 1) },
    reach: { value: 0.05 },
    projection: { value: 0 },
  }
  constructor() {
    const mat = new T.ShaderMaterial({
      uniforms: this.uniforms,
      depthWrite: false,
      depthTest: false,
      vertexShader: `
        varying vec2 st;
        void main(){
          st=uv;
          gl_Position=vec4(position.xy,0.,1.);
        }`,
      fragmentShader: `
        uniform sampler2D zBuffer;
        uniform mat4 inverseMatrix;
        uniform vec2 px;
        uniform float reach,projection;
        varying vec2 st;
        vec3 sampleAt(vec2 uv){
          uv=clamp(uv,.5*px,1.-.5*px);
          float d=texture2D(zBuffer,uv).x;
          vec4 pos=inverseMatrix*vec4(vec3(uv,d)*2.-1.,1.);
          return pos.xyz/pos.w;
        }
        vec3 neighbor(vec3 center,vec2 offset){
          vec3 f=sampleAt(st+offset)-center;
          vec3 b=center-sampleAt(st-offset);
          return abs(f.z)<abs(b.z)?f:b;
        }
        void main(){
          if(any(lessThan(min(st,1.-st),px)) || texture2D(zBuffer,st).x>=1.){
            gl_FragColor=vec4(0.);
            return;
          }
          vec3 p=sampleAt(st);
          vec3 dx=neighbor(p,vec2(px.x,0.));
          vec3 dy=neighbor(p,vec2(0.,px.y));
          vec3 n=normalize(cross(dx,dy));
          float radius=clamp(-projection*reach/p.z,2.,82.);
          float theta=6.2831853*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
          vec2 v=vec2(cos(theta),sin(theta));
          float occluded=0.;
          for(int i=0;i<24;i++){
            float f=(float(i)+.5)/24.;
            v=mat2(-.73737,.67549,-.67549,-.73737)*v;
            vec2 uv=st+floor(v*max(1.0,radius*f*f)+.5)*px;
            vec3 delta=sampleAt(uv)-p;
            float distance=length(delta);
            float incidence=dot(n,delta)/max(.00001,distance);
            occluded+=max(0.,incidence-.057)*(1.-smoothstep(.015*reach,reach,distance));
          }
          gl_FragColor=vec4(min(.52,occluded*(1.17/24.)),0.,0.,1.);
        }`,
    })
    const quad = new T.Mesh(new T.PlaneGeometry(2, 2), mat)
    quad.frustumCulled = false
    this.shadow.add(quad)
    // Estimate occlusion once per depth sample. Only the bilinear blend runs
    // at the full drawing-buffer resolution on high-density displays.
    const blend = new T.ShaderMaterial({
      uniforms: { mask: { value: this.mask.texture } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      vertexShader: mat.vertexShader,
      fragmentShader: `
        uniform sampler2D mask;
        varying vec2 st;
        void main(){
          gl_FragColor=vec4(.019,.028,.05,texture2D(mask,st).r);
          #include <colorspace_fragment>
        }`,
    })
    const overlay = new T.Mesh(quad.geometry, blend)
    overlay.frustumCulled = false
    this.composite.add(overlay)
  }
  apply(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.PerspectiveCamera, reach: number) {
    const size = renderer.getDrawingBufferSize(this.uniforms.px.value)
    const scale = Math.min(1, 1280 / Math.max(size.x, size.y))
    const width = Math.ceil(size.x * scale),
      height = Math.ceil(size.y * scale)
    this.target.setSize(width, height)
    this.mask.setSize(width, height)
    const prior = renderer.getRenderTarget(),
      layers = camera.layers.mask,
      clear = renderer.autoClear
    const auto = renderer.shadowMap.autoUpdate
    const mat = scene.overrideMaterial
    this.uniforms.px.value.set(1 / width, 1 / height)
    this.uniforms.projection.value = 0.5 * height * camera.projectionMatrix.elements[5]
    this.uniforms.reach.value = reach
    this.uniforms.inverseMatrix.value.copy(camera.projectionMatrixInverse)
    try {
      renderer.shadowMap.autoUpdate = false
      camera.layers.set(solidLayer)
      scene.overrideMaterial = this.depth
      renderer.setRenderTarget(this.target)
      renderer.render(scene, camera)
      renderer.autoClear = false
      renderer.setRenderTarget(this.mask)
      renderer.render(this.shadow, this.ortho)
      renderer.setRenderTarget(prior)
      renderer.render(this.composite, this.ortho)
    } finally {
      if (renderer.getRenderTarget() !== prior) renderer.setRenderTarget(prior)
      scene.overrideMaterial = mat
      camera.layers.mask = layers
      renderer.autoClear = clear
      renderer.shadowMap.autoUpdate = auto
    }
  }
}
