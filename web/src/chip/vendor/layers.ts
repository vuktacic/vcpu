// Changed from tinytapeout_gds_viewer src/pdk_layers.js (Apache-2.0, see NOTICE.md): only the GF180MCU
// layers this page draws are kept, without their colours.

export interface Layer {
  number: number
  name: string
  zmin: number
  zmax: number
}

const layer = (number: number, name: string, zmin: number, zmax: number): Layer => ({ number, name, zmin, zmax })

/** Heights in microns. All use datatype 0. */
export const GF180_LAYERS = {
  substrate: layer(0, 'substrate', -2, 0),
  diff: layer(22, 'diff', -0.12, 0.02),
  poly: layer(30, 'poly', 0, 0.2),
  contact: layer(33, 'contact', 0, 0.91),
  Metal1: layer(34, 'met1', 0.91, 1.46),
  Via1: layer(35, 'via1', 1.46, 2.06),
  Metal2: layer(36, 'met2', 2.06, 2.61),
  Via2: layer(38, 'via2', 2.61, 3.21),
  Metal3: layer(42, 'met3', 3.21, 3.76),
  Via3: layer(40, 'via3', 3.76, 4.36),
  Metal4: layer(46, 'met4', 4.36, 4.91),
}
