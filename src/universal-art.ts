import * as THREE from "three";

/** Editable, texture-free sculpture in the existing music shell's world units. */
export const UNIVERSAL_ART_VERSION = "optical-disc-v3";
export function createUniversalArt() {
  const group = new THREE.Group();
  const add = (name: string, geometry: THREE.BufferGeometry, material: THREE.MeshPhysicalMaterial, z: number) => {
    geometry.userData.musicDimensions = true;
    material.name = `Universal_${name}`;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(0.14, 1.85, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  const metal = new THREE.MeshPhysicalMaterial({color:0xb5b4ae,metalness:0.82,roughness:0.3,clearcoat:0.3});
  const resin = new THREE.MeshPhysicalMaterial({color:0x79858b,metalness:0.12,roughness:0.23,transmission:0.72,thickness:0.055,ior:1.46,side:THREE.DoubleSide});
  const backing = new THREE.CylinderGeometry(1.24,1.24,0.045,128,1,false).rotateX(Math.PI/2);
  add("Disc",backing,new THREE.MeshPhysicalMaterial({color:0x293239,metalness:0.55,roughness:0.32}),0);
  for(const [i,radius] of [0.28,0.48,0.72,0.98,1.21].entries()) {
    add(`Ring${i}`,new THREE.TorusGeometry(radius,i===4?0.035:0.014,12,128),metal.clone(),i===4?0.02:0.035);
  }
  const annulus = new THREE.Shape();annulus.absarc(0,0,1.14,0,Math.PI*2,false);
  const hole = new THREE.Path();hole.absarc(0,0,0.38,0,Math.PI*2,true);annulus.holes.push(hole);
  const lens = new THREE.ExtrudeGeometry(annulus,{depth:0.024,bevelEnabled:true,bevelSegments:3,steps:1,bevelSize:0.008,bevelThickness:0.008,curveSegments:96});
  add("Resin",lens,resin,0.008);
  add("Hub",new THREE.TorusGeometry(0.16,0.04,16,96),metal.clone(),0.01);
  // Back face is also built geometry; no album data, image URLs or Canvas prints.
  add("BackRing",new THREE.TorusGeometry(1.12,0.022,12,128),metal.clone(),-0.04);
  group.userData.modelVersion = UNIVERSAL_ART_VERSION;
  return group;
}

/** A clear optical window in the artwork area; the perimeter stays frosted.
 * Pure analytical surface shading, never an album image or decorative print. */
export function universalWindow(shader: Parameters<THREE.Material["onBeforeCompile"]>[0]) {
  shader.vertexShader = "varying vec2 vOpticalWindow;\n" + shader.vertexShader;
  shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>",
    "#include <begin_vertex>\nvOpticalWindow = position.xy - vec2(0.14, 1.85);");
  shader.fragmentShader = "varying vec2 vOpticalWindow;\n" + shader.fragmentShader;
  shader.fragmentShader = shader.fragmentShader.replace("#include <roughnessmap_fragment>",
    "#include <roughnessmap_fragment>\nroughnessFactor = mix(0.075, roughnessFactor, smoothstep(1.16, 1.43, length(vOpticalWindow)));");
}
