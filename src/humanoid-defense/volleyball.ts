import * as T from 'three'
/** Original unbranded 18-panel volleyball surface; no source texture or logo. */
export function volleyballTexture() {
  const width = 512,
    height = 256,
    data = new Uint8Array(width * height * 4)
  const palette = [
    [246, 245, 233],
    [25, 91, 177],
    [245, 199, 40],
  ]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const theta = (Math.PI * (y + 0.5)) / height,
        phi = (2 * Math.PI * (x + 0.5)) / width
      const v = [-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)]
      const a = v.map(Math.abs),
        order = [0, 1, 2].sort((i, j) => a[j] - a[i]),
        axis = order[0],
        sign = v[axis] < 0 ? 1 : 0
      const secondary = (axis + 1 + sign) % 3 === axis ? (axis + 1) % 3 : (axis + 1 + sign) % 3
      // Across each cube-projected spherical face, three curved strips make panels.
      const u = (v[secondary] / Math.max(a[axis], 1e-8) + 1) / 2
      const band = Math.min(2, Math.floor(u * 3)),
        edge = Math.min(a[axis] - a[order[1]], Math.abs(u - 1 / 3), Math.abs(u - 2 / 3))
      const color = palette[(axis + sign + band) % 3],
        seam = Math.max(0, Math.min(1, edge * 140))
      const i = (y * width + x) * 4
      for (let c = 0; c < 3; c++) data[i + c] = Math.round(color[c] * (0.75 + 0.25 * seam))
      data[i + 3] = 255
    }
  const tex = new T.DataTexture(data, width, height)
  tex.colorSpace = T.SRGBColorSpace
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}
